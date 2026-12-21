use super::*;
use crate::transaction::CommandActivity;
use sqlx::SqliteConnection;
use unfour_core::domain::{
    connection_entity_key, validate_connection_domain_key, validate_external_connection_delete,
    CommandContext, DomainCommandResult, DomainEntityKey, DomainEntityType, DomainMutation,
    DomainSnapshot, ExternalApplyPage, ExternalApplyReport, ExternalConnectionApply,
    ExternalWorkspaceApply, ExternalWorkspaceEnvironmentApply,
    ExternalWorkspaceEnvironmentVariableApply, ExternalWorkspaceVariableApply,
    DATABASE_CONNECTION_TYPE, SSH_CONNECTION_TYPE,
};
use unfour_core::AppError;
use unfour_database_engine::{DatabaseConnectionCleanup, DatabaseService};
use unfour_http_engine::ApiClientService;
use unfour_ssh_engine::{SshConnectionCleanup, SshService};

pub(crate) struct FeatureCascadeOutcome {
    pub mutations: Vec<DomainMutation>,
    pub materialized: Vec<DomainEntityKey>,
    pub ssh_connection_cleanups: Vec<SshConnectionCleanup>,
    pub database_connection_cleanups: Vec<DatabaseConnectionCleanup>,
}

struct ExternalPageOutcome {
    report: ExternalApplyReport,
    ssh_connection_cleanups: Vec<SshConnectionCleanup>,
    database_connection_cleanups: Vec<DatabaseConnectionCleanup>,
}

/// Soft-delete leftover live feature entities owned by a workspace, children
/// first. Workspace-engine still tombstones environment variables, environments,
/// and workspace variables; this helper covers API, SSH Task, and Connection
/// aggregates so each feature crate does not orchestrate workspace delete on
/// its own.
pub(crate) async fn cascade_workspace_feature_entities_on(
    api_client: &ApiClientService,
    ssh: &SshService,
    database: &DatabaseService,
    connection: &mut SqliteConnection,
    context: &CommandContext,
    workspace_id: &str,
    deleted_at: Option<&str>,
) -> AppResult<FeatureCascadeOutcome> {
    let (mut mutations, mut materialized) = api_client
        .delete_workspace_api_entities_on(connection, context, workspace_id, deleted_at)
        .await?;
    let (ssh_mutations, ssh_materialized) = ssh
        .delete_workspace_ssh_task_entities_on(connection, context, workspace_id, deleted_at)
        .await?;
    mutations.extend(ssh_mutations);
    materialized.extend(ssh_materialized);
    let resolved_deleted_at = deleted_at
        .map(str::to_string)
        .unwrap_or_else(unfour_workspace_engine::WorkspaceService::rfc3339_now);
    let (connection_mutations, ssh_connection_cleanups, ssh_connection_materialized) = ssh
        .delete_workspace_connections_on(connection, context, workspace_id, &resolved_deleted_at)
        .await?;
    mutations.extend(connection_mutations);
    materialized.extend(ssh_connection_materialized);
    let (connection_mutations, database_connection_cleanups, database_connection_materialized) =
        database
            .delete_workspace_connections_on(
                connection,
                context,
                workspace_id,
                &resolved_deleted_at,
            )
            .await?;
    mutations.extend(connection_mutations);
    materialized.extend(database_connection_materialized);
    let (redis_mutations, redis_keys) = unfour_redis_engine::exchange::cascade_on(
        connection,
        context,
        workspace_id,
        &resolved_deleted_at,
    )
    .await?;
    mutations.extend(redis_mutations);
    materialized.extend(redis_keys);
    Ok(FeatureCascadeOutcome {
        mutations,
        materialized,
        ssh_connection_cleanups,
        database_connection_cleanups,
    })
}

impl CommandBus {
    /// Finish an externally committed page against the same live sessions
    /// and credential stores as interactive workspace and connection edits.
    pub async fn finish_external_connection_cleanup(
        &self,
        deleted_workspaces: &[String],
        ssh_connections: Vec<SshConnectionCleanup>,
        database_connections: Vec<DatabaseConnectionCleanup>,
    ) {
        for workspace_id in deleted_workspaces {
            let _ = self.close_temporary_ssh_workspace(workspace_id);
        }
        self.ssh.cleanup_connection_changes(ssh_connections).await;
        self.database
            .cleanup_connection_changes(database_connections)
            .await;
    }

