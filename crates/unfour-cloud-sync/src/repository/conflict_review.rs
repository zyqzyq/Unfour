//! Optimistic guard for user decisions. Never include payloads or secrets.
use sqlx::SqliteConnection;

use super::SyncRepository;
use crate::{SyncBinding, SyncConflict, SyncConflictReview, SyncEntityType, SyncError};

impl SyncRepository {
    pub(crate) async fn has_workspace_delete_conflict(
        &self,
        binding: &SyncBinding,
    ) -> Result<bool, SyncError> {
        let mut connection = self.pool.acquire().await?;
        Self::workspace_delete_conflict_on(&mut connection, binding).await
    }

    async fn workspace_delete_conflict_on(
        connection: &mut SqliteConnection,
        binding: &SyncBinding,
    ) -> Result<bool, SyncError> {
        sqlx::query_scalar(
            r#"SELECT EXISTS(SELECT 1 FROM cloud_sync_entity_state
               WHERE account_id = ?1 AND cloud_workspace_id = ?2
                 AND entity_type = 'workspace' AND sync_status = 'conflict'
                 AND conflict_remote_operation = 'delete' AND conflict_deleted_at IS NOT NULL)"#,
        )
        .bind(&binding.account_id)
        .bind(&binding.cloud_workspace_id)
        .fetch_one(connection)
        .await
        .map_err(Into::into)
    }

    pub(crate) async fn conflict_review(
        &self,
        workspace_id: &str,
        conflict: &SyncConflict,
    ) -> Result<SyncConflictReview, SyncError> {
        let mut connection = self.pool.acquire().await?;
        Self::conflict_review_on(&mut connection, workspace_id, conflict).await
    }

    async fn conflict_review_on(
        connection: &mut SqliteConnection,
        workspace_id: &str,
        conflict: &SyncConflict,
    ) -> Result<SyncConflictReview, SyncError> {
        let operation = conflict
            .conflict_remote_operation
            .as_ref()
            .ok_or(SyncError::InvalidData)?;
        // A parent decision may discard any dependent local edits. Capture
        // all domain clocks before reading the first local snapshot.
        let (cursor, revision): (i64, i64) = sqlx::query_as(
            r#"SELECT binding.last_pulled_cursor,
                      (SELECT COALESCE(SUM(version), 0) FROM local_data_versions WHERE workspace_id = ?1)
               FROM cloud_sync_workspace_bindings AS binding
               JOIN cloud_sync_entity_state AS state
                 ON state.account_id = binding.account_id
                AND state.cloud_workspace_id = binding.cloud_workspace_id
               WHERE binding.local_workspace_id = ?1 AND binding.account_id = ?2
                 AND binding.cloud_workspace_id = ?3 AND state.sync_status = 'conflict'
                 AND state.entity_type = ?4 AND state.entity_id = ?5
                 AND state.server_version = ?6 AND state.conflict_remote_operation = ?7
                 AND state.conflict_operation_id IS ?8 AND state.conflict_deleted_at IS ?9"#,
        )
        .bind(workspace_id)
        .bind(&conflict.account_id)
        .bind(&conflict.cloud_workspace_id)
        .bind(&conflict.entity_type)
        .bind(&conflict.entity_id)
        .bind(conflict.server_version)
        .bind(operation)
        .bind(&conflict.conflict_operation_id)
        .bind(&conflict.conflict_deleted_at)
        .fetch_optional(&mut *connection)
        .await?
        .ok_or(SyncError::ConflictChanged)?;
        Ok(SyncConflictReview {
            cloud_workspace_id: conflict.cloud_workspace_id.clone(),
            entity_type: SyncEntityType::parse(&conflict.entity_type)?,
            entity_id: conflict.entity_id.clone(),
            server_version: conflict.server_version.to_string(),
            operation: operation.clone(),
            pulled_cursor: cursor.to_string(),
            local_revision: revision.to_string(),
        })
    }

    pub(crate) async fn assert_review_on(
        connection: &mut SqliteConnection,
        binding: &SyncBinding,
        conflict: &SyncConflict,
        reviewed: &SyncConflictReview,
    ) -> Result<(), SyncError> {
        Self::assert_binding_generation_on(connection, binding).await?;
        let current =
            Self::conflict_review_on(connection, &binding.local_workspace_id, conflict).await?;
        if &current != reviewed {
            return Err(SyncError::ConflictChanged);
        }
        // A pending root deletion is one choice for the entire workspace.
        if current.entity_type != SyncEntityType::Workspace
            && Self::workspace_delete_conflict_on(connection, binding).await?
        {
            return Err(SyncError::ConflictChanged);
        }
        Ok(())
    }
}
