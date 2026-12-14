//! Conflict views and explicit keep-local/use-remote orchestration.
//! Scope selection and durable resolution remain owned by the repository.

use unfour_core::domain::{DomainEntityKey, ExternalApiFolderApply, ExternalApiRequestApply};

use super::{external_apply::merge_external_pages, SyncService};
use crate::conflict_scope;
use crate::entity_registry::local_delete_is_already_equivalent_on;
use crate::remote_compatibility::{remote_change_disposition, RemoteEntityDisposition};
use crate::{
    canonical_payload, parse_remote_change, RemoteChange, SyncConflictReview, SyncConflictView,
    SyncEntityType, SyncError, SyncOperation, SyncRepository,
};

impl SyncService {
    pub async fn conflicts(&self, workspace_id: &str) -> Result<Vec<SyncConflictView>, SyncError> {
        let account = self.account().await?;
        let conflicts = self
            .repository
            .conflicts(&account.account_id, workspace_id)
            .await?;
        let mut views = Vec::with_capacity(conflicts.len());
        for conflict in conflicts {
            let review = self
                .repository
                .conflict_review(workspace_id, &conflict)
                .await?;
            let entity_type = SyncEntityType::parse(&conflict.entity_type)?;
            let mut key =
                DomainEntityKey::new(entity_type.into(), workspace_id, &conflict.entity_id);
            key.parent_entity_id
                .clone_from(&conflict.conflict_parent_entity_id);
            let local_payload = match self.core().await?.read_domain_snapshot(&key).await {
                Ok(snapshot) => canonical_payload(snapshot)?,
                Err(_) => None,
            };
            let remote_payload = conflict
                .conflict_remote_payload_json
                .as_deref()
                .map(serde_json::from_str)
                .transpose()
                .map_err(|_| SyncError::InvalidData)?;
            let local_secret_present = self
                .repository
                .local_secret_present(workspace_id, entity_type, &conflict.entity_id)
                .await?;
            views.push(SyncConflictView {
                review,
                parent_entity_id: conflict.conflict_parent_entity_id,
                cloud_workspace_id: conflict.cloud_workspace_id,
                entity_type: conflict.entity_type,
                entity_id: conflict.entity_id,
                server_version: conflict.server_version,
                operation: conflict
                    .conflict_remote_operation
                    .ok_or(SyncError::InvalidData)?,
                local_payload,
                remote_payload,
                local_secret_present,
            });
        }
        Ok(views)
    }

    async fn load_conflict(
        &self,
        workspace_id: &str,
        entity_type: SyncEntityType,
        entity_id: &str,
    ) -> Result<
        (
            crate::SyncAccountContext,
            crate::SyncBinding,
            crate::SyncConflict,
        ),
        SyncError,
    > {
        let account = self.account().await?;
        let binding = self
            .repository
            .binding(&account.account_id, workspace_id)
            .await?
            .ok_or(SyncError::NotFound)?;
        let conflict = self
            .repository
            .conflict(
                &account.account_id,
                &binding.cloud_workspace_id,
                entity_type,
                entity_id,
            )
            .await
            .map_err(|error| match error {
                SyncError::NotFound => SyncError::ConflictChanged,
                other => other,
            })?;
        Ok((account, binding, conflict))
    }

    // Programmatic callers can request the current version. Desktop adapters
    // always pass the review returned with the original displayed conflict.
    async fn current_review(
        &self,
        workspace_id: &str,
        entity_type: SyncEntityType,
        entity_id: &str,
    ) -> Result<SyncConflictReview, SyncError> {
        let (_, _, conflict) = self
            .load_conflict(workspace_id, entity_type, entity_id)
            .await?;
        self.repository
            .conflict_review(workspace_id, &conflict)
            .await
    }

    pub async fn keep_local(
        &self,
        workspace_id: &str,
        entity_type: SyncEntityType,
        entity_id: &str,
    ) -> Result<(), SyncError> {
        let review = self
            .current_review(workspace_id, entity_type, entity_id)
            .await?;
        self.keep_local_reviewed(workspace_id, &review).await
    }

    pub async fn keep_local_reviewed(
        &self,
        workspace_id: &str,
        review: &SyncConflictReview,
    ) -> Result<(), SyncError> {
        let entity_type = review.entity_type;
        let (account, binding, conflict) = self
            .load_conflict(workspace_id, entity_type, &review.entity_id)
            .await?;
        ensure_conflict_is_supported(&conflict)?;
        if matches!(
            entity_type,
            SyncEntityType::Connection
                | SyncEntityType::ApiCollection
                | SyncEntityType::ApiFolder
                | SyncEntityType::ApiRequest
        ) {
            let scoped = self
                .repository
                .scoped_conflicts(&binding, &conflict)
                .await?;
            let mut snapshots = Vec::with_capacity(scoped.len());
            for item in &scoped {
                ensure_conflict_is_supported(item)?;
                let scoped_type = SyncEntityType::parse(&item.entity_type)?;
                let mut key =
                    DomainEntityKey::new(scoped_type.into(), workspace_id, &item.entity_id);
                key.parent_entity_id
                    .clone_from(&item.conflict_parent_entity_id);
                snapshots.push(
                    self.core()
                        .await?
                        .read_domain_snapshot(&key)
                        .await
                        .map_err(|_| SyncError::Core)?,
                );
            }
            self.repository
                .keep_local_snapshots(
                    &binding,
                    &conflict,
                    review,
                    snapshots,
                    self.dependencies.ids.as_ref(),
                    self.dependencies.clock.as_ref(),
                )
                .await?;
        } else {
            self.repository
                .keep_local(
                    &binding,
                    &conflict,
                    review,
                    self.dependencies.ids.as_ref(),
                    self.dependencies.clock.as_ref(),
                )
                .await?;
        }
        if review.entity_type == SyncEntityType::Workspace && review.operation == "delete" {
            return Ok(());
        }
        // The choice is committed. An oversized group stays queued and
        // visible on the binding, without leaving a stale conflict in the UI.
        match self.sync_workspace_for(account, workspace_id).await {
            Err(SyncError::DeleteGroupTooLarge) => Ok(()),
            result => result,
        }
    }