    pub async fn read_domain_snapshot(&self, key: &DomainEntityKey) -> AppResult<DomainSnapshot> {
        match key.entity_type {
            DomainEntityType::FlowDefinition => {
                let mut connection = self.db.pool().acquire().await?;
                unfour_flow_engine::FlowService::read_definition_snapshot_on(&mut connection, key)
                    .await
            }
            DomainEntityType::Connection => match self.connection_type_for_key(key).await?.as_str()
            {
                SSH_CONNECTION_TYPE => self.ssh.read_connection_domain_snapshot(key).await,
                "redis" => {
                    let mut db = self.db.pool().acquire().await?;
                    unfour_redis_engine::exchange::snapshot_on(&mut db, key).await
                }
                DATABASE_CONNECTION_TYPE => {
                    self.database.read_connection_domain_snapshot(key).await
                }
                connection_type => Err(AppError::Config(format!(
                    "unsupported stored connection type: {connection_type}"
                ))),
            },
            DomainEntityType::ApiCollection
            | DomainEntityType::ApiFolder
            | DomainEntityType::ApiRequest => self.api_client.read_domain_snapshot(key).await,
            DomainEntityType::SshTask | DomainEntityType::SshTaskStep => {
                self.ssh.read_task_domain_snapshot(key).await
            }
            _ => self.workspace.read_snapshot(key).await,
        }
    }

