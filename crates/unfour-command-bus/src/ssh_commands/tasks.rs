use crate::{
    transaction::CommandActivity, AppResult, CommandBus, SshTask, SshTaskCancelInput,
    SshTaskCleanupInput, SshTaskCleanupResult, SshTaskDetail, SshTaskRun, SshTaskRunInput,
    SshTaskSaveInput, SshTasksReorderInput,
};
use unfour_core::domain::CommandContext;

impl CommandBus {
    pub async fn list_ssh_tasks(&self, workspace_id: String) -> AppResult<Vec<SshTask>> {
        self.ssh.list_tasks(workspace_id).await
    }

    pub async fn reorder_ssh_tasks(&self, input: SshTasksReorderInput) -> AppResult<Vec<SshTask>> {
        let workspace_id = input.workspace_id.clone();
        let task_count = input.task_ids.len();
        let context = CommandContext::local("ssh.task.reorder");
        let executor_context = context.clone();
        let service = self.ssh.clone();
        self.execute_domain_command(
            context,
            Some(CommandActivity {
                workspace_id: Some(workspace_id),
                action: "ssh.task.reorder",
                target: None,
                details: serde_json::json!({ "taskCount": task_count }),
            }),
            move |connection| {
                Box::pin(async move {
                    service
                        .reorder_tasks_on(connection, &executor_context, input)
                        .await
                })
            },
        )
        .await
    }

    pub async fn get_ssh_task(
        &self,
        workspace_id: String,
        task_id: String,
    ) -> AppResult<SshTaskDetail> {
        self.ssh.get_task(&workspace_id, &task_id).await
    }

    pub async fn save_ssh_task(&self, input: SshTaskSaveInput) -> AppResult<SshTaskDetail> {
        self.save_ssh_task_checked(input, None).await
    }

    pub async fn save_ssh_task_checked(
        &self,
        input: SshTaskSaveInput,
        expected_snapshot: Option<SshTaskDetail>,
    ) -> AppResult<SshTaskDetail> {
        let context = CommandContext::local("ssh.task.save");
        let executor_context = context.clone();
        let service = self.ssh.clone();
        self.execute_domain_command_with_activity(
            context,
            |detail: &SshTaskDetail| CommandActivity {
                workspace_id: Some(detail.task.workspace_id.clone()),
                action: "ssh.task.save",
                target: Some(detail.task.id.clone()),
                details: serde_json::json!({
                    "name": detail.task.name,
                    "stepCount": detail.steps.len(),
                    "hasDefaultConnection": detail
                        .local_binding
                        .as_ref()
                        .is_some_and(|binding| binding.default_connection_id.is_some()),
                }),
            },
            move |connection| {
                Box::pin(async move {
                    service
                        .save_task_checked_on(
                            connection,
                            &executor_context,
                            input,
                            expected_snapshot,
                        )
                        .await
                })
            },
        )
        .await
    }

    pub async fn duplicate_ssh_task(
        &self,
        workspace_id: String,
        task_id: String,
    ) -> AppResult<SshTaskDetail> {
        let context = CommandContext::local("ssh.task.duplicate");
        let executor_context = context.clone();
        let service = self.ssh.clone();
        self.execute_domain_command_with_activity(
            context,
            |detail: &SshTaskDetail| CommandActivity {
                workspace_id: Some(detail.task.workspace_id.clone()),
                action: "ssh.task.duplicate",
                target: Some(detail.task.id.clone()),
                details: serde_json::json!({ "stepCount": detail.steps.len() }),
            },
            move |connection| {
                Box::pin(async move {
                    service
                        .duplicate_task_on(connection, &executor_context, workspace_id, task_id)
                        .await
                })
            },
        )
        .await
    }

