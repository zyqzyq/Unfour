use crate::flow_authoring::{ssh_inputs, validate_api_arguments, validate_sql_argument};
use crate::CommandBus;
use serde_json::{json, Value};
use std::{collections::BTreeMap, future::Future, sync::Arc, time::Duration};
use tokio_util::sync::CancellationToken;
use unfour_core::{models::*, AppResult};
use unfour_flow_engine::{expression::invalid, FlowExecutor, FlowFuture, FlowService};
use unfour_workspace_engine::workspace::WorkspaceVariableResolver;

mod api;
mod redis;

/// A fresh executor owns one immutable, in-memory variable snapshot per run.
/// API resolution is case sensitive. SSH defaults use normalized names.
pub(crate) struct FlowRunExecutor {
    bus: CommandBus,
    resolver: WorkspaceVariableResolver,
    pub(super) ssh_variables: BTreeMap<String, (String, bool)>,
}

impl CommandBus {
    fn flow_service(&self) -> FlowService {
        FlowService::new(self.db.clone())
    }
    pub async fn list_flows(&self, workspace_id: String) -> AppResult<Vec<FlowDefinition>> {
        self.flow_service().list(&workspace_id).await
    }
    pub async fn list_flow_summaries(&self, workspace_id: String) -> AppResult<Vec<FlowSummary>> {
        self.flow_service().list_summaries(&workspace_id).await
    }
    pub async fn get_flow(
        &self,
        workspace_id: String,
        flow_id: String,
    ) -> AppResult<FlowDefinition> {
        self.flow_service().get(&workspace_id, &flow_id).await
    }
    pub async fn save_flow(&self, input: FlowDefinition) -> AppResult<FlowDefinition> {
        unfour_flow_engine::validate_definition(&input)?;
        for step in &input.steps {
            let action = match &step.node {
                FlowNode::Action { action } => action,
                FlowNode::Poll { probe, .. } | FlowNode::WaitUntil { probe, .. } => probe,
                _ => continue,
            };
            if action.capability == FlowCapability::Api {
                validate_api_arguments(&action.arguments, true)?;
            }
            if action.capability == FlowCapability::Redis {
                self.flow_redis_resource(&input.workspace_id, &action.resource_id)
                    .await?;
            }
            if action.capability == FlowCapability::Database {
                let connection = self
                    .list_database_connections(input.workspace_id.clone())
                    .await?
                    .into_iter()
                    .find(|c| c.id == action.resource_id)
                    .ok_or_else(|| invalid("FLOW_RESOURCE_MISSING"))?;
                validate_sql_argument(&action.arguments, &connection.driver)?;
            }
            if action.capability == FlowCapability::Ssh {
                if action
                    .connection_id
                    .as_deref()
                    .is_none_or(|id| id.trim().is_empty())
                {
                    return Err(invalid("FLOW_RESOURCE_MISSING"));
                }
                let detail = self
                    .ssh
                    .get_task(&input.workspace_id, &action.resource_id)
                    .await?;
                let names = unfour_ssh_engine::SshService::detected_task_inputs(&detail.steps)?;
                // Environment is selected at run time; explicit legacy inputs can
                // already be checked without inventing an environment at save time.
                if action.arguments.get("workspaceDefaults") != Some(&json!(true)) {
                    ssh_inputs(&action.arguments, &names, &Default::default(), true)?;
                }
            }
        }
        let context = unfour_core::domain::CommandContext::local("flow.save");
        let executor_context = context.clone();
        let service = self.flow_service();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: Some(input.workspace_id.clone()),
                action: "flow.save",
                target: (!input.id.is_empty()).then(|| input.id.clone()),
                details: json!({}),
            }),
            move |connection| {
                Box::pin(async move { service.save_on(connection, &executor_context, input).await })
            },
        )
        .await
    }
    pub async fn delete_flow(
        &self,
        workspace_id: String,
        flow_id: String,
        expected_revision: i64,
    ) -> AppResult<()> {
        let context = unfour_core::domain::CommandContext::local("flow.delete");
        let executor_context = context.clone();
        let service = self.flow_service();
        self.execute_domain_command(
            context,
            Some(crate::transaction::CommandActivity {
                workspace_id: Some(workspace_id.clone()),
                action: "flow.delete",
                target: Some(flow_id.clone()),
                details: json!({"softDelete": true}),
            }),
            move |connection| {
                Box::pin(async move {
                    service
                        .delete_on(
                            connection,
                            &executor_context,
                            &workspace_id,
                            &flow_id,
                            expected_revision,
                        )
                        .await
                })
            },
        )
        .await
    }
    pub async fn run_flow(&self, input: FlowRunInput) -> AppResult<FlowRun> {
        self.run_flow_at_revision(input, None).await
    }
    pub async fn run_flow_at_revision(
        &self,
        input: FlowRunInput,
        expected_revision: Option<i64>,
    ) -> AppResult<FlowRun> {
        let executor = self.flow_executor(&input).await?;
        self.flow_service()
            .run_at_revision(input, Arc::new(executor), expected_revision)
            .await
    }

    pub(crate) async fn flow_executor(&self, input: &FlowRunInput) -> AppResult<FlowRunExecutor> {
        let snapshot = self
            .workspace
            .variable_snapshot(&input.workspace_id, input.environment_id.as_deref())
            .await?;
        let resolver = snapshot.resolver(true);
        let mut ssh_variables = BTreeMap::new();
        for v in snapshot.variables.into_iter().filter(|v| v.is_enabled) {
            ssh_variables.insert(v.key.trim().to_lowercase(), (v.value, v.is_secret));
        }
        if let Some(env) = snapshot.environment {
            for v in env.variables.into_iter().filter(|v| v.is_enabled) {
                ssh_variables.insert(v.key.trim().to_lowercase(), (v.value, v.is_secret));
            }
        }
        Ok(FlowRunExecutor {
            bus: self.clone(),
            resolver,
            ssh_variables,
        })
    }
    pub async fn get_flow_run(&self, workspace_id: String, run_id: String) -> AppResult<FlowRun> {
        self.flow_service().get_run(&workspace_id, &run_id).await
    }
    pub async fn list_flow_runs(
        &self,
        workspace_id: String,
        flow_id: String,
    ) -> AppResult<Vec<FlowRunSummary>> {
        self.flow_service().list_runs(&workspace_id, &flow_id).await
    }
    pub async fn list_recent_flow_runs(
        &self,
        workspace_id: String,
    ) -> AppResult<Vec<RecentFlowRun>> {
        self.flow_service().recent_runs(&workspace_id).await
    }
    pub async fn list_flow_runs_page(
        &self,
        workspace_id: String,
        flow_id: String,
        limit: u32,
        cursor: Option<String>,
    ) -> AppResult<FlowRunPage> {
        self.flow_service()
            .list_runs_page(&workspace_id, &flow_id, limit, cursor.as_deref())
            .await
    }
    pub async fn cancel_flow_run(
        &self,
        workspace_id: String,
        run_id: String,
    ) -> AppResult<FlowRun> {
        self.flow_service().cancel(&workspace_id, &run_id).await
    }

    async fn flow_resource(&self, action: &FlowAction, input: &FlowRunInput) -> AppResult<Value> {
        let workspace = &input.workspace_id;
        match action.capability {
            FlowCapability::Redis => {
                self.flow_redis_resource(workspace, &action.resource_id)
                    .await
            }
            FlowCapability::Api => {
                let saved = self
                    .api_client
                    .get_saved_request(&action.resource_id)
                    .await
                    .map_err(|_| invalid("FLOW_RESOURCE_MISSING"))?;
                if saved.workspace_id != *workspace || saved.deleted_at.is_some() {
                    return Err(invalid("FLOW_RESOURCE_MISSING"));
                }
                let routes = self
                    .api_routes_for_environment(
                        workspace,
                        Some(&saved.id),
                        input.environment_id.clone(),
                    )
                    .await?;
                let mut resource = serde_json::to_value(saved)?;
                if let unfour_core::network::ApiRoute::Ssh { ssh_connection_id } = &routes.effective
                {
                    let revision: i64 = sqlx::query_scalar("SELECT revision FROM connections WHERE workspace_id=? AND id=? AND connection_type='ssh' AND deleted_at IS NULL")
                        .bind(workspace).bind(ssh_connection_id).fetch_optional(self.db.pool()).await?
                        .ok_or_else(|| invalid("FLOW_RESOURCE_MISSING"))?;
                    resource["sshRevision"] = json!(revision);
                }
                resource["networkRoute"] = serde_json::to_value(routes.effective)?;
                resource["routeEnvironmentId"] = serde_json::to_value(routes.environment_id)?;
                Ok(resource)
            }
            FlowCapability::Ssh => {
                let detail = self
                    .ssh
                    .get_task(workspace, &action.resource_id)
                    .await
                    .map_err(|_| invalid("FLOW_RESOURCE_MISSING"))?;
                let connection = self
                    .list_ssh_connections(workspace.clone())
                    .await?
                    .into_iter()
                    .find(|c| Some(&c.id) == action.connection_id.as_ref())
                    .ok_or_else(|| invalid("FLOW_RESOURCE_MISSING"))?;
                // Last-used UI binding is neither execution context nor part of the snapshot identity.
                Ok(json!({"task": detail.task, "steps": detail.steps, "connection": connection}))
            }
            FlowCapability::Database => {
                let connection = self
                    .list_database_connections(workspace.clone())
                    .await?
                    .into_iter()
                    .find(|c| c.id == action.resource_id)
                    .ok_or_else(|| invalid("FLOW_RESOURCE_MISSING"))?;
                Ok(serde_json::to_value(connection)?)
            }
        }
    }
}