    pub async fn use_remote(
        &self,
        workspace_id: &str,
        entity_type: SyncEntityType,
        entity_id: &str,
    ) -> Result<(), SyncError> {
        let review = self
            .current_review(workspace_id, entity_type, entity_id)
            .await?;
        self.use_remote_reviewed(workspace_id, &review).await
    }

    pub async fn use_remote_reviewed(
        &self,
        workspace_id: &str,
        review: &SyncConflictReview,
    ) -> Result<(), SyncError> {
        let (_, binding, conflict) = self
            .load_conflict(workspace_id, review.entity_type, &review.entity_id)
            .await?;
        let change = conflict_change(&conflict, binding.last_pulled_cursor)?;
        ensure_remote_change_is_supported(&change)?;
        let mut external = parse_remote_change(workspace_id, &change)?;
        let now = self.dependencies.clock.now().to_rfc3339();
        let mut tx = self.repository.pool().begin_with("BEGIN IMMEDIATE").await?;
        SyncRepository::assert_review_on(&mut tx, &binding, &conflict, review).await?;
        // A reviewed deletion can discard an unsent local move. Core must
        // still verify the exact object, workspace and current local parent.
        if let (Some(ExternalApiFolderApply::Delete(delete)), _)
        | (_, Some(ExternalApiRequestApply::Delete(delete))) = (
            external.api_folders.first_mut(),
            external.api_requests.first_mut(),
        ) {
            if let Some(parent) =
                conflict_scope::local_move_parent_on(&mut tx, &binding, &conflict).await?
            {
                delete.entity.parent_entity_id = Some(parent);
            }
        }
        let scoped_conflicts = conflict_scope::conflicts_on(&mut tx, &binding, &conflict).await?;
        for scoped_conflict in &scoped_conflicts {
            ensure_conflict_is_supported(scoped_conflict)?;
        }
        let mut restored = Vec::new();
        if change.operation == SyncOperation::Upsert {
            let children = SyncRepository::take_deleted_children_on(
                &mut tx,
                &binding,
                review.entity_type,
                &review.entity_id,
            )
            .await?;
            if !children.is_empty() {
                let mut pages = vec![external];
                for child in children {
                    let change = child.as_change(binding.last_pulled_cursor)?;
                    ensure_remote_change_is_supported(&change)?;
                    pages.push(parse_remote_change(workspace_id, &change)?);
                    restored.push((SyncEntityType::parse(&child.entity_type)?, child.entity_id));
                }
                external = merge_external_pages(pages);
            }
        }
        conflict_scope::abandon_intents_on(&mut tx, &binding, &conflict).await?;
        let cleanup = self
            .apply_external_page_on(&mut tx, "pro.sync.conflict.use_remote", external)
            .await?;
        if restored
            .iter()
            .any(|(kind, id)| !cleanup.materialized((*kind).into(), id))
        {
            return Err(SyncError::SafeReplaceUnavailable);
        }
        for scoped_conflict in &scoped_conflicts {
            let entity_type = crate::SyncEntityType::parse(&scoped_conflict.entity_type)?;
            if !cleanup.materialized(entity_type.into(), &scoped_conflict.entity_id) {
                let scoped_change = conflict_change(scoped_conflict, binding.last_pulled_cursor)?;
                if scoped_change.operation != SyncOperation::Delete
                    || !local_delete_is_already_equivalent_on(
                        &mut tx,
                        workspace_id,
                        entity_type,
                        &scoped_conflict.entity_id,
                    )
                    .await?
                {
                    return Err(SyncError::Core);
                }
            }
            SyncRepository::clear_conflict_on(&mut tx, &binding, scoped_conflict, false, &now)
                .await?;
        }
        tx.commit().await?;
        self.finish_external_cleanup(cleanup).await;
        Ok(())
    }
}

fn ensure_conflict_is_supported(conflict: &crate::SyncConflict) -> Result<(), SyncError> {
    ensure_remote_change_is_supported(&conflict_change(conflict, 0)?)
}

fn ensure_remote_change_is_supported(change: &RemoteChange) -> Result<(), SyncError> {
    match remote_change_disposition(change)? {
        RemoteEntityDisposition::Apply(_) => Ok(()),
        RemoteEntityDisposition::SkipUnknownEntity
        | RemoteEntityDisposition::SkipUnsupportedPayload => Err(SyncError::CompatibilityWaiting),
    }
}

fn conflict_change(conflict: &crate::SyncConflict, cursor: i64) -> Result<RemoteChange, SyncError> {
    Ok(RemoteChange {
        cursor,
        operation_id: conflict.conflict_operation_id.clone().unwrap_or_default(),
        entity_type: conflict.entity_type.clone(),
        entity_id: conflict.entity_id.clone(),
        parent_entity_id: conflict.conflict_parent_entity_id.clone(),
        operation: SyncOperation::parse(
            conflict
                .conflict_remote_operation
                .as_deref()
                .ok_or(SyncError::InvalidData)?,
        )?,
        server_version: conflict.server_version,
        payload_schema_version: conflict
            .conflict_payload_schema_version
            .ok_or(SyncError::InvalidData)?,
        payload: conflict
            .conflict_remote_payload_json
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|_| SyncError::InvalidData)?,
        deleted_at: conflict.conflict_deleted_at.clone(),
    })
}
