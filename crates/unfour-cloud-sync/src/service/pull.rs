//! Validate and apply incremental pages without acknowledging unseen changes.
//! Remote preparation, Core application, entity state and cursor commit atomically.

use sqlx::SqliteConnection;
use std::collections::{HashMap, HashSet};

use super::external_apply::{merge_external_pages, ExternalApplyCleanup};
use super::{SyncService, MAX_REMOTE_PAGES};
use crate::canonical::parse_remote_change_as;
use crate::conflict_scope::{self, DeleteSet};
use crate::entity_registry::local_delete_is_already_equivalent_on;
use crate::remote_compatibility::{remote_change_disposition, RemoteEntityDisposition};
use crate::{
    ChangesPage, RemoteEntityRecord, SyncAccountContext, SyncBinding, SyncEntityType, SyncError,
    SyncOperation, SyncPhase, SyncRepository, TransportError, PROTOCOL_VERSION,
};

const PULL_PAGE_LIMIT: usize = 200;

impl SyncService {
    pub(super) async fn pull(
        &self,
        account: &SyncAccountContext,
        binding: &SyncBinding,
    ) -> Result<(), SyncError> {
        let mut cursor = binding.last_pulled_cursor;
        let mut pinned_current = None;
        for _ in 0..MAX_REMOTE_PAGES {
            self.repository.check_send_eligibility(binding).await?;
            self.account_is_current(account)?;
            let page = match self
                .transport
                .changes(&binding.cloud_workspace_id, cursor, PULL_PAGE_LIMIT)
                .await
            {
                Ok(page) => page,
                Err(TransportError::Remote(problem)) => {
                    self.record_remote_problem(
                        &account.account_id,
                        Some(&binding.cloud_workspace_id),
                        &problem,
                    )
                    .await;
                    return Err(problem.sync_error());
                }
                Err(TransportError::RemoteConflict { problem, .. }) => {
                    self.record_remote_problem(
                        &account.account_id,
                        Some(&binding.cloud_workspace_id),
                        &problem,
                    )
                    .await;
                    return Err(SyncError::Conflict);
                }
                Err(error) => return Err(SyncError::from(error)),
            };
            self.account_is_current(account)?;
            if let Err(reason) = validate_changes_page(binding, cursor, pinned_current, &page) {
                let _ = self
                    .repository
                    .record_local_diagnostic(
                        &account.account_id,
                        Some(&binding.cloud_workspace_id),
                        "permanent",
                        reason,
                        SyncPhase::Changes,
                        self.dependencies.clock.now(),
                    )
                    .await;
                return Err(SyncError::InvalidData);
            }
            pinned_current = Some(page.current_cursor);
            let now = self.dependencies.clock.now().to_rfc3339();
            let mut tx = self.repository.pool().begin_with("BEGIN IMMEDIATE").await?;
            SyncRepository::assert_binding_generation_on(&mut tx, binding).await?;
            let mut received = Vec::with_capacity(page.changes.len());
            for change in &page.changes {
                let disposition = remote_change_disposition(change)?;
                let compatibility_state = match disposition {
                    RemoteEntityDisposition::Apply(_) => "supported",
                    RemoteEntityDisposition::SkipUnknownEntity
                    | RemoteEntityDisposition::SkipUnsupportedPayload => {
                        SyncRepository::record_remote_skip_on(
                            &mut tx,
                            &binding.account_id,
                            &binding.cloud_workspace_id,
                            "remote_entity_compatibility_deferred",
                            SyncPhase::Changes,
                            &change.entity_type,
                            &change.entity_id,
                            &now,
                        )
                        .await?;
                        "deferred_compatibility"
                    }
                };
                let is_latest = SyncRepository::record_remote_change_on(
                    &mut tx,
                    binding,
                    change,
                    compatibility_state,
                    &now,
                )
                .await?;
                received.push((change, disposition, is_latest));
            }
            // Re-evaluate all retained envelopes before deciding whether this
            // reader must wait. A row deferred by an older binary may already
            // be supported after restart, even when the server has no new
            // changes to redeliver.
            let remote_records =
                SyncRepository::reclassify_remote_entities_on(&mut tx, binding, &now).await?;
            if remote_records
                .iter()
                .any(|record| record.compatibility_state == "deferred_compatibility")
            {
                SyncRepository::advance_cursor_on(&mut tx, binding, page.next_cursor, &now).await?;
                SyncRepository::mark_binding_compatibility_waiting_on(&mut tx, binding, &now)
                    .await?;
                tx.commit().await?;
                cursor = page.next_cursor;
                if page.next_cursor == page.current_cursor {
                    return Err(SyncError::CompatibilityWaiting);
                }
                continue;
            }
            let mut safe_pages = Vec::new();
            let mut safe_changes = Vec::new();
            // A name can be created, deleted and reused on this very page.
            // Acknowledge each echo, but avoid reserving a superseded key.
            let latest: HashMap<_, _> = received
                .iter()
                .filter(|(_, _, advanced)| *advanced)
                .map(|(c, _, _)| ((&c.entity_type, &c.entity_id), c.server_version))
                .collect();
            for (change, disposition, is_latest) in received {
                if !is_latest {
                    continue;
                }
                let entity_type = match disposition {
                    RemoteEntityDisposition::Apply(entity_type) => entity_type,
                    RemoteEntityDisposition::SkipUnknownEntity
                    | RemoteEntityDisposition::SkipUnsupportedPayload => continue,
                };
                let superseded_key = matches!(
                    entity_type,
                    SyncEntityType::WorkspaceVariable
                        | SyncEntityType::WorkspaceEnvironment
                        | SyncEntityType::WorkspaceEnvironmentVariable
                ) && latest.get(&(&change.entity_type, &change.entity_id))
                    != Some(&change.server_version);
                if change.operation == SyncOperation::Delete
                    || superseded_key
                    || SyncRepository::live_key_owner_on(&mut tx, binding, change, entity_type)
                        .await?
                        .is_some()
                {
                    // The root can be on any later page. Store the tombstone
                    // with this cursor but defer its effects until the terminal
                    // transaction can inspect the entire pending hierarchy.
                    SyncRepository::acknowledge_echo_on(
                        &mut tx,
                        binding,
                        change,
                        entity_type,
                        &now,
                    )
                    .await?;
                    continue;
                }
                if SyncRepository::prepare_remote_change_on(
                    &mut tx,
                    binding,
                    change,
                    entity_type,
                    &now,
                )
                .await?
                {
                    safe_pages.push(parse_remote_change_as(
                        &binding.local_workspace_id,
                        entity_type,
                        change,
                    )?);
                    safe_changes.push((change, entity_type));
                }
            }
            let external = merge_external_pages(safe_pages);
            let cleanup = self
                .apply_external_page_on(&mut tx, "pro.sync.pull", external)
                .await?;
            for (change, entity_type) in safe_changes {
                if !cleanup.materialized(entity_type.into(), &change.entity_id) {
                    continue;
                }
                SyncRepository::record_applied_remote_on(
                    &mut tx,
                    binding,
                    change,
                    entity_type,
                    &now,
                )
                .await?;
            }
            let terminal = page.next_cursor == page.current_cursor;
            let replay = if terminal {
                Some(
                    self.reapply_retained_remote_on(&mut tx, binding, remote_records, &now)
                        .await?,
                )
            } else {
                None
            };
            SyncRepository::advance_cursor_on(&mut tx, binding, page.next_cursor, &now).await?;
            tx.commit().await?;
            self.finish_external_cleanup(cleanup).await;
            cursor = page.next_cursor;
            if let Some(replay) = replay {
                self.finish_external_cleanup(replay).await;
                return Ok(());
            }
        }
        Err(SyncError::InvalidData)
    }