impl FlowExecutor for FlowRunExecutor {
    fn snapshot_secret_values(&self, snapshot: &Value) -> AppResult<Vec<String>> {
        match snapshot.get("request") {
            Some(request) => {
                let request: ApiRequestInput = serde_json::from_value(request.clone())?;
                unfour_http_engine::runtime_request_secret_values(&request)
            }
            None => Ok(Vec::new()),
        }
    }
    fn prepare<'a>(
        &'a self,
        action: &'a FlowAction,
        input: &'a FlowRunInput,
        probe: bool,
    ) -> FlowFuture<'a, Value> {
        Box::pin(async move {
            let resource = self.bus.flow_resource(action, input).await?;
            let allowed: &[&str] = match action.capability {
                FlowCapability::Api => return self.prepare_api(resource, action, probe),
                FlowCapability::Ssh => &["inputs", "workspaceDefaults"],
                FlowCapability::Database => &["sql", "catalog", "schema", "limit"],
                FlowCapability::Redis => &["key", "field", "equals"],
            };
            let arguments = action
                .arguments
                .as_object()
                .ok_or_else(|| invalid("FLOW_ARGUMENTS_OBJECT_REQUIRED"))?;
            if arguments.keys().any(|key| !allowed.contains(&key.as_str())) {
                return Err(invalid("FLOW_UNKNOWN_ARGUMENT"));
            }
            if action.capability == FlowCapability::Database {
                validate_sql_argument(
                    &action.arguments,
                    resource["driver"].as_str().unwrap_or(""),
                )?;
            }
            let mut snapshot = json!({"resource": resource, "probe": probe});
            if probe && action.capability == FlowCapability::Ssh {
                return Err(invalid("FLOW_SSH_PROBE_UNSUPPORTED"));
            }
            if action.capability == FlowCapability::Ssh {
                snapshot["unresolvedAction"] = serde_json::to_value(action)?;
                let steps: Vec<SshTaskStep> =
                    serde_json::from_value(snapshot["resource"]["steps"].clone())?;
                let names = unfour_ssh_engine::SshService::detected_task_inputs(&steps)?;
                let defaults = self.flow_ssh_defaults(action);
                ssh_inputs(&action.arguments, &names, &defaults, true)?;
                for guard in self.bus.extensions.ssh_task_execution_guards() {
                    guard
                        .validate(&input.workspace_id, &action.resource_id)
                        .await?;
                }
            }
            // DB probes require a read-only connection; the owning engine enforces SQL safety.
            if probe
                && action.capability == FlowCapability::Database
                && snapshot["resource"]["readOnly"] != true
            {
                return Err(invalid("FLOW_PROBE_REQUIRES_READ_ONLY_CONNECTION"));
            }
            Ok(snapshot)
        })
    }

    fn execute<'a>(
        &'a self,
        action: &'a FlowAction,
        snapshot: &'a Value,
        input: &'a FlowRunInput,
        cancel: CancellationToken,
        persistence: &'a unfour_flow_engine::FlowPersistenceContext,
    ) -> FlowFuture<'a, Value> {
        Box::pin(async move {
            if cancel.is_cancelled() {
                return Err(invalid("FLOW_CANCELLED"));
            }
            // Fail explicitly if a referenced resource changed after validation.
            if self.bus.flow_resource(action, input).await? != snapshot["resource"] {
                return Err(invalid("FLOW_RESOURCE_CHANGED"));
            }
            if cancel.is_cancelled() {
                return Err(invalid("FLOW_CANCELLED"));
            }
            // Only the current attempt can interrupt its optional completion
            // writes. Domain transactions and other commands are unaffected.
            let mut bus = self.bus.clone();
            bus.completion_interrupt = persistence.recording_interrupt();
            match action.capability {
                FlowCapability::Redis => {
                    let revision = snapshot["resource"]["revision"]
                        .as_i64()
                        .ok_or_else(|| invalid("FLOW_RESOURCE_CHANGED"))?;
                    self.bus
                        .execute_redis_check(&input.workspace_id, action, revision, cancel)
                        .await
                }
                FlowCapability::Api => {
                    bus.api_client = bus
                        .api_client
                        .with_history_interrupt(persistence.recording_interrupt());
                    self.execute_api(&bus, action, snapshot, input, cancel, persistence)
                        .await
                }
                FlowCapability::Database => {
                    let args = &action.arguments;
                    let query = DatabaseQueryInput {
                        workspace_id: input.workspace_id.clone(),
                        connection_id: action.resource_id.clone(),
                        sql: args["sql"]
                            .as_str()
                            .ok_or_else(|| invalid("FLOW_SQL_REQUIRED"))?
                            .into(),
                        limit: Some(args["limit"].as_u64().unwrap_or(100).min(1000) as u32),
                        confirm_mutation: Some(input.confirm_effects && snapshot["probe"] != true),
                        catalog: args["catalog"].as_str().map(str::to_owned),
                        schema: args["schema"].as_str().map(str::to_owned),
                        timeout_ms: Some(60_000),
                        enforce_read_only: false,
                    };
                    if cancel.is_cancelled() {
                        return Err(invalid("FLOW_CANCELLED"));
                    }
                    // Dropping the query does not roll it back. Wait for a
                    // result that arrives during the runner's grace window.
                    let expected = serde_json::from_value(snapshot["resource"].clone())?;
                    let result = finish_unless_dropped(
                        &cancel,
                        bus.execute_database_query_checked(query, Some(&expected)),
                    )
                    .await
                    .map_err(|error| flow_database_error(error, snapshot["probe"] == true))?;
                    Ok(serde_json::to_value(result)?)
                }
                FlowCapability::Ssh => {
                    let steps: Vec<SshTaskStep> =
                        serde_json::from_value(snapshot["resource"]["steps"].clone())?;
                    let names = unfour_ssh_engine::SshService::detected_task_inputs(&steps)?;
                    let defaults = self.flow_ssh_defaults(action);
                    let inputs = ssh_inputs(&action.arguments, &names, &defaults, false)?;
                    let secret_input_names = self.flow_ssh_secret_names(
                        &serde_json::from_value(snapshot["unresolvedAction"].clone())?,
                        input,
                        &inputs,
                    );
                    if cancel.is_cancelled() {
                        return Err(invalid("FLOW_CANCELLED"));
                    }
                    let run = bus
                        .run_ssh_task(SshTaskRunInput {
                            context: None,
                            workspace_id: input.workspace_id.clone(),
                            task_id: action.resource_id.clone(),
                            connection_id: action.connection_id.clone(),
                            inputs,
                            secret_input_names,
                        })
                        .await?;
                    let mut cancel_noted = false;
                    loop {
                        // Once the task has started, losing its history (or the
                        // ability to read it) cannot establish a remote outcome.
                        let current = self
                            .bus
                            .list_ssh_task_runs(
                                input.workspace_id.clone(),
                                action.resource_id.clone(),
                            )
                            .await
                            .map_err(|_| invalid("FLOW_OUTCOME_UNCERTAIN"))?
                            .into_iter()
                            .find(|r| r.id == run.id)
                            .ok_or_else(|| invalid("FLOW_OUTCOME_UNCERTAIN"))?;
                        if current.status != "running" {
                            return self
                                .flow_ssh_terminal(&bus, &current, &run.warnings, input)
                                .await;
                        }
                        tokio::select! {
                            biased;
                            _ = tokio::time::sleep(Duration::from_millis(100)) => {}
                            _ = cancel.cancelled(), if !cancel_noted => {
                                cancel_noted = true;
                                let _ = bus.cancel_ssh_task_run(SshTaskCancelInput {
                                    workspace_id: input.workspace_id.clone(),
                                    run_id: run.id.clone(),
                                }).await;
                            }
                        }
                    }
                }
            }
        })
    }
}

