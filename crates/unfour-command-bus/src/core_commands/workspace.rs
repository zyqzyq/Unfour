use crate::{AppResult, CommandBus, Workspace, WorkspaceLayout, WorkspaceState};

impl CommandBus {
    pub async fn list_workspaces(&self) -> AppResult<WorkspaceState> {
        self.workspace.state().await
    }

    pub async fn workspace_layout(&self, workspace_id: String) -> AppResult<WorkspaceLayout> {
        self.workspace.layout(workspace_id).await
    }

    pub async fn workspace_layout_update(
        &self,
        workspace_id: String,
        layout: WorkspaceLayout,
    ) -> AppResult<WorkspaceLayout> {
        self.workspace.update_layout(workspace_id, layout).await
    }

    pub async fn create_workspace(&self, name: String) -> AppResult<Workspace> {
        self.create_workspace_with_options(name, None, None).await
    }

    pub async fn create_workspace_with_options(
        &self,
        name: String,
        environment_type: Option<String>,
        mcp_policy: Option<String>,
    ) -> AppResult<Workspace> {
        self.create_workspace_with_activation(name, environment_type, mcp_policy, true)
            .await
    }

    pub async fn create_workspace_with_activation(
        &self,
        name: String,
        environment_type: Option<String>,
        mcp_policy: Option<String>,
        activate: bool,
    ) -> AppResult<Workspace> {
        self.create_workspace_with_source(name, environment_type, mcp_policy, activate, None)
            .await
    }

    /// Recheck the authorizing context inside the creation transaction.
    pub async fn create_workspace_inactive_from(
        &self,
        name: String,
        source_id: String,
        environment_type: String,
        mcp_policy: String,
    ) -> AppResult<Workspace> {
        self.create_workspace_with_source(
            name,
            Some(environment_type),
            Some(mcp_policy),
            false,
            Some(source_id),
        )
        .await
    }