    async fn reapply_retained_remote_on(
        &self,
        tx: &mut SqliteConnection,
        binding: &SyncBinding,
        records: Vec<RemoteEntityRecord>,
        now: &str,
    ) -> Result<ExternalApplyCleanup, SyncError> {
        let mut pending = Vec::new();
        let mut deletes = DeleteSet::default();
        for record in &records {
            if SyncRepository::entity_state_is_current_synced_on(tx, binding, record).await?
                || SyncRepository::entity_state_version_on(
                    tx,
                    binding,
                    &record.entity_type,
                    &record.entity_id,
                )
                .await?
                .is_some_and(|version| version > record.server_version)
            {
                continue;
            }
            let entity_type = SyncEntityType::parse(&record.entity_type)?;
            if record.operation == "delete" {
                deletes.insert(
                    entity_type,
                    &record.entity_id,
                    record.parent_entity_id.as_deref(),
                );
            }
            pending.push((record, entity_type));
        }

        let mut delete_conflicts = HashMap::new();
        let mut releasing = HashSet::new();
        // The retained order is topological, then by id. Release unique
        // names before inserting replacement ids, independently of id order.
        pending.sort_by_key(|(record, _)| record.operation != "delete");
        let mut blocked_parents = HashSet::new();
        let mut pages = Vec::new();
        let mut applied = Vec::new();
        for (record, entity_type) in pending {
            let change = record.as_change(binding.last_pulled_cursor)?;
            if change.operation == SyncOperation::Upsert
                && change
                    .parent_entity_id
                    .as_ref()
                    .is_some_and(|parent| blocked_parents.contains(parent))
            {
                blocked_parents.insert(change.entity_id.clone());
                continue;
            }
            // An unresolved or locally kept delete still owns its unique key.
            // Leave the replacement in durable remote storage for a later
            // pull instead of rolling back the conflict and its cursor.
            if let Some(owner) =
                SyncRepository::live_key_owner_on(tx, binding, &change, entity_type).await?
            {
                if !releasing.contains(&(entity_type, owner.as_str())) {
                    SyncRepository::record_remote_skip_on(
                        tx,
                        &binding.account_id,
                        &binding.cloud_workspace_id,
                        "remote_unique_key_in_use",
                        SyncPhase::Changes,
                        &change.entity_type,
                        &change.entity_id,
                        now,
                    )
                    .await?;
                    blocked_parents.insert(change.entity_id.clone());
                    continue;
                }
            }
            let mut aggregate_conflict = false;
            if change.operation == SyncOperation::Delete {
                let root = deletes.root((entity_type, &record.entity_id))?;
                aggregate_conflict = if let Some(&conflict) = delete_conflicts.get(&root) {
                    conflict
                } else {
                    let conflict = conflict_scope::has_local_intent_on(
                        tx,
                        binding,
                        root.0,
                        root.1,
                        SyncOperation::Delete,
                    )
                    .await?;
                    delete_conflicts.insert(root, conflict);
                    conflict
                };
                // A server-only descendant has no local revision to restore.
                // Still let preparation check for its own local intent.
                if aggregate_conflict
                    && root != (entity_type, record.entity_id.as_str())
                    && local_delete_is_already_equivalent_on(
                        tx,
                        &binding.local_workspace_id,
                        entity_type,
                        &record.entity_id,
                    )
                    .await?
                {
                    aggregate_conflict = false;
                }
            }
            if !SyncRepository::prepare_remote_replay_on(
                tx,
                binding,
                &change,
                record.operation_id.as_deref(),
                entity_type,
                aggregate_conflict,
                now,
            )
            .await?
            {
                blocked_parents.insert(change.entity_id.clone());
                continue;
            }
            if change.operation == SyncOperation::Delete {
                releasing.insert((entity_type, record.entity_id.as_str()));
                blocked_parents.insert(change.entity_id.clone());
            }
            pages.push(parse_remote_change_as(
                &binding.local_workspace_id,
                entity_type,
                &change,
            )?);
            applied.push(record);
        }
        let cleanup = self
            .apply_external_page_on(tx, "pro.sync.remote_reapply", merge_external_pages(pages))
            .await?;
        for record in applied {
            let Ok(entity_type) = crate::SyncEntityType::parse(&record.entity_type) else {
                continue;
            };
            if !cleanup.materialized(entity_type.into(), &record.entity_id) {
                continue;
            }
            SyncRepository::record_replayed_remote_state_on(tx, binding, record, now).await?;
        }
        Ok(cleanup)
    }
}