fn flow_database_error(error: unfour_core::AppError, probe: bool) -> unfour_core::AppError {
    use unfour_core::AppError;
    // Statement errors, validation, safety checks and pool acquisition failures
    // stay definite. Loss of the query result cannot prove a mutation rolled back.
    if !probe
        && matches!(
            &error,
            AppError::Timeout(_)
                | AppError::Database(
                    sqlx::Error::Io(_)
                        | sqlx::Error::Protocol(_)
                        | sqlx::Error::Tls(_)
                        | sqlx::Error::WorkerCrashed
                )
        )
    {
        invalid("FLOW_OUTCOME_UNCERTAIN")
    } else {
        error
    }
}

impl FlowRunExecutor {
    async fn flow_ssh_terminal(
        &self,
        bus: &CommandBus,
        current: &SshTaskRun,
        warnings: &[String],
        input: &FlowRunInput,
    ) -> AppResult<Value> {
        let outcome_uncertain = current.status == "cancelled"
            || current.error_message.as_deref() == Some(SSH_TASK_OUTCOME_UNCERTAIN);
        // Diagnostics are secondary to a known uncertain outcome. If the log cannot
        // be read or safely redacted, publish the stable code alone.
        let diagnostics_error = |error| {
            if outcome_uncertain {
                invalid("FLOW_OUTCOME_UNCERTAIN")
            } else {
                error
            }
        };
        let mut warnings = warnings.to_vec();
        let log = tokio::select! {
            biased;
            result = bus.read_ssh_task_run_log(input.workspace_id.clone(), current.id.clone()) => result,
            _ = bus.completion_interrupt.cancelled() => Err(unfour_core::AppError::Timeout("read SSH task log".into())),
        };
        let mut log = match log {
            Ok(log) => log,
            Err(_) if outcome_uncertain => return Err(invalid("FLOW_OUTCOME_UNCERTAIN")),
            Err(_) => {
                // Terminal task status is already known; diagnostics cannot
                // turn a completed command into an execution failure.
                warnings.push("FLOW_SSH_LOG_READ_FAILED".into());
                String::new()
            }
        };
        let log_truncated = log.len() > 65_536;
        if log_truncated {
            let mut end = 65_536;
            while !log.is_char_boundary(end) {
                end -= 1;
            }
            log.truncate(end);
        }
        if current.status == "success" || current.status == "succeeded" {
            return Ok(json!({
                "runId": current.id,
                "status": current.status,
                "startedAt": current.started_at,
                "finishedAt": current.finished_at,
                "log": log,
                "logTruncated": log_truncated,
                "warnings": warnings,
            }));
        }
        // Cancellation and a lost command result can both leave remote side effects.
        let code = if outcome_uncertain {
            "FLOW_OUTCOME_UNCERTAIN"
        } else {
            "FLOW_SSH_FAILED"
        };
        let details = json!({
            "runId": current.id,
            "status": current.status,
            "errorMessage": current.error_message,
            "log": log,
            "logTruncated": log_truncated,
            "warnings": warnings,
        });
        Err(unfour_core::AppError::FlowActionFailed {
            source: Box::new(invalid(code)),
            details: self
                .flow_diagnostics(details, input)
                .map_err(diagnostics_error)?,
        })
    }
}

