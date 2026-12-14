//! Persist network attempt outcomes, leases, retries and initial-upload acknowledgements.
//! A successful push updates entity versions, never the pull cursor.

use chrono::{DateTime, Duration, Utc};
use sqlx::SqliteConnection;

use super::SyncRepository;
use crate::{Clock, OutboxEntry, PushResult, PushResultStatus, SyncBinding, SyncError};

const LEASE_DURATION: Duration = Duration::seconds(45);

impl SyncRepository {
    pub async fn recover_expired_leases(
        &self,
        account_id: &str,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let now = now.to_rfc3339();
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            r#"UPDATE cloud_sync_attempts SET status = 'uncertain', lease_owner = NULL,
                 lease_expires_at = NULL, error_code = 'lease_expired'
               WHERE account_id = ?1 AND status = 'in_flight' AND lease_expires_at <= ?2"#,
        )
        .bind(account_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            r#"UPDATE cloud_sync_outbox SET status = 'pending', lease_owner = NULL,
                 lease_started_at = NULL, lease_expires_at = NULL, next_attempt_at = ?2,
                 last_error = 'lease_expired', updated_at = ?2
               WHERE account_id = ?1 AND status = 'in_flight' AND lease_expires_at <= ?2"#,
        )
        .bind(account_id)
        .bind(&now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn mark_in_flight(
        &self,
        binding: &SyncBinding,
        entries: &[OutboxEntry],
        lease_owner: &str,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let started = now.to_rfc3339();
        let expires = (now + LEASE_DURATION).to_rfc3339();
        // Claim and validate in one write transaction. Pause or owner changes
        // committed while we were building the batch must win over this lease.
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        Self::assert_binding_generation_on(&mut tx, binding).await?;
        for entry in entries {
            if entry.account_id != binding.account_id
                || entry.cloud_workspace_id != binding.cloud_workspace_id
                || entry.local_workspace_id != binding.local_workspace_id
            {
                return Err(SyncError::AccountChanged);
            }
            sqlx::query(
                r#"INSERT INTO cloud_sync_attempts (
                     account_id, cloud_workspace_id, operation_id, entity_type, entity_id,
                     base_version, status, lease_owner, started_at, lease_expires_at
                   ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'in_flight', ?7, ?8, ?9)
                   ON CONFLICT(account_id, cloud_workspace_id, operation_id) DO UPDATE SET
                     status = 'in_flight', lease_owner = excluded.lease_owner,
                     started_at = excluded.started_at, lease_expires_at = excluded.lease_expires_at,
                     finished_at = NULL, error_code = NULL"#,
            )
            .bind(&entry.account_id)
            .bind(&entry.cloud_workspace_id)
            .bind(&entry.operation_id)
            .bind(&entry.entity_type)
            .bind(&entry.entity_id)
            .bind(entry.base_version)
            .bind(lease_owner)
            .bind(&started)
            .bind(&expires)
            .execute(&mut *tx)
            .await?;
            let changed = sqlx::query(
                r#"UPDATE cloud_sync_outbox SET status = 'in_flight', lease_owner = ?1,
                     lease_started_at = ?2, lease_expires_at = ?3, updated_at = ?2
                   WHERE account_id = ?4 AND operation_id = ?5 AND cloud_workspace_id = ?6
                     AND status = ?7 AND status IN ('pending', 'uncertain')"#,
            )
            .bind(lease_owner)
            .bind(&started)
            .bind(&expires)
            .bind(&entry.account_id)
            .bind(&entry.operation_id)
            .bind(&entry.cloud_workspace_id)
            .bind(&entry.status)
            .execute(&mut *tx)
            .await?
            .rows_affected();
            if changed != 1 {
                return Err(SyncError::Storage);
            }
        }
        tx.commit().await?;
        Ok(())
    }

    pub(crate) async fn check_send_eligibility(
        &self,
        binding: &SyncBinding,
    ) -> Result<(), SyncError> {
        let mut connection = self.pool.acquire().await?;
        Self::assert_binding_generation_on(&mut connection, binding).await
    }