    async fn create_workspace_with_source(
        &self,
        name: String,
        environment_type: Option<String>,
        mcp_policy: Option<String>,
        activate: bool,
        source_id: Option<String>,
    ) -> AppResult<Workspace> {
        let context = unfour_core::domain::CommandContext::local("workspace.create");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: None,
                action: "workspace.create",
                target: None,
                details: serde_json::json!({ "businessFields": true }),
            }),
            move |connection| {
                Box::pin(async move {
                    if let Some(source_id) = source_id {
                        service
                            .assert_creation_source_on(
                                connection,
                                &source_id,
                                environment_type.as_deref().unwrap_or_default(),
                                mcp_policy.as_deref().unwrap_or_default(),
                            )
                            .await?;
                    }
                    service
                        .create_with_activation_on(
                            connection,
                            &executor_context,
                            name,
                            environment_type,
                            mcp_policy,
                            activate,
                        )
                        .await
                })
            },
        )
        .await
    }

    pub async fn update_workspace_environment(
        &self,
        workspace_id: String,
        environment_type: String,
    ) -> AppResult<Workspace> {
        self.update_workspace_environment_checked(workspace_id, environment_type, None)
            .await
    }

    pub async fn update_workspace_environment_checked(
        &self,
        workspace_id: String,
        environment_type: String,
        expected: Option<Workspace>,
    ) -> AppResult<Workspace> {
        let context = unfour_core::domain::CommandContext::local("workspace.environment.update");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        let activity_workspace_id = workspace_id.clone();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: Some(activity_workspace_id.clone()),
                action: "workspace.environment.update",
                target: Some(activity_workspace_id),
                details: serde_json::json!({ "environmentType": environment_type }),
            }),
            move |connection| {
                Box::pin(async move {
                    if let Some(expected) = expected {
                        service
                            .assert_security_expected_on(connection, &workspace_id, &expected)
                            .await?;
                    }
                    service
                        .update_environment_type_on(
                            connection,
                            &executor_context,
                            workspace_id,
                            environment_type,
                        )
                        .await
                })
            },
        )
        .await
    }

    pub async fn update_workspace_mcp_policy(
        &self,
        workspace_id: String,
        mcp_policy: String,
    ) -> AppResult<Workspace> {
        self.update_workspace_mcp_policy_checked(workspace_id, mcp_policy, None)
            .await
    }

    pub async fn update_workspace_mcp_policy_checked(
        &self,
        workspace_id: String,
        mcp_policy: String,
        expected: Option<Workspace>,
    ) -> AppResult<Workspace> {
        let context = unfour_core::domain::CommandContext::local("workspace.mcp_policy.update");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        let activity_workspace_id = workspace_id.clone();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: Some(activity_workspace_id.clone()),
                action: "workspace.mcp_policy.update",
                target: Some(activity_workspace_id),
                details: serde_json::json!({ "mcpPolicy": mcp_policy }),
            }),
            move |connection| {
                Box::pin(async move {
                    if let Some(expected) = expected {
                        service
                            .assert_security_expected_on(connection, &workspace_id, &expected)
                            .await?;
                    }
                    service
                        .update_mcp_policy_on(
                            connection,
                            &executor_context,
                            workspace_id,
                            mcp_policy,
                        )
                        .await
                })
            },
        )
        .await
    }

    pub async fn rename_workspace(
        &self,
        workspace_id: String,
        name: String,
    ) -> AppResult<Workspace> {
        self.rename_workspace_checked(workspace_id, name, None)
            .await
    }

    pub async fn rename_workspace_checked(
        &self,
        workspace_id: String,
        name: String,
        expected_name: Option<String>,
    ) -> AppResult<Workspace> {
        let context = unfour_core::domain::CommandContext::local("workspace.rename");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        let activity_workspace_id = workspace_id.clone();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: Some(activity_workspace_id.clone()),
                action: "workspace.rename",
                target: Some(activity_workspace_id),
                details: serde_json::json!({ "name": name }),
            }),
            move |connection| {
                Box::pin(async move {
                    if let Some(expected) = expected_name {
                        service
                            .assert_name_expected_on(connection, &workspace_id, &expected)
                            .await?;
                    }
                    service
                        .rename_on(connection, &executor_context, workspace_id, name)
                        .await
                })
            },
        )
        .await
    }

    pub async fn set_default_workspace(&self, workspace_id: String) -> AppResult<WorkspaceState> {
        let context = unfour_core::domain::CommandContext::local("workspace.default.set");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        let activity_workspace_id = workspace_id.clone();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: Some(activity_workspace_id.clone()),
                action: "workspace.default.set",
                target: Some(activity_workspace_id),
                details: serde_json::json!({}),
            }),
            move |connection| {
                Box::pin(async move {
                    service
                        .set_default_on(connection, &executor_context, workspace_id)
                        .await
                })
            },
        )
        .await
    }

    pub async fn delete_workspace(&self, workspace_id: String) -> AppResult<WorkspaceState> {
        let _guard = self.database.guard_workspace_deletion(&workspace_id)?;
        let temporary_workspace_id = workspace_id.clone();
        let context = unfour_core::domain::CommandContext::local("workspace.delete");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        let api_client = self.api_client.clone();
        let ssh = self.ssh.clone();
        let database = self.database.clone();
        let cleanup_ssh = ssh.clone();
        let cleanup_database = database.clone();
        let activity_workspace_id = workspace_id.clone();
        let (state, ssh_connection_cleanups, database_connection_cleanups) = self
            .execute_domain_command(
                context,
                Some(crate::transaction::CommandActivity {
                    workspace_id: Some(activity_workspace_id.clone()),
                    action: "workspace.delete",
                    target: Some(activity_workspace_id),
                    details: serde_json::json!({ "softDelete": true }),
                }),
                move |connection| {
                    Box::pin(async move {
                        let deleted_at = unfour_workspace_engine::WorkspaceService::rfc3339_now();
                        let cascade =
                            crate::domain_commands::cascade_workspace_feature_entities_on(
                                &api_client,
                                &ssh,
                                &database,
                                connection,
                                &executor_context,
                                &workspace_id,
                                Some(&deleted_at),
                            )
                            .await?;
                        let mut mutations = cascade.mutations;
                        let result = service
                            .delete_on(
                                connection,
                                &executor_context,
                                workspace_id,
                                Some(&deleted_at),
                            )
                            .await?;
                        mutations.extend(result.mutations);
                        Ok(unfour_core::domain::DomainCommandResult::new(
                            (
                                result.value,
                                cascade.ssh_connection_cleanups,
                                cascade.database_connection_cleanups,
                            ),
                            mutations,
                        ))
                    })
                },
            )
            .await?;
        cleanup_ssh.close_temporary_workspace(&temporary_workspace_id)?;
        cleanup_ssh
            .cleanup_connection_changes(ssh_connection_cleanups)
            .await;
        cleanup_database
            .cleanup_connection_changes(database_connection_cleanups)
            .await;
        Ok(state)
    }

    pub async fn set_active_workspace(&self, workspace_id: String) -> AppResult<WorkspaceState> {
        let context = unfour_core::domain::CommandContext::local("workspace.activate");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        let activity_workspace_id = workspace_id.clone();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: Some(activity_workspace_id.clone()),
                action: "workspace.activate",
                target: Some(activity_workspace_id),
                details: serde_json::json!({ "lastOpenedAtChanged": true }),
            }),
            move |connection| {
                Box::pin(async move {
                    service
                        .set_active_on(connection, &executor_context, workspace_id)
                        .await
                })
            },
        )
        .await
    }

    pub(super) async fn ensure_default_workspace(&self) -> AppResult<()> {
        let context = unfour_core::domain::CommandContext::migration("workspace.ensure_default");
        let executor_context = context.clone();
        let service = self.workspace.clone();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: None,
                action: "workspace.ensure_default",
                target: None,
                details: serde_json::json!({}),
            }),
            move |connection| {
                Box::pin(async move {
                    service
                        .ensure_default_workspace_on(connection, &executor_context)
                        .await
                })
            },
        )
        .await
    }
}