/// Poll `work` to completion even after `cancel` fires.
///
/// `select!` would drop `work` when cancellation wins. Callers that have
/// already started a remote effect must instead keep the future until it
/// returns or the flow runner drops this task.
async fn finish_unless_dropped<F: Future>(cancel: &CancellationToken, work: F) -> F::Output {
    let mut work = std::pin::pin!(work);
    let mut noted = false;
    loop {
        tokio::select! {
            biased;
            result = &mut work => return result,
            _ = cancel.cancelled(), if !noted => {
                noted = true;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flow_database_transport_errors_preserve_uncertainty_without_changing_preflight() {
        use unfour_core::AppError;
        for error in [
            AppError::Timeout("query timeout".into()),
            AppError::Database(sqlx::Error::Io(std::io::ErrorKind::ConnectionReset.into())),
            AppError::Database(sqlx::Error::Protocol("truncated result".into())),
            AppError::Database(sqlx::Error::WorkerCrashed),
        ] {
            assert!(
                matches!(flow_database_error(error, false), AppError::Validation(code) if code == "FLOW_OUTCOME_UNCERTAIN")
            );
        }
        assert!(matches!(
            flow_database_error(AppError::Timeout("probe".into()), true),
            AppError::Timeout(_)
        ));
        for error in [
            AppError::Database(sqlx::Error::PoolTimedOut),
            AppError::Validation("FLOW_CONFIRMATION_STALE".into()),
            AppError::ReadOnly("blocked".into()),
        ] {
            let code = error.code();
            assert_eq!(flow_database_error(error, false).code(), code);
        }
    }

    #[tokio::test]
    async fn missing_ssh_history_preserves_an_uncertain_remote_outcome() {
        let bus = CommandBus::ephemeral().await.unwrap();
        let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
        // History may have been cleared after the last poll and before log collection.
        let run: SshTaskRun = serde_json::from_value(json!({
            "id":"cleared-run","workspaceId":workspace,"taskId":"task","status":"failed",
            "startedAt":"now","errorMessage":SSH_TASK_OUTCOME_UNCERTAIN,"logPath":""
        }))
        .unwrap();
        let input = FlowRunInput {
            workspace_id: workspace,
            flow_id: "flow".into(),
            inputs: json!({}),
            environment_id: None,
            secret_input_names: vec![],
            initiator: FlowInitiator::Human,
            confirm_effects: true,
        };
        let executor = bus.flow_executor(&input).await.unwrap();
        let error = executor
            .flow_ssh_terminal(&bus, &run, &[], &input)
            .await
            .unwrap_err();
        assert!(
            matches!(error, unfour_core::AppError::Validation(code) if code == "FLOW_OUTCOME_UNCERTAIN")
        );
    }

    #[tokio::test]
    async fn missing_ssh_log_preserves_a_known_terminal_outcome() {
        let bus = CommandBus::ephemeral().await.unwrap();
        let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
        let input: FlowRunInput = serde_json::from_value(json!({
            "workspaceId": workspace, "flowId":"flow", "inputs":{},
            "initiator":"human", "confirmEffects":true
        }))
        .unwrap();
        for status in ["success", "failed"] {
            let run: SshTaskRun = serde_json::from_value(json!({
                "id":"cleared-run","workspaceId":workspace,"taskId":"task","status":status,
                "startedAt":"now","errorMessage":null,"logPath":""
            }))
            .unwrap();
            let executor = bus.flow_executor(&input).await.unwrap();
            let result = executor.flow_ssh_terminal(&bus, &run, &[], &input).await;
            let details = if status == "success" {
                result.unwrap()
            } else {
                match result.unwrap_err() {
                    unfour_core::AppError::FlowActionFailed { source, details } => {
                        assert!(
                            matches!(*source, unfour_core::AppError::Validation(code) if code == "FLOW_SSH_FAILED")
                        );
                        details
                    }
                    error => panic!("unexpected {error:?}"),
                }
            };
            assert_eq!(details["warnings"], json!(["FLOW_SSH_LOG_READ_FAILED"]));
        }
    }

    #[tokio::test]
    async fn blocked_ssh_log_read_cannot_hide_a_confirmed_outcome() {
        let bus = CommandBus::ephemeral().await.unwrap();
        let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
        let input: FlowRunInput = serde_json::from_value(json!({
            "workspaceId": workspace, "flowId":"flow", "inputs":{},
            "initiator":"human", "confirmEffects":true
        }))
        .unwrap();
        let run: SshTaskRun = serde_json::from_value(json!({
            "id":"finished","workspaceId":workspace,"taskId":"task","status":"success",
            "startedAt":"now","errorMessage":null,"logPath":""
        }))
        .unwrap();
        let executor = bus.flow_executor(&input).await.unwrap();
        // The terminal status is known, but fetching its diagnostics waits
        // for the sole connection. Signal the end of the optional wait.
        let _held = bus.db.pool().acquire().await.unwrap();
        let work = executor.flow_ssh_terminal(&bus, &run, &[], &input);
        tokio::pin!(work);
        tokio::select! {
            biased;
            _ = &mut work => panic!("expected blocked log read"),
            _ = std::future::ready(()) => bus.completion_interrupt.cancel(),
        }
        let details = tokio::time::timeout(Duration::from_secs(1), work)
            .await
            .expect("the terminal result must survive a stalled log")
            .unwrap();
        assert_eq!(details["status"], "success");
        assert_eq!(details["warnings"], json!(["FLOW_SSH_LOG_READ_FAILED"]));
    }

    #[tokio::test]
    async fn result_ready_with_cancellation_is_kept() {
        let cancel = CancellationToken::new();
        cancel.cancel();
        assert_eq!(finish_unless_dropped(&cancel, async { 1 }).await, 1);
    }

    #[tokio::test]
    async fn result_that_arrives_after_cancellation_is_kept() {
        let cancel = CancellationToken::new();
        let flag = cancel.clone();
        let (release_tx, release_rx) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(async move {
            finish_unless_dropped(&flag, async {
                release_rx.await.unwrap();
                "kept"
            })
            .await
        });
        tokio::task::yield_now().await;
        cancel.cancel();
        tokio::task::yield_now().await;
        release_tx.send(()).unwrap();
        assert_eq!(task.await.unwrap(), "kept");
    }
}
