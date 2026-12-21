use std::collections::{HashMap, HashSet};

use unfour_core::models::{
    ApiRequestInput, RequestExecutionResult, ScriptExecutionResult, ScriptExecutionStatus,
    WorkspaceEnvironment, WorkspaceEnvironmentVariable, WorkspaceVariableInput,
};
use unfour_core::redaction::{is_sensitive_key, is_sensitive_workspace_variable};
use unfour_core::AppError;
use unfour_http_engine::{
    run_script, validate_script_config, ScriptPhase, ScriptRequestContext, ScriptResponseContext,
    ScriptRunInput, ScriptVariable,
};
use unfour_workspace_engine::workspace::WorkspaceVariableResolver;

use super::*;
use crate::transaction::CommandActivity;

impl CommandBus {
    /// Versioned API Client execution path that preserves the existing MCP and
    /// adapter contract while returning HTTP, script, console, and test data as
    /// one typed result to the desktop request editor.
    pub async fn send_api_request_with_scripts(
        &self,
        input: ApiRequestInput,
    ) -> AppResult<RequestExecutionResult> {
        let execution_id = unfour_core::id::new_id();
        self.send_api_request_with_scripts_controlled(&execution_id, input)
            .await
    }

    pub async fn send_api_request_with_scripts_controlled(
        &self,
        execution_id: &str,
        input: ApiRequestInput,
    ) -> AppResult<RequestExecutionResult> {
        self.send_api_request_with_scripts_controlled_in_environment(execution_id, input, None)
            .await
    }

    pub async fn send_api_request_with_scripts_in_environment(
        &self,
        input: ApiRequestInput,
        environment_id_override: Option<String>,
    ) -> AppResult<RequestExecutionResult> {
        let execution_id = unfour_core::id::new_id();
        self.send_api_request_with_scripts_controlled_in_environment(
            &execution_id,
            input,
            environment_id_override,
        )
        .await
    }

    pub(crate) async fn send_api_request_with_scripts_controlled_in_environment(
        &self,
        execution_id: &str,
        input: ApiRequestInput,
        environment_id_override: Option<String>,
    ) -> AppResult<RequestExecutionResult> {
        self.send_api_request_routed(execution_id, input, environment_id_override, None, None)
            .await
    }

    pub async fn send_api_request_routed(
        &self,
        execution_id: &str,
        input: ApiRequestInput,
        environment_id_override: Option<String>,
        saved_id: Option<&str>,
        preview: Option<&unfour_core::network::ApiRoutingInput>,
    ) -> AppResult<RequestExecutionResult> {
        self.send_api_request_via(
            execution_id,
            input,
            environment_id_override,
            saved_id,
            preview,
            None,
        )
        .await
    }