    pub async fn list_connection_domain_entities(
        &self,
        workspace_id: String,
    ) -> AppResult<Vec<DomainEntityKey>> {
        let workspace_exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM workspaces WHERE id = ?1 AND deleted_at IS NULL)",
        )
        .bind(&workspace_id)
        .fetch_one(self.db.pool())
        .await?;
        if !workspace_exists {
            return Err(AppError::NotFound("workspace".to_string()));
        }
        let ids: Vec<String> = sqlx::query_scalar(
            r#"
            SELECT id FROM connections
            WHERE workspace_id = ?1 AND deleted_at IS NULL
            ORDER BY id
            "#,
        )
        .bind(&workspace_id)
        .fetch_all(self.db.pool())
        .await?;
        Ok(ids
            .into_iter()
            .map(|id| connection_entity_key(&workspace_id, id))
            .collect())
    }

    pub async fn list_ssh_task_domain_entities(
        &self,
        workspace_id: String,
    ) -> AppResult<Vec<DomainEntityKey>> {
        self.ssh.list_task_domain_entities(workspace_id).await
    }

    pub async fn apply_external_page(
        &self,
        page: ExternalApplyPage,
    ) -> AppResult<ExternalApplyReport> {
        let mut deletion_guards = std::collections::HashMap::new();
        for change in &page.workspaces {
            if let ExternalWorkspaceApply::Delete(delete) = change {
                let id = &delete.entity.workspace_id;
                if !deletion_guards.contains_key(id) {
                    deletion_guards.insert(id.clone(), self.database.guard_workspace_deletion(id)?);
                }
            }
        }
        let counts = serde_json::json!({
            "flowDefinitionCount": page.flow_definitions.len(),
            "workspaceCount": page.workspaces.len(),
            "connectionCount": page.connections.len(),
            "workspaceVariableCount": page.workspace_variables.len(),
            "workspaceEnvironmentCount": page.workspace_environments.len(),
            "workspaceEnvironmentVariableCount": page.workspace_environment_variables.len(),
            "apiCollectionCount": page.api_collections.len(),
            "apiFolderCount": page.api_folders.len(),
            "apiRequestCount": page.api_requests.len(),
            "sshTaskCount": page.ssh_tasks.len(),
            "sshTaskStepCount": page.ssh_task_steps.len(),
        });
        let context = CommandContext::external("workspace.external.apply_page");
        let executor_context = context.clone();
        let workspace = self.workspace.clone();
        let api_client = self.api_client.clone();
        let ssh = self.ssh.clone();
        let database = self.database.clone();
        let cleanup_ssh = ssh.clone();
        let cleanup_database = database.clone();
        let outcome = self
            .execute_domain_command(
                context,
                Some(CommandActivity {
                    workspace_id: None,
                    action: "workspace.external.apply_page",
                    target: None,
                    details: counts,
                }),
                move |connection| {
                    Box::pin(async move {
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
                        let api_page = page.clone();
                        let ssh_page = page.clone();
                        let connection_changes = page.connections.clone();
                        let flow_changes = page.flow_definitions.clone();
                        let mut mutations = Vec::new();
                        let mut cascade_materialized = Vec::new();
                        let mut ssh_connection_cleanups = Vec::new();
                        let mut database_connection_cleanups = Vec::new();
                        for (workspace_id, deleted_at) in &workspace_deletes {
                            let cascade = cascade_workspace_feature_entities_on(
                                &api_client,
                                &ssh,
                                &database,
                                connection,
                                &executor_context,
                                workspace_id,
                                Some(deleted_at),
                            )
                            .await?;
                            mutations.extend(cascade.mutations);
                            cascade_materialized.extend(cascade.materialized);
                            ssh_connection_cleanups.extend(cascade.ssh_connection_cleanups);
                            database_connection_cleanups
                                .extend(cascade.database_connection_cleanups);
                        }
                        let workspace_outcome = workspace
                            .apply_external_page_on(connection, &executor_context, page)
                            .await?;
                        mutations.extend(workspace_outcome.mutations);
                        for change in flow_changes {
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
                            let outcome =
                                unfour_flow_engine::FlowService::apply_external_definition_on(
                                    connection,
                                    &executor_context,
                                    change,
                                )
                                .await?;
                            if outcome.value.is_materialized() {
                                cascade_materialized.push(key);
                            }
                            mutations.extend(outcome.mutations);
                        }
                        let connection_outcome = apply_external_connection_changes_on(
                            &ssh,
                            &database,
                            connection,
                            &executor_context,
                            connection_changes,
                        )
                        .await?;
                        mutations.extend(connection_outcome.mutations);
                        ssh_connection_cleanups.extend(connection_outcome.ssh_connection_cleanups);
                        database_connection_cleanups
                            .extend(connection_outcome.database_connection_cleanups);
                        let api_outcome = api_client
                            .apply_external_page_on(connection, &executor_context, api_page)
                            .await?;
                        let ssh_outcome = ssh
                            .apply_external_task_page_on(connection, &executor_context, ssh_page)
                            .await?;
                        mutations.extend(api_outcome.mutations);
                        mutations.extend(ssh_outcome.mutations);
                        let mut secret_material_outcomes =
                            workspace_outcome.value.secret_material_outcomes;
                        secret_material_outcomes.extend(api_outcome.value.secret_material_outcomes);
                        secret_material_outcomes.extend(ssh_outcome.value.secret_material_outcomes);
                        let mut materialized_entities =
                            workspace_outcome.value.materialized_entities;
                        materialized_entities.extend(cascade_materialized);
                        materialized_entities.extend(api_outcome.value.materialized_entities);
                        materialized_entities.extend(ssh_outcome.value.materialized_entities);
                        materialized_entities.extend(
                            mutations
                                .iter()
                                .filter(|mutation| {
                                    mutation.entity.entity_type
                                        == unfour_core::domain::DomainEntityType::Connection
                                })
                                .map(|mutation| mutation.entity.clone()),
                        );
                        let report = ExternalApplyReport {
                            applied_count: mutations.len(),
                            mutations: mutations.clone(),
                            secret_material_outcomes,
                            materialized_entities,
                        };
                        Ok(DomainCommandResult::new(
                            ExternalPageOutcome {
                                report,
                                ssh_connection_cleanups,
                                database_connection_cleanups,
                            },
                            mutations,
                        ))
                    })
                },
            )
            .await?;
        cleanup_ssh
            .cleanup_connection_changes(outcome.ssh_connection_cleanups)
            .await;
        cleanup_database
            .cleanup_connection_changes(outcome.database_connection_cleanups)
            .await;
        Ok(outcome.report)
    }

    pub async fn apply_external_workspaces(
        &self,
        changes: Vec<ExternalWorkspaceApply>,
    ) -> AppResult<ExternalApplyReport> {
        self.apply_external_page(ExternalApplyPage {
            workspaces: changes,
            ..ExternalApplyPage::default()
        })
        .await
    }

    pub async fn apply_external_connections(
        &self,
        changes: Vec<ExternalConnectionApply>,
    ) -> AppResult<ExternalApplyReport> {
        self.apply_external_page(ExternalApplyPage {
            connections: changes,
            ..ExternalApplyPage::default()
        })
        .await
    }

    pub async fn apply_external_workspace_variables(
        &self,
        changes: Vec<ExternalWorkspaceVariableApply>,
    ) -> AppResult<ExternalApplyReport> {
        self.apply_external_page(ExternalApplyPage {
            workspace_variables: changes,
            ..ExternalApplyPage::default()
        })
        .await
    }

    pub async fn apply_external_workspace_environments(
        &self,
        changes: Vec<ExternalWorkspaceEnvironmentApply>,
    ) -> AppResult<ExternalApplyReport> {
        self.apply_external_page(ExternalApplyPage {
            workspace_environments: changes,
            ..ExternalApplyPage::default()
        })
        .await
    }

    pub async fn apply_external_workspace_environment_variables(
        &self,
        changes: Vec<ExternalWorkspaceEnvironmentVariableApply>,
    ) -> AppResult<ExternalApplyReport> {
        self.apply_external_page(ExternalApplyPage {
            workspace_environment_variables: changes,
            ..ExternalApplyPage::default()
        })
        .await
    }

    async fn connection_type_for_key(&self, key: &DomainEntityKey) -> AppResult<String> {
        validate_connection_domain_key(key)?;
        let row: Option<(String, String)> =
            sqlx::query_as("SELECT workspace_id, connection_type FROM connections WHERE id = ?1")
                .bind(&key.entity_id)
                .fetch_optional(self.db.pool())
                .await?;
        let (workspace_id, connection_type) =
            row.ok_or_else(|| AppError::NotFound("connection".to_string()))?;
        if workspace_id != key.workspace_id {
            return Err(AppError::Validation(
                "connection domain key workspace ownership mismatch".to_string(),
            ));
        }
        Ok(connection_type)
    }
}

