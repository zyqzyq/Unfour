//! Apply external data through the owning Core engines on a shared connection.
//! Callers commit before invoking cleanup of credentials and runtime resources.

use sqlx::SqliteConnection;
use std::collections::HashSet;
use unfour_core::domain::{
    validate_external_connection_delete, CommandContext, DomainEntityKey, DomainEntityType,
    ExternalApiCollectionApply, ExternalApiFolderApply, ExternalApiRequestApply, ExternalApplyPage,
    ExternalConnectionApply, ExternalSshTaskApply, ExternalSshTaskStepApply,
    ExternalWorkspaceApply, ExternalWorkspaceEnvironmentApply,
    ExternalWorkspaceEnvironmentVariableApply, ExternalWorkspaceVariableApply, MutationOrigin,
    DATABASE_CONNECTION_TYPE, SSH_CONNECTION_TYPE,
};
use unfour_database_engine::{DatabaseConnectionCleanup, WorkspaceDeletionGuard};
use unfour_ssh_engine::SshConnectionCleanup;

use super::SyncService;
use crate::SyncError;

#[derive(Default)]
pub(super) struct ExternalApplyCleanup {
    redis_connections_changed: bool,
    deleted_workspaces: Vec<String>,
    // The caller commits the shared transaction before consuming cleanup.
    deletion_guards: Vec<WorkspaceDeletionGuard>,
    ssh_connections: Vec<SshConnectionCleanup>,
    database_connections: Vec<DatabaseConnectionCleanup>,
    materialized: HashSet<(DomainEntityType, String)>,
    workspaces: HashSet<String>,
}

impl ExternalApplyCleanup {
    pub(super) fn materialized(&self, entity_type: DomainEntityType, entity_id: &str) -> bool {
        self.materialized
            .contains(&(entity_type, entity_id.to_string()))
    }

    fn record_keys(&mut self, keys: impl IntoIterator<Item = DomainEntityKey>) {
        for key in keys {
            self.workspaces.insert(key.workspace_id);
            self.materialized.insert((key.entity_type, key.entity_id));
        }
    }

    fn record_connection(&mut self, change: &ExternalConnectionApply) {
        let key = match change {
            ExternalConnectionApply::Upsert(record) => DomainEntityKey::new(
                DomainEntityType::Connection,
                &record.workspace_id,
                &record.id,
            ),
            ExternalConnectionApply::Delete(delete) => delete.entity.clone(),
        };
        self.record_keys([key]);
    }
}