    pub async fn send_api_request_via_with_mode(
        &self,
        execution_id: &str,
        input: ApiRequestInput,
        environment_id_override: Option<String>,
        saved_id: Option<&str>,
        preview: Option<&unfour_core::network::ApiRoutingInput>,
        temporary_handle: Option<&str>,
        temporary_execution_mode: &str,
        terminal_confirmed: bool,
    ) -> AppResult<RequestExecutionResult> {
        super::api_terminal::validate_mode(
            temporary_handle,
            temporary_execution_mode,
            terminal_confirmed,
        )?;
        let execution = self.api_executions.register(execution_id)?;
        let cancellation = execution.token();
        let input = self.resolve_desktop_api_timeout(input).await?;
        if cancellation.is_cancelled() {
            return Ok(cancelled_execution(
                ScriptExecutionResult::skipped(),
                ScriptExecutionResult::skipped(),
            ));
        }
        if input.body_kind == unfour_core::models::MULTIPART_BODY_KIND {
            unfour_core::models::parse_multipart_definition(input.body.as_deref())?;
        }
        validate_script_config(
            input.pre_request_script.as_deref(),
            input.post_response_script.as_deref(),
            input.script_schema_version,
        )?;

        let environment_id = self
            .resolve_api_environment_id(&input.workspace_id, environment_id_override.as_deref())
            .await?;
        let request_id = saved_id.or_else(|| preview.and_then(|p| p.request_id.as_deref()));
        let routes = self
            .api_routes_for_environment(&input.workspace_id, request_id, environment_id.clone())
            .await?;
        let route = crate::api_routes::checked_editor_route(&routes, preview)?;
        let ssh_revision = if let Some(handle) = temporary_handle {
            self.ssh.temporary_tunnel(&input.workspace_id, handle)?;
            None
        } else {
            self.api_jump_revision(
                &input.workspace_id,
                &route,
                preview.and_then(|p| p.expected_ssh_revision),
            )
            .await?
        };
        // Own the selected terminal before scripts can change environment state.
        // Dropping an unused lease does not write anything to the remote shell.
        let terminal_operation = if temporary_execution_mode == "terminalCurl" {
            Some(self.ssh.claim_temporary_terminal_operation(
                &input.workspace_id,
                temporary_handle.expect("terminal mode target validated"),
            )?)
        } else {
            None
        };
        // Both scripts and HTTP use a single snapshot plus this execution's
        // committed writes, even if another window edits the same environment.
        let mut snapshot = match preview.and_then(|p| p.expected_variables.as_ref()) {
            Some(expected) => {
                self.reviewed_api_variables(
                    &input.workspace_id,
                    environment_id.as_deref(),
                    expected,
                )
                .await?
            }
            None => {
                self.workspace
                    .variable_snapshot(&input.workspace_id, environment_id.as_deref())
                    .await?
            }
        };
        let pre_input = script_input(
            ScriptPhase::PreRequest,
            &input,
            snapshot.environment.as_ref(),
            input
                .temporary_variables
                .iter()
                .map(script_variable_from_key_value)
                .collect(),
            None,
        )?;
        // The script can copy a credential into the request and then overwrite
        // or remove its source. The final resolver only knows the new values.
        let pre_script = input.pre_request_script.clone().unwrap_or_default();
        let mut pre_credentials = if pre_script.trim().is_empty() {
            Vec::new()
        } else {
            let resolver = snapshot.resolver_with_overrides(true, &input.temporary_variables);
            [resolver.secret_values(), &pre_input.redactions].concat()
        };
        let pre = tokio::select! {
            _ = cancellation.cancelled() => {
                return Ok(cancelled_execution(
                    ScriptExecutionResult::skipped(),
                    ScriptExecutionResult::skipped(),
                ));
            }
            result = run_script(pre_script, pre_input) => result?,
        };

        if matches!(
            pre.execution.status,
            ScriptExecutionStatus::Failed | ScriptExecutionStatus::Timeout
        ) {
            return Ok(RequestExecutionResult {
                response: None,
                http_error: None,
                http_error_code: None,
                http_request_may_have_been_sent: None,
                pre_request: pre.execution,
                post_response: ScriptExecutionResult::skipped(),
                warnings: Vec::new(),
            });
        }
        if cancellation.is_cancelled() {
            return Ok(cancelled_execution(
                pre.execution,
                ScriptExecutionResult::skipped(),
            ));
        }
        if input.body_kind == unfour_core::models::MULTIPART_BODY_KIND
            && pre.request.body_raw != input.body
        {
            return Err(AppError::Validation(
                "Multipart body mutation from pre-request scripts is not supported yet.".into(),
            ));
        }
        let mut request = input.clone();
        request.method = pre.request.method;
        request.url = pre.request.url;
        request.headers = pre.request.headers;
        request.body = pre.request.body_raw;
        request.temporary_variables = pre
            .variables
            .iter()
            .map(key_value_from_script_variable)
            .collect();
        let post_script = input.post_response_script.clone().unwrap_or_default();
        if pre.environment_changed || !post_script.trim().is_empty() {
            pre_credentials.extend(script_credential_bindings(
                &request,
                &pre.variables,
                &pre.environment,
                snapshot.environment.as_ref(),
            )?);
        }
        let mut derived_secrets = Vec::new();
        if pre.environment_changed {
            let committed = self
                .commit_script_environment(
                    &input.workspace_id,
                    snapshot.environment.as_ref(),
                    &pre.environment,
                    &pre_credentials,
                )
                .await?;
            if let Some(env) = &mut snapshot.environment {
                // A script may derive a signature into an innocently named
                // variable without directly changing the request template.
                derived_secrets.extend(
                    pre.environment
                        .iter()
                        .filter(|variable| {
                            variable.enabled
                                && !env.variables.iter().any(|before| {
                                    before.key == variable.key && before.value == variable.value
                                })
                        })
                        .map(|variable| variable.value.clone()),
                );
                env.variables = committed;
            }
        }
        if cancellation.is_cancelled() {
            return Ok(cancelled_execution(
                pre.execution,
                ScriptExecutionResult::skipped(),
            ));
        }

        let resolver = snapshot.resolver_with_overrides(true, &request.temporary_variables);
        let (resolved_request, mut secrets) =
            self.resolve_api_request_with_resolver(request.clone(), &resolver)?;
        // Post scripts can read resolved workspace secrets from the request.
        // Keep their classification separate from ordinary script edits that
        // only need hiding in diagnostics, not promotion to Secret variables.
        let mut post_credentials = if post_script.trim().is_empty() {
            Vec::new()
        } else {
            [resolver.secret_values(), &pre_credentials].concat()
        };
        secrets.extend(pre_credentials);
        // History also protects temporary values removed by the pre-script.
        // They are not evidence of a credential just because e.g. page=1.
        secrets.extend(
            input
                .temporary_variables
                .iter()
                .filter(|v| v.enabled)
                .map(|v| v.value.clone()),
        );
        secrets.extend(derived_secrets);
        secrets.extend(unfour_http_engine::script_mutation_secret_values(
            &input,
            &request,
            &resolved_request,
        ));
        secrets.sort_unstable();
        secrets.dedup();
        let http_result = if let Some(operation) = terminal_operation {
            self.send_terminal_curl(
                resolved_request.clone(),
                cancellation.clone(),
                &secrets,
                operation,
            )
            .await
            .map_err(crate::api_routes::HttpSendFailure::from)
        } else {
            self.send_routed_http_via(
                resolved_request.clone(),
                cancellation.clone(),
                &secrets,
                &route,
                ssh_revision,
                temporary_handle,
            )
            .await
        };
        let mut response = match http_result {
            Ok(response) => response,
            Err(failure) => {
                return Ok(RequestExecutionResult {
                    response: None,
                    http_error: Some(failure.error.to_string()),
                    http_error_code: Some(failure.error.code().into()),
                    http_request_may_have_been_sent: failure.request_may_have_been_sent,
                    pre_request: pre.execution,
                    post_response: ScriptExecutionResult::skipped(),
                    warnings: Vec::new(),
                });
            }
        };

        // Post-response preparation/runtime is cancellable independently of the
        // received HTTP result. Persistence below must retain its commit outcome.
        let post_phase = async {
            let mut post_input = script_input(
                ScriptPhase::PostResponse,
                &resolved_request,
                snapshot.environment.as_ref(),
                pre.variables,
                Some(ScriptResponseContext::new(
                    response.status,
                    response.status_text.clone(),
                    response.duration_ms,
                    response.headers.clone(),
                    &response.body,
                )),
            )?;
            // Carry pre-request mutation provenance across the phase boundary,
            // including innocently named environment values and resolved Auth.
            if !post_script.trim().is_empty() {
                if let Some(body) = post_input.response.as_ref().and_then(|r| r.body.as_deref()) {
                    post_input.redactions.extend(
                        unfour_http_engine::api_client::response_json_secret_values(body),
                    );
                }
                post_credentials.extend(post_input.redactions.iter().cloned());
            }
            post_input.redactions.extend(secrets);
            run_script(post_script, post_input).await
        };
        let post_outcome = if cancellation.is_cancelled() {
            drop(post_phase);
            None
        } else {
            tokio::select! {
                biased;
                // Preserve script diagnostics when execution and cancel are ready
                // together; cancellation can still prevent an unstarted commit.
                result = post_phase => Some(result),
                _ = cancellation.cancelled() => None,
            }
        };
        let post = match post_outcome {
            Some(Ok(mut post)) => {
                // Once persistence starts, wait through its acknowledgement and
                // cleanup; dropping it can hide already-persisted changes.
                if post.execution.status == ScriptExecutionStatus::Success
                    && post.environment_changed
                {
                    if cancellation.is_cancelled() {
                        response.warnings.push("API_POST_RESPONSE_CANCELLED".into());
                    } else if self
                        .commit_script_environment(
                            &input.workspace_id,
                            snapshot.environment.as_ref(),
                            &post.environment,
                            &post_credentials,
                        )
                        .await
                        .is_err()
                    {
                        // Preserve console/tests while reporting the local failure.
                        post.execution.status = ScriptExecutionStatus::Failed;
                        post.execution.error = Some(post_finalization_error());
                    }
                }
                post.execution
            }
            Some(Err(_)) => {
                let mut failed = ScriptExecutionResult::skipped();
                failed.status = ScriptExecutionStatus::Failed;
                failed.error = Some(post_finalization_error());
                failed
            }
            None => {
                response.warnings.push("API_POST_RESPONSE_CANCELLED".into());
                ScriptExecutionResult::skipped()
            }
        };

        let activity_warnings = self
            .record_completion_activity(
                CommandActivity {
                    workspace_id: Some(input.workspace_id.clone()),
                    action: "api.send_request",
                    target: (!response.history_id.is_empty()).then(|| response.history_id.clone()),
                    details: serde_json::json!({
                        "method": response.request_snapshot.as_ref().map(|snapshot| &snapshot.method),
                        "status": response.status,
                        "preScriptStatus": pre.execution.status,
                        "postScriptStatus": post.status,
                    }),
                },
                "api",
                "send_request",
            )
            .await;
        response.warnings.extend(activity_warnings);
        let warnings = response.warnings.clone();

        Ok(RequestExecutionResult {
            response: Some(response),
            http_error: None,
            http_error_code: None,
            http_request_may_have_been_sent: None,
            pre_request: pre.execution,
            post_response: post,
            warnings,
        })
    }