fn validate_changes_page(
    binding: &SyncBinding,
    requested_cursor: i64,
    pinned_current: Option<i64>,
    page: &ChangesPage,
) -> Result<(), &'static str> {
    if page.protocol_version != PROTOCOL_VERSION {
        return Err("pull_invalid_protocol_version");
    }
    if page.cloud_workspace_id != binding.cloud_workspace_id {
        return Err("pull_workspace_mismatch");
    }
    if pinned_current.is_some_and(|current| current != page.current_cursor) {
        return Err("pull_current_cursor_changed");
    }
    if page.current_cursor < requested_cursor
        || page.next_cursor < requested_cursor
        || page.next_cursor > page.current_cursor
    {
        return Err("pull_cursor_out_of_range");
    }
    let cursor_sequence_is_complete = if page.changes.is_empty() {
        page.next_cursor == requested_cursor && page.current_cursor == requested_cursor
    } else {
        page.changes.first().map(|change| change.cursor) == requested_cursor.checked_add(1)
            && page.changes.last().map(|change| change.cursor) == Some(page.next_cursor)
            && page
                .changes
                .windows(2)
                .all(|pair| pair[0].cursor.checked_add(1) == Some(pair[1].cursor))
    };
    let valid = cursor_sequence_is_complete
        && page
            .changes
            .iter()
            .all(|change| change.cursor > requested_cursor && change.cursor <= page.next_cursor);
    valid.then_some(()).ok_or("pull_cursor_gap")
}