    /// Called only *before* invoking transport. Do not spend a retry, reset an
    /// older uncertain attempt, or replace a newer head/lease for this entity.
    pub(crate) async fn release_unsent_batch(
        &self,
        entries: &[OutboxEntry],
        lease_owner: &str,
        started_at: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let started_at = started_at.to_rfc3339();
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            let unknown =
                entry.status == "uncertain" || entry.last_error.as_deref() == Some("lease_expired");
            sqlx::query(
                r#"UPDATE cloud_sync_attempts
                   SET status = CASE WHEN ?1 THEN 'uncertain' ELSE 'failed' END,
                       lease_owner = NULL, lease_expires_at = NULL,
                       error_code = CASE WHEN ?1 THEN ?2 ELSE 'send_cancelled' END
                   WHERE account_id = ?3 AND cloud_workspace_id = ?4 AND operation_id = ?5
                     AND status = 'in_flight' AND lease_owner = ?6 AND started_at = ?7"#,
            )
            .bind(unknown)
            .bind(&entry.last_error)
            .bind(&entry.account_id)
            .bind(&entry.cloud_workspace_id)
            .bind(&entry.operation_id)
            .bind(lease_owner)
            .bind(&started_at)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                r#"UPDATE cloud_sync_outbox
                   SET status = ?1, lease_owner = NULL, lease_started_at = NULL, lease_expires_at = NULL
                   WHERE account_id = ?2 AND cloud_workspace_id = ?3 AND operation_id = ?4
                     AND status = 'in_flight' AND lease_owner = ?5 AND lease_started_at = ?6"#,
            )
            .bind(&entry.status).bind(&entry.account_id)
            .bind(&entry.cloud_workspace_id).bind(&entry.operation_id)
            .bind(lease_owner).bind(&started_at).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn mark_uncertain(
        &self,
        entries: &[OutboxEntry],
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let next = (now + Duration::seconds(5)).to_rfc3339();
        let now = now.to_rfc3339();
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            sqlx::query(
                "UPDATE cloud_sync_attempts SET status = 'uncertain', lease_owner = NULL, lease_expires_at = NULL, error_code = 'result_unknown' WHERE account_id = ?1 AND cloud_workspace_id = ?2 AND operation_id = ?3",
            ).bind(&entry.account_id).bind(&entry.cloud_workspace_id).bind(&entry.operation_id).execute(&mut *tx).await?;
            sqlx::query(
                r#"UPDATE cloud_sync_outbox SET status = 'uncertain', attempt_count = attempt_count + 1,
                     next_attempt_at = ?1, lease_owner = NULL, lease_started_at = NULL,
                     lease_expires_at = NULL, last_error = 'result_unknown', updated_at = ?2
                   WHERE account_id = ?3 AND operation_id = ?4 AND status = 'in_flight'"#,
            ).bind(&next).bind(&now).bind(&entry.account_id).bind(&entry.operation_id).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn mark_not_sent(
        &self,
        entries: &[OutboxEntry],
        error_code: &str,
        retryable: bool,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let now_text = now.to_rfc3339();
        // Delete members retry together. Different per-row jitter would wake
        // the scheduler repeatedly before the last member becomes eligible.
        let delete_retry = entries
            .iter()
            .filter(|row| row.operation == "delete")
            .max_by_key(|row| row.attempt_count);
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            let retry = delete_retry
                .filter(|_| entry.operation == "delete")
                .unwrap_or(entry);
            let exponent = retry.attempt_count.clamp(0, 8) as u32;
            let jitter_ms = retry.operation_id.bytes().fold(0_u64, |value, byte| {
                value.wrapping_mul(31).wrapping_add(byte as u64)
            }) % 1_000;
            let next = now
                + Duration::seconds((1_i64 << exponent).min(300))
                + Duration::milliseconds(jitter_ms as i64);
            sqlx::query(
                "UPDATE cloud_sync_attempts SET status = 'failed', finished_at = ?1, lease_owner = NULL, lease_expires_at = NULL, error_code = ?2 WHERE account_id = ?3 AND cloud_workspace_id = ?4 AND operation_id = ?5",
            ).bind(&now_text).bind(error_code).bind(&entry.account_id).bind(&entry.cloud_workspace_id).bind(&entry.operation_id).execute(&mut *tx).await?;
            sqlx::query(
                r#"UPDATE cloud_sync_outbox SET status = ?1, attempt_count = attempt_count + 1,
                     next_attempt_at = ?2, lease_owner = NULL, lease_started_at = NULL,
                     lease_expires_at = NULL, last_error = ?3, updated_at = ?4
                   WHERE account_id = ?5 AND operation_id = ?6"#,
            )
            .bind(if retryable { "pending" } else { "dead" })
            .bind(retryable.then(|| next.to_rfc3339()))
            .bind(error_code)
            .bind(&now_text)
            .bind(&entry.account_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
            Self::record_diagnostic_on(
                &mut tx,
                &entry.account_id,
                Some(&entry.cloud_workspace_id),
                if retryable {
                    "retryable"
                } else {
                    "dead_letter"
                },
                error_code,
                Some(&entry.entity_type),
                Some(&entry.entity_id),
                &now_text,
            )
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// A permanent operation-level batch failure is still an atomic server
    /// rollback. Persist the one operation the server identified as dead and
    /// return every other operation to a clean pending state in one local
    /// transaction. This intentionally does not reuse `mark_not_sent` for the
    /// whole batch: doing so recreates one dead letter per rolled-back row.
    pub async fn mark_batch_permanent_failure(
        &self,
        entries: &[OutboxEntry],
        failed_operation_id: &str,
        error_code: &str,
        now: DateTime<Utc>,
    ) -> Result<bool, SyncError> {
        if !entries
            .iter()
            .any(|entry| entry.operation_id == failed_operation_id)
        {
            return Ok(false);
        }
        let now_text = now.to_rfc3339();
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            let failed = entry.operation_id == failed_operation_id;
            let persisted_error = if failed {
                error_code
            } else {
                "batch_rolled_back"
            };
            sqlx::query(
                r#"UPDATE cloud_sync_attempts SET status = 'failed', finished_at = ?1,
                     lease_owner = NULL, lease_expires_at = NULL, error_code = ?2
                   WHERE account_id = ?3 AND cloud_workspace_id = ?4 AND operation_id = ?5"#,
            )
            .bind(&now_text)
            .bind(persisted_error)
            .bind(&entry.account_id)
            .bind(&entry.cloud_workspace_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                r#"UPDATE cloud_sync_outbox SET status = ?1,
                     attempt_count = attempt_count + 1,
                     next_attempt_at = NULL, lease_owner = NULL,
                     lease_started_at = NULL, lease_expires_at = NULL,
                     last_error = ?2, updated_at = ?3
                   WHERE account_id = ?4 AND operation_id = ?5"#,
            )
            .bind(if failed { "dead" } else { "pending" })
            .bind(failed.then_some(error_code))
            .bind(&now_text)
            .bind(&entry.account_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
            Self::record_diagnostic_on(
                &mut tx,
                &entry.account_id,
                Some(&entry.cloud_workspace_id),
                if failed { "dead_letter" } else { "retryable" },
                persisted_error,
                Some(&entry.entity_type),
                Some(&entry.entity_id),
                &now_text,
            )
            .await?;
        }
        tx.commit().await?;
        Ok(true)
    }

    /// A compatibility rejection rolls the server batch back atomically, but
    /// no valid local intent becomes a dead letter. When the server identifies
    /// one operation, only that operation is delayed; independent peers are
    /// immediately eligible for a smaller subsequent batch.
    pub async fn mark_batch_compatibility_waiting(
        &self,
        entries: &[OutboxEntry],
        failed_operation_id: Option<&str>,
        error_code: &str,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let identified = failed_operation_id.filter(|operation_id| {
            entries
                .iter()
                .any(|entry| entry.operation_id == *operation_id)
        });
        let now_text = now.to_rfc3339();
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            let waits = identified.is_none_or(|operation_id| entry.operation_id == operation_id);
            let exponent = entry.attempt_count.clamp(0, 8) as u32;
            let jitter_ms = entry.operation_id.bytes().fold(0_u64, |value, byte| {
                value.wrapping_mul(31).wrapping_add(byte as u64)
            }) % 1_000;
            let next = now
                + Duration::seconds((1_i64 << exponent).min(300))
                + Duration::milliseconds(jitter_ms as i64);
            let persisted_error = waits.then_some(error_code);
            sqlx::query(
                r#"UPDATE cloud_sync_attempts SET status = 'failed', finished_at = ?1,
                     lease_owner = NULL, lease_expires_at = NULL, error_code = ?2
                   WHERE account_id = ?3 AND cloud_workspace_id = ?4 AND operation_id = ?5"#,
            )
            .bind(&now_text)
            .bind(if waits {
                error_code
            } else {
                "batch_rolled_back"
            })
            .bind(&entry.account_id)
            .bind(&entry.cloud_workspace_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                r#"UPDATE cloud_sync_outbox SET status = 'pending',
                     attempt_count = attempt_count + 1, next_attempt_at = ?1,
                     lease_owner = NULL, lease_started_at = NULL, lease_expires_at = NULL,
                     last_error = ?2, updated_at = ?3
                   WHERE account_id = ?4 AND operation_id = ?5"#,
            )
            .bind(waits.then(|| next.to_rfc3339()))
            .bind(persisted_error)
            .bind(&now_text)
            .bind(&entry.account_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
            Self::record_diagnostic_on(
                &mut tx,
                &entry.account_id,
                Some(&entry.cloud_workspace_id),
                "retryable",
                if waits {
                    error_code
                } else {
                    "batch_rolled_back"
                },
                Some(&entry.entity_type),
                Some(&entry.entity_id),
                &now_text,
            )
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Releases a whole atomically rolled-back batch without manufacturing
    /// entity dead letters. Used for workspace/request failures that do not
    /// safely identify one operation.
    pub async fn release_batch_for_attention(
        &self,
        entries: &[OutboxEntry],
        error_code: &str,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let now = now.to_rfc3339();
        let mut tx = self.pool.begin().await?;
        for entry in entries {
            sqlx::query(
                r#"UPDATE cloud_sync_attempts SET status = 'failed', finished_at = ?1,
                     lease_owner = NULL, lease_expires_at = NULL, error_code = ?2
                   WHERE account_id = ?3 AND cloud_workspace_id = ?4 AND operation_id = ?5"#,
            )
            .bind(&now)
            .bind(error_code)
            .bind(&entry.account_id)
            .bind(&entry.cloud_workspace_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                r#"UPDATE cloud_sync_outbox SET status = 'pending', next_attempt_at = NULL,
                     lease_owner = NULL, lease_started_at = NULL, lease_expires_at = NULL,
                     last_error = ?1, updated_at = ?2
                   WHERE account_id = ?3 AND operation_id = ?4"#,
            )
            .bind(error_code)
            .bind(&now)
            .bind(&entry.account_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn defer_due_retries(
        &self,
        account_id: &str,
        workspace_id: &str,
        next_attempt_at: DateTime<Utc>,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        self.finish_due_retries(account_id, workspace_id, Some(next_attempt_at), now)
            .await
    }

    pub(crate) async fn finish_due_retries(
        &self,
        account_id: &str,
        workspace_id: &str,
        next_attempt_at: Option<DateTime<Utc>>,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        sqlx::query(
            r#"UPDATE cloud_sync_outbox SET next_attempt_at = ?1, updated_at = ?2
               WHERE account_id = ?3 AND local_workspace_id = ?4
                 AND status IN ('pending', 'uncertain')
                 AND next_attempt_at IS NOT NULL AND next_attempt_at <= ?2"#,
        )
        .bind(next_attempt_at.map(|at| at.to_rfc3339()))
        .bind(now.to_rfc3339())
        .bind(account_id)
        .bind(workspace_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn apply_push_results(
        &self,
        binding: &SyncBinding,
        entries: &[OutboxEntry],
        results: &[PushResult],
        clock: &dyn Clock,
    ) -> Result<(), SyncError> {
        if entries.len() != results.len() {
            return Err(SyncError::InvalidData);
        }
        let now = clock.now().to_rfc3339();
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        Self::assert_binding_generation_on(&mut tx, binding).await?;
        for entry in entries {
            let result = results
                .iter()
                .find(|result| result.operation_id == entry.operation_id)
                .ok_or(SyncError::InvalidData)?;
            let attempt_status = match result.status {
                PushResultStatus::Applied => "applied",
                PushResultStatus::NoOp => "no_op",
            };
            sqlx::query(
                r#"UPDATE cloud_sync_attempts SET status = ?1, finished_at = ?2,
                     result_server_version = ?3, result_cursor = ?4,
                     lease_owner = NULL, lease_expires_at = NULL, error_code = NULL
                   WHERE account_id = ?5 AND cloud_workspace_id = ?6 AND operation_id = ?7"#,
            )
            .bind(attempt_status)
            .bind(&now)
            .bind(result.server_version)
            .bind(result.cursor)
            .bind(&entry.account_id)
            .bind(&entry.cloud_workspace_id)
            .bind(&entry.operation_id)
            .execute(&mut *tx)
            .await?;
            Self::record_success_on(&mut tx, entry, result.server_version, &now).await?;
        }
        sqlx::query(
            r#"UPDATE cloud_sync_workspace_bindings SET
                 initial_confirmed = MIN(initial_total, initial_confirmed + ?1),
                 initialization_checkpoint = ?2,
                 updated_at = ?3
               WHERE account_id = ?4 AND local_workspace_id = ?5"#,
        )
        .bind(entries.len() as i64)
        .bind(entries.last().map(|entry| entry.operation_id.as_str()))
        .bind(&now)
        .bind(&binding.account_id)
        .bind(&binding.local_workspace_id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    async fn record_success_on(
        connection: &mut SqliteConnection,
        entry: &OutboxEntry,
        server_version: i64,
        now: &str,
    ) -> Result<(), SyncError> {
        sqlx::query(
            r#"INSERT INTO cloud_sync_entity_state (
                 account_id, cloud_workspace_id, entity_type, entity_id, server_version,
                 last_operation_id, sync_status, applied_reader_revision, updated_at
               ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'synced', ?7, ?8)
               ON CONFLICT(account_id, cloud_workspace_id, entity_type, entity_id) DO UPDATE SET
                 server_version = MAX(server_version, excluded.server_version),
                 last_operation_id = excluded.last_operation_id,
                 sync_status = CASE WHEN sync_status = 'conflict' THEN 'conflict' ELSE 'synced' END,
                 applied_reader_revision = CASE
                   WHEN cloud_sync_entity_state.sync_status = 'conflict'
                     THEN cloud_sync_entity_state.applied_reader_revision
                   ELSE MAX(cloud_sync_entity_state.applied_reader_revision, excluded.applied_reader_revision)
                 END,
                 updated_at = excluded.updated_at"#,
        )
        .bind(&entry.account_id)
        .bind(&entry.cloud_workspace_id)
        .bind(&entry.entity_type)
        .bind(&entry.entity_id)
        .bind(server_version)
        .bind(&entry.operation_id)
        .bind(crate::reader_revision_for_wire(&entry.entity_type))
        .bind(now)
        .execute(&mut *connection)
        .await?;
        sqlx::query("DELETE FROM cloud_sync_outbox WHERE account_id = ?1 AND operation_id = ?2")
            .bind(&entry.account_id)
            .bind(&entry.operation_id)
            .execute(&mut *connection)
            .await?;
        Self::advance_replacement_base_on(
            connection,
            (&entry.account_id, &entry.cloud_workspace_id),
            (&entry.entity_type, &entry.entity_id),
            entry.parent_entity_id.as_deref(),
            server_version,
            now,
        )
        .await
    }

    /// A queued delete may replace a move while that move is in flight.
    /// Advance the confirmed version and its wire parent together, whether
    /// confirmation arrived in a Push response or a Changes echo.
    pub(super) async fn advance_replacement_base_on(
        connection: &mut SqliteConnection,
        scope: (&str, &str),
        entity: (&str, &str),
        parent: Option<&str>,
        version: i64,
        now: &str,
    ) -> Result<(), SyncError> {
        sqlx::query(
            r#"UPDATE cloud_sync_outbox SET base_version = ?1, updated_at = ?2,
                 parent_entity_id = CASE
                   WHEN operation = 'delete' AND entity_type IN ('apiFolder', 'apiRequest')
                     THEN COALESCE(?7, parent_entity_id)
                   ELSE parent_entity_id END
               WHERE account_id = ?3 AND cloud_workspace_id = ?4 AND entity_type = ?5 AND entity_id = ?6
                 AND base_version < ?1 AND NOT EXISTS (
                   SELECT 1 FROM cloud_sync_attempts a WHERE a.account_id = ?3
                     AND a.cloud_workspace_id = ?4 AND a.operation_id = cloud_sync_outbox.operation_id
                 )"#,
        ).bind(version).bind(now).bind(scope.0).bind(scope.1)
         .bind(entity.0).bind(entity.1).bind(parent).execute(connection).await?;
        Ok(())
    }
}