    pub async fn delete_ssh_task(&self, workspace_id: String, task_id: String) -> AppResult<()> {
        let context = CommandContext::local("ssh.task.delete");
        let executor_context = context.clone();
        let service = self.ssh.clone();
        let executor_service = service.clone();
        let log_paths = self
            .execute_domain_command(
                context,
                Some(CommandActivity {
                    workspace_id: Some(workspace_id.clone()),
                    action: "ssh.task.delete",
                    target: Some(task_id.clone()),
                    details: serde_json::json!({ "softDelete": true, "cascade": true }),
                }),
                move |connection| {
                    Box::pin(async move {
                        executor_service
                            .delete_task_on(connection, &executor_context, workspace_id, task_id)
                            .await
                    })
                },
            )
            .await?;
        service.remove_task_log_paths(log_paths);
        Ok(())
    }

    pub async fn run_ssh_task(&self, input: SshTaskRunInput) -> AppResult<SshTaskRun> {
        self.run_ssh_task_via(input, None).await
    }

    pub async fn run_ssh_task_via(
        &self,
        mut input: SshTaskRunInput,
        temporary_handle: Option<&str>,
    ) -> AppResult<SshTaskRun> {
        let workspace_id = input.workspace_id.clone();
        let task_id = input.task_id.clone();
        for guard in self.extensions.ssh_task_execution_guards() {
            guard.validate(&workspace_id, &task_id).await?;
        }
        self.prepare_ssh_task_context(&mut input).await?;
        let mut run = self.ssh.run_task_via(input, temporary_handle).await?;
        run.warnings.extend(self.record_completion_activity(CommandActivity {
            workspace_id: Some(workspace_id), action: "ssh.task.run", target: Some(run.id.clone()),
            details: serde_json::json!({"taskId": task_id, "connectionId": run.connection_id}),
        }, "ssh", "run_task").await);
        Ok(run)
    }

    pub async fn cancel_ssh_task_run(&self, input: SshTaskCancelInput) -> AppResult<SshTaskRun> {
        let workspace_id = input.workspace_id.clone();
        let mut run = self.ssh.cancel_task_run(input).await?;
        if run
            .warnings
            .iter()
            .any(|warning| warning == "SSH_TASK_TEMPORARY_RUN")
        {
            return Ok(run);
        }
        run.warnings.extend(
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(workspace_id),
                    action: "ssh.task.cancel",
                    target: Some(run.id.clone()),
                    details: serde_json::json!({"taskId": run.task_id}),
                },
                "ssh",
                "cancel_task_run",
            )
            .await,
        );
        Ok(run)
    }

    pub async fn list_ssh_task_runs(
        &self,
        workspace_id: String,
        task_id: String,
    ) -> AppResult<Vec<SshTaskRun>> {
        self.ssh.list_task_runs(workspace_id, task_id).await
    }

    pub async fn interrupt_legacy_ssh_task_run(
        &self,
        workspace_id: &str,
        run_id: &str,
    ) -> AppResult<SshTaskRun> {
        self.ssh
            .interrupt_legacy_task_run(workspace_id, run_id)
            .await
    }

    pub async fn read_ssh_task_run_log(
        &self,
        workspace_id: String,
        run_id: String,
    ) -> AppResult<String> {
        self.ssh.read_task_run_log(workspace_id, run_id).await
    }

    pub async fn read_ssh_task_run_log_for_navigation(
        &self,
        workspace_id: String,
        run_id: String,
    ) -> AppResult<String> {
        self.ssh
            .read_task_run_log_for_navigation(workspace_id, run_id)
            .await
    }

    pub async fn clear_ssh_task_runs(
        &self,
        input: SshTaskCleanupInput,
    ) -> AppResult<SshTaskCleanupResult> {
        let workspace_id = input.workspace_id.clone();
        let task_id = input.task_id.clone();
        let (mut result, persistent_count) = self
            .ssh
            .clear_task_runs_with_persistent_count(input)
            .await?;
        if persistent_count == 0 && result.deleted_runs > 0 {
            return Ok(result);
        }
        result.warnings.extend(
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(workspace_id),
                    action: "ssh.task.history.clear",
                    target: task_id,
                    details: serde_json::json!({
                        "deletedRuns": persistent_count,
                        "deletedLogs": result.deleted_logs,
                    }),
                },
                "ssh",
                "task_history_clear",
            )
            .await,
        );
        Ok(result)
    }
}
