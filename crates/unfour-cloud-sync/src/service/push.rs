//! Materialize and send bounded batches, then classify their transport outcomes.
//! The repository owns leases and durable attempts; uncertain retries retain payloads.

use std::collections::HashSet;

use unfour_core::domain::{DomainEntityKey, DomainEntityType};

use super::SyncService;
use crate::{
    OutboxEntry, PushOperation, PushRequest, RemoteSyncProblemCategory, SyncAccountContext,
    SyncBinding, SyncEntityType, SyncError, SyncOperation, SyncPhase, TransportError,
    PROTOCOL_VERSION,
};

const PUSH_BATCH_MAX_BYTES: usize = 512 * 1024;
// Extended delete batches have no payloads. Reserve the request wrapper
// and separators inside the server's 1 MiB Protocol 5 body limit.
const DELETE_BATCH_MAX_BYTES: usize = 1024 * 1024 - 1024;

impl SyncService {
    pub(super) async fn push_one_batch(
        &self,
        account: &SyncAccountContext,
        binding: &mut SyncBinding,
        confirmed_api_parents: &mut HashSet<String>,
    ) -> Result<bool, SyncError> {
        let candidates = self
            .repository
            .due_push_batch(
                &account.account_id,
                &binding.cloud_workspace_id,
                self.dependencies.clock.now(),
            )
            .await?;
        if candidates.is_empty() {
            return Ok(false);
        }
        // A -> B may be acknowledged while a second move B -> C and a
        // deletion of B are being queued. Pull the acknowledged parent before
        // considering its deletion, then reselect against the current graph.
        if candidates.iter().any(|row| {
            row.operation == "delete"
                && matches!(row.entity_type.as_str(), "apiCollection" | "apiFolder")
                && confirmed_api_parents.contains(&row.entity_id)
        }) {
            *binding = self.pull_before_push(account, binding).await?;
            confirmed_api_parents.clear();
            return Ok(true);
        }
        let atomic_deletes = candidates.iter().all(|row| row.operation == "delete");
        let batch_len = candidates.len();
        let mut entries = Vec::new();
        let mut operations = Vec::new();
        let mut bytes = 0;
        let mut parked_entries = false;
        for mut entry in candidates {
            let operation = SyncOperation::parse(&entry.operation)?;
            let needs_snapshot = (operation == SyncOperation::Upsert
                && entry.canonical_payload_json.is_none())
                || (operation == SyncOperation::Delete && entry.deleted_at.is_none());
            if needs_snapshot {
                let entity_type = SyncEntityType::parse(&entry.entity_type)?;
                let mut key = DomainEntityKey::new(
                    DomainEntityType::from(entity_type),
                    &entry.local_workspace_id,
                    &entry.entity_id,
                );
                key.parent_entity_id.clone_from(&entry.parent_entity_id);
                let snapshot = self
                    .core()
                    .await?
                    .read_domain_snapshot(&key)
                    .await
                    .map_err(|_| SyncError::Core)?;
                let Some(materialized) = self
                    .repository
                    .materialize_outbox_entry(&entry, snapshot, self.dependencies.clock.now())
                    .await?
                else {
                    // This head changed while materializing. A following child
                    // must wait until the replacement parent is selected.
                    break;
                };
                entry = materialized;
            }
            let operation = build_push_operation(&entry)?;
            // Old immutable retries may predate the shared variable boundary.
            // Park them for existing repair instead of changing an operation's
            // payload under its id or transmitting a credential.
            if !variable_payload_is_safe(&operation) {
                self.repository
                    .mark_not_sent(
                        std::slice::from_ref(&entry),
                        "sensitive_variable_payload",
                        false,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                parked_entries = true;
                break;
            }
            let operation_bytes = serde_json::to_vec(&operation)
                .map_err(|_| SyncError::InvalidData)?
                .len();
            if operation_bytes > PUSH_BATCH_MAX_BYTES {
                // A single operation that can never fit in one push request
                // previously failed the whole round with an opaque error and
                // retried forever. Park it as a standard dead letter instead:
                // it becomes visible in the dead-letter UI and is repairable
                // (retry after shrinking the entity, use-remote, or delete).
                self.repository
                    .mark_not_sent(
                        std::slice::from_ref(&entry),
                        "payload_too_large",
                        false,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                parked_entries = true;
                break;
            }
            if atomic_deletes && bytes + operation_bytes > DELETE_BATCH_MAX_BYTES {
                return Err(SyncError::InvalidData);
            }
            if !atomic_deletes
                && !operations.is_empty()
                && bytes + operation_bytes > PUSH_BATCH_MAX_BYTES
            {
                break;
            }
            bytes += operation_bytes;
            entries.push(entry);
            operations.push(operation);
        }
        // A stale snapshot or byte cutoff must not publish a delete prefix.
        if entries.is_empty() || (atomic_deletes && entries.len() != batch_len) {
            return Ok(parked_entries);
        }
        // Recheck at the outbound side-effect boundary. A periodic flight can
        // outlive an account switch while it materializes local snapshots;
        // the post-response fence alone would prevent commits but not the old
        // flight from sending a request with the new session. `mark_in_flight`
        // awaits, so the live generation must be rechecked with no await
        // between that fence and `transport.push`.
        self.account_is_current(account)?;
        let started_at = self.dependencies.clock.now();
        self.repository
            .mark_in_flight(binding, &entries, &self.worker_id, started_at)
            .await?;
        if let Err(error) = self
            .repository
            .check_send_eligibility(binding)
            .await
            .and_then(|()| self.account_is_current(account))
        {
            self.repository
                .release_unsent_batch(&entries, &self.worker_id, started_at)
                .await?;
            return Err(error);
        }
        let request = PushRequest {
            protocol_version: PROTOCOL_VERSION,
            operations,
        };
        let response = self
            .transport
            .push(&binding.cloud_workspace_id, &request)
            .await;
        self.account_is_current(account)?;
        match response {
            Ok(response) => {
                if let Err(reason) = validate_push_response(&entries, &response) {
                    self.repository
                        .mark_uncertain(&entries, self.dependencies.clock.now())
                        .await?;
                    let _ = self
                        .repository
                        .record_local_diagnostic(
                            &account.account_id,
                            Some(&binding.cloud_workspace_id),
                            "permanent",
                            reason,
                            SyncPhase::Push,
                            self.dependencies.clock.now(),
                        )
                        .await;
                    self.wake_retry_scheduler();
                    return Err(SyncError::InvalidData);
                }
                self.repository
                    .apply_push_results(
                        binding,
                        &entries,
                        &response.results,
                        self.dependencies.clock.as_ref(),
                    )
                    .await?;
                confirmed_api_parents.extend(
                    entries
                        .iter()
                        .filter(|row| {
                            row.operation == "upsert"
                                && matches!(row.entity_type.as_str(), "apiFolder" | "apiRequest")
                        })
                        .filter_map(|row| row.parent_entity_id.clone()),
                );
                Ok(true)
            }
            Err(TransportError::Conflict(details)) => {
                self.repository
                    .mark_not_sent(
                        &entries,
                        "base_version_conflict",
                        true,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                self.repository
                    .record_push_conflict(binding, &details, self.dependencies.clock.now())
                    .await?;
                Err(SyncError::Conflict)
            }
            Err(TransportError::RemoteConflict { problem, details }) => {
                self.record_remote_problem(
                    &account.account_id,
                    Some(&binding.cloud_workspace_id),
                    &problem,
                )
                .await;
                self.repository
                    .mark_not_sent(
                        &entries,
                        "base_version_conflict",
                        true,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                self.repository
                    .record_push_conflict(binding, &details, self.dependencies.clock.now())
                    .await?;
                self.wake_retry_scheduler();
                Err(SyncError::Conflict)
            }
            Err(TransportError::Remote(problem)) => {
                self.record_remote_problem(
                    &account.account_id,
                    Some(&binding.cloud_workspace_id),
                    &problem,
                )
                .await;
                let now = self.dependencies.clock.now();
                let error = problem.sync_error();
                match problem.category {
                    RemoteSyncProblemCategory::Auth | RemoteSyncProblemCategory::Entitlement => {
                        self.repository
                            .mark_not_sent(&entries, error.code(), true, now)
                            .await?;
                        self.wake_retry_scheduler();
                    }
                    RemoteSyncProblemCategory::Protocol => {
                        self.repository
                            .mark_not_sent(&entries, "protocol_version_unsupported", true, now)
                            .await?;
                        self.wake_retry_scheduler();
                    }
                    RemoteSyncProblemCategory::Compatibility => {
                        self.repository
                            .mark_batch_compatibility_waiting(
                                &entries,
                                problem.operation_id.as_deref(),
                                &problem.server_error_code,
                                now,
                            )
                            .await?;
                        self.wake_retry_scheduler();
                    }
                    RemoteSyncProblemCategory::OperationPermanent => {
                        let marked = match problem.operation_id.as_deref() {
                            Some(operation_id) => {
                                self.repository
                                    .mark_batch_permanent_failure(
                                        &entries,
                                        operation_id,
                                        &problem.server_error_code,
                                        now,
                                    )
                                    .await?
                            }
                            None => false,
                        };
                        if !marked {
                            self.repository
                                .release_batch_for_attention(
                                    &entries,
                                    &problem.server_error_code,
                                    now,
                                )
                                .await?;
                        }
                    }
                    RemoteSyncProblemCategory::Workspace
                    | RemoteSyncProblemCategory::SnapshotRequired
                    | RemoteSyncProblemCategory::RequestPermanent => {
                        self.repository
                            .release_batch_for_attention(&entries, &problem.server_error_code, now)
                            .await?;
                    }
                    RemoteSyncProblemCategory::InvalidResponse
                    | RemoteSyncProblemCategory::ResultUnknown => {
                        self.repository.mark_uncertain(&entries, now).await?;
                        self.wake_retry_scheduler();
                    }
                    RemoteSyncProblemCategory::Retryable => {
                        self.repository
                            .mark_not_sent(&entries, &problem.server_error_code, true, now)
                            .await?;
                        self.wake_retry_scheduler();
                    }
                    RemoteSyncProblemCategory::Conflict => {
                        self.repository.mark_uncertain(&entries, now).await?;
                        self.wake_retry_scheduler();
                    }
                }
                Err(error)
            }
            Err(TransportError::Unauthorized) => {
                self.repository
                    .mark_not_sent(
                        &entries,
                        SyncError::Unauthorized.code(),
                        true,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                self.wake_retry_scheduler();
                Err(SyncError::Unauthorized)
            }
            Err(TransportError::EntitlementRequired) => {
                self.repository
                    .mark_not_sent(
                        &entries,
                        SyncError::EntitlementRequired.code(),
                        true,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                self.wake_retry_scheduler();
                Err(SyncError::EntitlementRequired)
            }
            Err(TransportError::ProtocolIncompatible) => {
                self.repository
                    .mark_not_sent(
                        &entries,
                        "protocol_version_unsupported",
                        true,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                self.wake_retry_scheduler();
                Err(SyncError::ProtocolIncompatible)
            }
            Err(TransportError::PermanentOperation { code, operation_id }) => {
                let now = self.dependencies.clock.now();
                if !self
                    .repository
                    .mark_batch_permanent_failure(&entries, &operation_id, &code, now)
                    .await?
                {
                    self.repository
                        .release_batch_for_attention(&entries, &code, now)
                        .await?;
                }
                Err(SyncError::Permanent)
            }
            Err(TransportError::Permanent(code)) => {
                self.repository
                    .release_batch_for_attention(&entries, &code, self.dependencies.clock.now())
                    .await?;
                Err(SyncError::Permanent)
            }
            Err(TransportError::NotFound) => {
                self.repository
                    .release_batch_for_attention(
                        &entries,
                        "not_found",
                        self.dependencies.clock.now(),
                    )
                    .await?;
                Err(SyncError::NotFound)
            }
            Err(TransportError::InvalidResponse | TransportError::ResultUnknown) => {
                self.repository
                    .mark_uncertain(&entries, self.dependencies.clock.now())
                    .await?;
                self.wake_retry_scheduler();
                Err(SyncError::Transport)
            }
            Err(TransportError::Retryable) => {
                self.repository
                    .mark_not_sent(
                        &entries,
                        "retryable_transport",
                        true,
                        self.dependencies.clock.now(),
                    )
                    .await?;
                self.wake_retry_scheduler();
                Err(SyncError::Transport)
            }
        }
    }
}

fn validate_push_response(
    entries: &[OutboxEntry],
    response: &crate::PushResponse,
) -> Result<(), &'static str> {
    if response.protocol_version != PROTOCOL_VERSION || response.current_cursor < 0 {
        return Err("push_invalid_response");
    }
    if entries.len() != response.results.len() {
        return Err("push_result_count_mismatch");
    }
    let expected = entries
        .iter()
        .map(|entry| entry.operation_id.as_str())
        .collect::<HashSet<_>>();
    let actual = response
        .results
        .iter()
        .map(|result| result.operation_id.as_str())
        .collect::<HashSet<_>>();
    if actual.len() != response.results.len() || actual != expected {
        return Err("push_missing_operation_result");
    }
    Ok(())
}

fn build_push_operation(entry: &OutboxEntry) -> Result<PushOperation, SyncError> {
    let operation = SyncOperation::parse(&entry.operation)?;
    let payload = entry
        .canonical_payload_json
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(|_| SyncError::InvalidData)?;
    if (operation == SyncOperation::Upsert) != payload.is_some()
        || (operation == SyncOperation::Delete) != entry.deleted_at.is_some()
    {
        return Err(SyncError::InvalidData);
    }
    Ok(PushOperation {
        operation_id: entry.operation_id.clone(),
        entity_type: SyncEntityType::parse(&entry.entity_type)?,
        entity_id: entry.entity_id.clone(),
        parent_entity_id: entry.parent_entity_id.clone(),
        operation,
        base_version: entry.base_version,
        payload_schema_version: entry.payload_schema_version,
        payload,
    })
}

fn variable_payload_is_safe(operation: &PushOperation) -> bool {
    if !matches!(
        operation.entity_type,
        SyncEntityType::WorkspaceVariable | SyncEntityType::WorkspaceEnvironmentVariable
    ) {
        return true;
    }
    let Some(payload) = &operation.payload else {
        return true;
    };
    let Some(value) = payload.get("value").and_then(serde_json::Value::as_str) else {
        return true;
    };
    !unfour_core::redaction::is_sensitive_workspace_variable(
        payload
            .get("key")
            .and_then(serde_json::Value::as_str)
            .unwrap_or(""),
        value,
        payload
            .get("isSecret")
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false),
    )
}