    async fn commit_script_environment(
        &self,
        workspace_id: &str,
        active_environment: Option<&WorkspaceEnvironment>,
        output: &[ScriptVariable],
        credentials: &[String],
    ) -> AppResult<Vec<WorkspaceEnvironmentVariable>> {
        let environment = active_environment.ok_or_else(|| {
            AppError::Validation("no active workspace environment is selected".to_string())
        })?;
        let existing = environment
            .variables
            .iter()
            .map(|variable| (variable.key.as_str(), variable))
            .collect::<HashMap<_, _>>();
        let variables = output
            .iter()
            .enumerate()
            .map(|(index, variable)| {
                let current = existing.get(variable.key.as_str()).copied();
                // A copied credential must not become public on export or sync
                // merely because its new variable has an innocuous key.
                // Re-evaluate an explicit refresh of a legacy public value even
                // when the server returns the same token. Leave other rows alone.
                let copied = (variable.written
                    || current.is_none_or(|old| old.value != variable.value))
                    && credentials
                        .iter()
                        .any(|value| !value.is_empty() && variable.value.contains(value.as_str()));
                WorkspaceVariableInput {
                    id: current.map(|item| item.id.clone()),
                    key: variable.key.clone(),
                    value: variable.value.clone(),
                    is_secret: copied
                        || current
                            .map(|item| item.is_secret)
                            .unwrap_or_else(|| is_sensitive_key(&variable.key)),
                    is_enabled: variable.enabled,
                    description: current.and_then(|item| item.description.clone()),
                    sort_order: i64::try_from(index).unwrap_or(i64::MAX),
                }
            })
            .collect();
        // The script returns a full replacement, so compare its input in the
        // write transaction even for ordinary (non-history) requests.
        self.workspace_environment_variables_replace_checked(
            workspace_id.to_string(),
            environment.id.clone(),
            variables,
            Some(environment.clone()),
        )
        .await
    }
}