impl SyncService {
    pub(super) async fn apply_external_page_on(
        &self,
        connection: &mut SqliteConnection,
        action: &'static str,
        page: ExternalApplyPage,
    ) -> Result<ExternalApplyCleanup, SyncError> {
        if external_page_is_empty(&page) {
            return Ok(ExternalApplyCleanup::default());
        }
        let context = CommandContext::new(action, MutationOrigin::External);
        let workspace_deletes: Vec<(String, String)> = page
            .workspaces
            .iter()
            .filter_map(|change| match change {
                ExternalWorkspaceApply::Delete(delete) => Some((
                    delete.entity.workspace_id.clone(),
                    delete.deleted_at.clone(),
                )),
                _ => None,
            })
            .collect();
        let mut cleanup = ExternalApplyCleanup::default();
        for (workspace_id, deleted_at) in &workspace_deletes {
            cleanup.deletion_guards.push(
                self.database
                    .guard_workspace_deletion(workspace_id)
                    .map_err(|_| SyncError::Core)?,
            );
            cleanup.deleted_workspaces.push(workspace_id.clone());
            let (_, materialized) = self
                .api_client
                .delete_workspace_api_entities_on(
                    connection,
                    &context,
                    workspace_id,
                    Some(deleted_at),
                )
                .await
                .map_err(|_| SyncError::Core)?;
            cleanup.record_keys(materialized);
            let (_, materialized) = self
                .ssh
                .delete_workspace_ssh_task_entities_on(
                    connection,
                    &context,
                    workspace_id,
                    Some(deleted_at),
                )
                .await
                .map_err(|_| SyncError::Core)?;
            cleanup.record_keys(materialized);
            let (_, cleanups, materialized) = self
                .ssh
                .delete_workspace_connections_on(connection, &context, workspace_id, deleted_at)
                .await
                .map_err(|_| SyncError::Core)?;
            cleanup.record_keys(materialized);
            cleanup.ssh_connections.extend(cleanups);
            let (_, cleanups, materialized) = self
                .database
                .delete_workspace_connections_on(connection, &context, workspace_id, deleted_at)
                .await
                .map_err(|_| SyncError::Core)?;
            cleanup.record_keys(materialized);
            cleanup.database_connections.extend(cleanups);
            let (changes, keys) = unfour_redis_engine::exchange::cascade_on(
                connection,
                &context,
                workspace_id,
                deleted_at,
            )
            .await
            .map_err(|_| SyncError::Core)?;
            cleanup.redis_connections_changed |= !changes.is_empty();
            cleanup.record_keys(keys);
        }
        let workspace_outcome = self
            .workspace
            .apply_external_page_on(connection, &context, page.clone())
            .await
            .map_err(|_| SyncError::Core)?;
        cleanup.record_keys(workspace_outcome.value.materialized_entities);
        for change in page.flow_definitions.clone() {
            let key = match &change {
                unfour_core::domain::ExternalFlowDefinitionApply::Upsert(value) => {
                    DomainEntityKey::new(
                        DomainEntityType::FlowDefinition,
                        &value.workspace_id,
                        &value.id,
                    )
                }
                unfour_core::domain::ExternalFlowDefinitionApply::Delete(value) => {
                    value.entity.clone()
                }
            };
            let outcome = unfour_flow_engine::FlowService::apply_external_definition_on(
                connection, &context, change,
            )
            .await
            .map_err(|_| SyncError::Core)?;
            if outcome.value.is_materialized() {
                cleanup.record_keys([key]);
            }
        }

        for change in page.connections.clone() {
            let connection_type = match &change {
                ExternalConnectionApply::Upsert(record) => record.connection_type.as_str(),
                ExternalConnectionApply::Delete(delete) => {
                    validate_external_connection_delete(delete).map_err(|_| SyncError::Core)?;
                    let row: Option<(String, String)> = sqlx::query_as(
                        "SELECT workspace_id, connection_type FROM connections WHERE id = ?1",
                    )
                    .bind(&delete.entity.entity_id)
                    .fetch_optional(&mut *connection)
                    .await?;
                    let Some((workspace_id, connection_type)) = row else {
                        cleanup.record_connection(&change);
                        continue;
                    };
                    if workspace_id != delete.entity.workspace_id {
                        return Err(SyncError::InvalidData);
                    }
                    if connection_type == SSH_CONNECTION_TYPE {
                        SSH_CONNECTION_TYPE
                    } else if connection_type == "redis" {
                        "redis"
                    } else if connection_type == DATABASE_CONNECTION_TYPE {
                        DATABASE_CONNECTION_TYPE
                    } else {
                        return Err(SyncError::InvalidData);
                    }
                }
            };
            match connection_type {
                "redis" => {
                    let outcome = unfour_redis_engine::exchange::apply_on(
                        connection,
                        &context,
                        change.clone(),
                    )
                    .await
                    .map_err(|_| SyncError::Core)?;
                    cleanup.record_connection(&change);
                    cleanup.redis_connections_changed |= !outcome.mutations.is_empty();
                    cleanup.record_keys(outcome.mutations.into_iter().map(|m| m.entity));
                }
                SSH_CONNECTION_TYPE => {
                    let outcome = self
                        .ssh
                        .apply_external_connection_on(connection, &context, change.clone())
                        .await
                        .map_err(|_| SyncError::Core)?;
                    cleanup.record_connection(&change);
                    cleanup.record_keys(
                        outcome
                            .mutations
                            .into_iter()
                            .map(|mutation| mutation.entity),
                    );
                    if let Some(value) = outcome.value {
                        cleanup.ssh_connections.push(value);
                    }
                }
                DATABASE_CONNECTION_TYPE => {
                    let outcome = self
                        .database
                        .apply_external_connection_on(connection, &context, change.clone())
                        .await
                        .map_err(|_| SyncError::Core)?;
                    cleanup.record_connection(&change);
                    cleanup.record_keys(
                        outcome
                            .mutations
                            .into_iter()
                            .map(|mutation| mutation.entity),
                    );
                    if let Some(value) = outcome.value {
                        cleanup.database_connections.push(value);
                    }
                }
                _ => return Err(SyncError::InvalidData),
            }
        }
        let api_outcome = self
            .api_client
            .apply_external_page_on(connection, &context, page.clone())
            .await
            .map_err(|_| SyncError::Core)?;
        cleanup.record_keys(api_outcome.value.materialized_entities);
        let ssh_outcome = self
            .ssh
            .apply_external_task_page_on(connection, &context, page)
            .await
            .map_err(|_| SyncError::Core)?;
        cleanup.record_keys(ssh_outcome.value.materialized_entities);
        Ok(cleanup)
    }