async fn apply_external_connection_changes_on(
    ssh: &SshService,
    database: &DatabaseService,
    connection: &mut SqliteConnection,
    context: &CommandContext,
    changes: Vec<ExternalConnectionApply>,
) -> AppResult<FeatureCascadeOutcome> {
    let mut mutations = Vec::new();
    let mut ssh_connection_cleanups = Vec::new();
    let mut database_connection_cleanups = Vec::new();
    for change in changes {
        let connection_type = match &change {
            ExternalConnectionApply::Upsert(record) => Some(record.connection_type.as_str()),
            ExternalConnectionApply::Delete(delete) => {
                validate_external_connection_delete(delete)?;
                let row: Option<(String, String)> = sqlx::query_as(
                    "SELECT workspace_id, connection_type FROM connections WHERE id = ?1",
                )
                .bind(&delete.entity.entity_id)
                .fetch_optional(&mut *connection)
                .await?;
                match row {
                    Some((workspace_id, connection_type)) => {
                        if workspace_id != delete.entity.workspace_id {
                            return Err(AppError::Validation(
                                "external connection workspace ownership mismatch".to_string(),
                            ));
                        }
                        Some(if connection_type == SSH_CONNECTION_TYPE {
                            SSH_CONNECTION_TYPE
                        } else if connection_type == "redis" {
                            "redis"
                        } else if connection_type == DATABASE_CONNECTION_TYPE {
                            DATABASE_CONNECTION_TYPE
                        } else {
                            return Err(AppError::Config(format!(
                                "unsupported stored connection type: {connection_type}"
                            )));
                        })
                    }
                    None => None,
                }
            }
        };
        let Some(connection_type) = connection_type else {
            continue;
        };
        match connection_type {
            "redis" => {
                mutations.extend(
                    unfour_redis_engine::exchange::apply_on(connection, context, change)
                        .await?
                        .mutations,
                );
            }
            SSH_CONNECTION_TYPE => {
                let outcome = ssh
                    .apply_external_connection_on(connection, context, change)
                    .await?;
                mutations.extend(outcome.mutations);
                if let Some(cleanup) = outcome.value {
                    ssh_connection_cleanups.push(cleanup);
                }
            }
            DATABASE_CONNECTION_TYPE => {
                let outcome = database
                    .apply_external_connection_on(connection, context, change)
                    .await?;
                mutations.extend(outcome.mutations);
                if let Some(cleanup) = outcome.value {
                    database_connection_cleanups.push(cleanup);
                }
            }
            unsupported => {
                return Err(AppError::Validation(format!(
                    "unsupported external connection type: {unsupported}"
                )));
            }
        }
    }
    Ok(FeatureCascadeOutcome {
        mutations,
        materialized: Vec::new(),
        ssh_connection_cleanups,
        database_connection_cleanups,
    })
}