fn script_credential_bindings(
    request: &ApiRequestInput,
    temporary: &[ScriptVariable],
    environment: &[ScriptVariable],
    original: Option<&WorkspaceEnvironment>,
) -> AppResult<HashSet<String>> {
    // Keep the individual bindings of compound credentials before resolution
    // turns e.g. a session ID into the whole Cookie header.
    let fields = unfour_http_engine::runtime_request_secret_values(request)?;
    let mut keys: HashSet<_> = fields
        .iter()
        .flat_map(|field| WorkspaceVariableResolver::template_keys(field))
        .collect();
    let mut credentials = HashSet::new();
    // Temporary overrides take precedence. A disabled override falls through.
    for item in temporary.iter().rev().chain(environment.iter().rev()) {
        if item.enabled && keys.remove(item.key.as_str()) {
            insert_redaction(&mut credentials, &item.value);
        }
    }

    // A script can also assemble the header itself and remove the source.
    // Match whole strings from the original Secret JSON only against explicit
    // temporary writes. An untouched input may coincide with login metadata.
    let values: HashSet<_> = temporary
        .iter()
        .filter(|v| v.written && v.enabled && !v.value.is_empty())
        .map(|v| v.value.as_str())
        .collect();
    if !values.is_empty() {
        for source in original.iter().flat_map(|env| &env.variables) {
            if source.is_enabled
                && source.is_secret
                && source.value.trim_start().starts_with(['{', '['])
            {
                if let Ok(json) = serde_json::from_str(&source.value) {
                    collect_secret_copies(json, &values, &mut credentials);
                }
            }
        }
    }
    Ok(credentials)
}