    pub(super) async fn finish_external_cleanup(&self, cleanup: ExternalApplyCleanup) {
        // Every caller reaches this only after committing the shared transaction.
        // Clone before invoking the adapter so no callback runs under the lock.
        let callback = self
            .workspace_change_callback
            .lock()
            .expect("workspace change callback lock poisoned")
            .clone();
        if let Some(callback) = callback {
            for workspace_id in &cleanup.workspaces {
                callback(workspace_id);
            }
        }
        if let Some(bus) = self.core.get() {
            bus.finish_external_connection_cleanup(
                &cleanup.deleted_workspaces,
                cleanup.ssh_connections,
                cleanup.database_connections,
            )
            .await;
        } else {
            self.ssh
                .cleanup_connection_changes(cleanup.ssh_connections)
                .await;
            self.database
                .cleanup_connection_changes(cleanup.database_connections)
                .await;
        }
        if cleanup.redis_connections_changed {
            if let Ok(core) = self.core().await {
                // A later commit or startup retries journal entries if the OS keychain is unavailable.
                let _ = core.cleanup_bundle_garbage().await;
            }
        }
    }
}

pub(super) fn merge_external_pages(pages: Vec<ExternalApplyPage>) -> ExternalApplyPage {
    let mut merged = ExternalApplyPage::default();
    for mut page in pages {
        merged.flow_definitions.append(&mut page.flow_definitions);
        merged.workspaces.append(&mut page.workspaces);
        merged.connections.append(&mut page.connections);
        merged
            .workspace_variables
            .append(&mut page.workspace_variables);
        merged
            .workspace_environments
            .append(&mut page.workspace_environments);
        merged
            .workspace_environment_variables
            .append(&mut page.workspace_environment_variables);
        merged.api_collections.append(&mut page.api_collections);
        merged.api_folders.append(&mut page.api_folders);
        merged.api_requests.append(&mut page.api_requests);
        merged.ssh_tasks.append(&mut page.ssh_tasks);
        merged.ssh_task_steps.append(&mut page.ssh_task_steps);
    }
    // Domain adapters group upserts and deletes for parent-first/child-first
    // application. Collapse repeated changes for the same entity before that
    // grouping so a later restore cannot be reordered behind its earlier
    // tombstone.
    retain_last_by_key(&mut merged.workspaces, |change| match change {
        ExternalWorkspaceApply::Upsert(record) => &record.id,
        ExternalWorkspaceApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.connections, |change| match change {
        ExternalConnectionApply::Upsert(record) => &record.id,
        ExternalConnectionApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.workspace_variables, |change| match change {
        ExternalWorkspaceVariableApply::Upsert(record) => &record.id,
        ExternalWorkspaceVariableApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.workspace_environments, |change| match change {
        ExternalWorkspaceEnvironmentApply::Upsert(record) => &record.id,
        ExternalWorkspaceEnvironmentApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(
        &mut merged.workspace_environment_variables,
        |change| match change {
            ExternalWorkspaceEnvironmentVariableApply::Upsert(record) => &record.id,
            ExternalWorkspaceEnvironmentVariableApply::Delete(delete) => &delete.entity.entity_id,
        },
    );
    retain_last_by_key(&mut merged.api_collections, |change| match change {
        ExternalApiCollectionApply::Upsert(record) => &record.id,
        ExternalApiCollectionApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.api_folders, |change| match change {
        ExternalApiFolderApply::Upsert(record) => &record.id,
        ExternalApiFolderApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.api_requests, |change| match change {
        ExternalApiRequestApply::Upsert(record) => &record.id,
        ExternalApiRequestApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.ssh_tasks, |change| match change {
        ExternalSshTaskApply::Upsert(record) => &record.id,
        ExternalSshTaskApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.ssh_task_steps, |change| match change {
        ExternalSshTaskStepApply::Upsert(record) => &record.id,
        ExternalSshTaskStepApply::Delete(delete) => &delete.entity.entity_id,
    });
    retain_last_by_key(&mut merged.flow_definitions, |change| match change {
        unfour_core::domain::ExternalFlowDefinitionApply::Upsert(record) => &record.id,
        unfour_core::domain::ExternalFlowDefinitionApply::Delete(delete) => {
            &delete.entity.entity_id
        }
    });
    merged
}

fn retain_last_by_key<T>(items: &mut Vec<T>, key: impl Fn(&T) -> &str) {
    let mut seen = HashSet::new();
    let mut retained = Vec::with_capacity(items.len());
    while let Some(item) = items.pop() {
        if seen.insert(key(&item).to_string()) {
            retained.push(item);
        }
    }
    retained.reverse();
    *items = retained;
}

fn external_page_is_empty(page: &ExternalApplyPage) -> bool {
    page.flow_definitions.is_empty()
        && page.workspaces.is_empty()
        && page.connections.is_empty()
        && page.workspace_variables.is_empty()
        && page.workspace_environments.is_empty()
        && page.workspace_environment_variables.is_empty()
        && page.api_collections.is_empty()
        && page.api_folders.is_empty()
        && page.api_requests.is_empty()
        && page.ssh_tasks.is_empty()
        && page.ssh_task_steps.is_empty()
}