fn collect_secret_copies(
    json: serde_json::Value,
    temporary: &HashSet<&str>,
    credentials: &mut HashSet<String>,
) {
    use serde_json::Value;
    match json {
        Value::String(text) if temporary.contains(text.as_str()) => {
            credentials.insert(text);
        }
        Value::Object(fields) => {
            for (_, value) in fields {
                collect_secret_copies(value, temporary, credentials);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_secret_copies(item, temporary, credentials);
            }
        }
        _ => {}
    }
}

fn post_finalization_error() -> unfour_core::models::ScriptError {
    unfour_core::models::ScriptError {
        kind: unfour_core::models::ScriptErrorKind::Runtime,
        code: "API_POST_RESPONSE_FINALIZATION_FAILED".into(),
        message: "The HTTP response was received, but post-response processing could not be completed. Do not resend the request to repair local state.".into(),
    }
}

fn cancelled_execution(
    pre_request: ScriptExecutionResult,
    post_response: ScriptExecutionResult,
) -> RequestExecutionResult {
    RequestExecutionResult {
        response: None,
        http_error: Some("API request cancelled: cancelled by user".to_string()),
        http_error_code: Some("API_CANCELLED".to_string()),
        http_request_may_have_been_sent: Some(false),
        pre_request,
        post_response,
        warnings: Vec::new(),
    }
}

fn script_input(
    phase: ScriptPhase,
    input: &ApiRequestInput,
    active_environment: Option<&WorkspaceEnvironment>,
    variables: Vec<ScriptVariable>,
    response: Option<ScriptResponseContext>,
) -> AppResult<ScriptRunInput> {
    let environment = active_environment
        .map(|environment| {
            environment
                .variables
                .iter()
                .map(|variable| ScriptVariable {
                    key: variable.key.clone(),
                    value: variable.value.clone(),
                    enabled: variable.is_enabled,
                    written: false,
                })
                .collect()
        })
        .unwrap_or_default();
    let mut redactions = unfour_http_engine::runtime_request_secret_values(input)?
        .into_iter()
        .collect::<HashSet<_>>();
    if let Some(environment) = active_environment {
        for variable in &environment.variables {
            if is_sensitive_workspace_variable(&variable.key, &variable.value, variable.is_secret) {
                insert_redaction(&mut redactions, &variable.value);
            }
        }
    }
    // DiagnosticRedactions independently protects all temporary values.
    for header in &input.headers {
        if is_sensitive_key(&header.key) || header.key.eq_ignore_ascii_case("set-cookie") {
            insert_redaction(&mut redactions, &header.value);
        }
    }
    if let Some(response) = &response {
        for header in &response.headers {
            if is_sensitive_key(&header.key) || header.key.eq_ignore_ascii_case("set-cookie") {
                insert_redaction(&mut redactions, &header.value);
            }
        }
    }

    Ok(ScriptRunInput {
        phase,
        request: ScriptRequestContext {
            method: input.method.clone(),
            url: input.url.clone(),
            headers: input.headers.clone(),
            body_raw: input.body.clone(),
        },
        response,
        environment,
        variables,
        has_environment: active_environment.is_some(),
        redactions: redactions.into_iter().collect(),
    })
}

fn insert_redaction(redactions: &mut HashSet<String>, value: &str) {
    if !value.is_empty() {
        redactions.insert(value.to_string());
    }
}

fn script_variable_from_key_value(value: &KeyValue) -> ScriptVariable {
    ScriptVariable {
        key: value.key.clone(),
        value: value.value.clone(),
        enabled: value.enabled,
        written: false,
    }
}

fn key_value_from_script_variable(value: &ScriptVariable) -> KeyValue {
    KeyValue {
        key: value.key.clone(),
        value: value.value.clone(),
        enabled: value.enabled,
    }
}
