use super::{finish_unless_dropped, FlowRunExecutor};
use crate::flow_authoring::{apply_api_arguments, validate_api_arguments};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;
use unfour_core::{models::*, AppResult};
use unfour_flow_engine::{expression::invalid, FlowPersistenceContext};

impl FlowRunExecutor {
    pub(super) fn prepare_api(
        &self,
        resource: Value,
        action: &FlowAction,
        probe: bool,
    ) -> AppResult<Value> {
        validate_api_arguments(&action.arguments, true)?;
        let saved: ApiSavedRequest = serde_json::from_value(resource.clone())?;
        if saved
            .pre_request_script
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
            || saved
                .post_response_script
                .as_deref()
                .is_some_and(|s| !s.trim().is_empty())
            || saved.body_kind == MULTIPART_BODY_KIND
        {
            return Err(invalid("FLOW_API_SCRIPT_OR_MULTIPART_UNSUPPORTED"));
        }
        if probe && !matches!(saved.method.to_uppercase().as_str(), "GET" | "HEAD") {
            return Err(invalid("FLOW_PROBE_REQUIRES_READ_OPERATION"));
        }
        let request = ApiRequestInput {
            workspace_id: saved.workspace_id,
            name: Some(saved.name),
            parent_folder_id: saved.parent_folder_id,
            collection_id: Some(saved.collection_id),
            auth_json: Some(saved.auth_json),
            method: saved.method,
            url: saved.url,
            headers: serde_json::from_str(&saved.headers_json)?,
            query: serde_json::from_str(&saved.query_json)?,
            body: saved.body,
            body_kind: saved.body_kind,
            timeout_ms: Some(60_000),
            pre_request_script: None,
            post_response_script: None,
            script_schema_version: 1,
            temporary_variables: vec![],
            multipart_parts: vec![],
        };
        let request = serde_json::to_value(request)?;
        let effective = static_request(&request, &action.arguments)?;
        // Discard resolved values. Only the original template may be persisted.
        self.bus
            .resolve_api_request_with_resolver(effective, &self.resolver)?;
        Ok(json!({"resource":resource, "probe":probe, "request":request}))
    }

    pub(super) async fn execute_api(
        &self,
        action: &FlowAction,
        snapshot: &Value,
        input: &FlowRunInput,
        cancel: CancellationToken,
        persistence: &FlowPersistenceContext,
    ) -> AppResult<Value> {
        let mut request = snapshot["request"].clone();
        apply_api_arguments(&mut request, &action.arguments)?;
        let request: ApiRequestInput = serde_json::from_value(request)?;
        let (request, mut history_secrets) = self
            .bus
            .resolve_api_request_with_resolver(request, &self.resolver)?;
        let request_secrets = unfour_http_engine::runtime_request_secret_values(&request)?;
        persistence.extend(request_secrets.iter().cloned());
        persistence.extend(history_secrets.iter().cloned());
        history_secrets.extend(unfour_flow_engine::input_secret_values(input));
        if cancel.is_cancelled() {
            return Err(invalid("FLOW_CANCELLED"));
        }
        // The runner drops this future after the grace window. Keep
        // the request alive until then so a response that arrives
        // during the window is recorded. Dropping it aborts the
        // connection and leaves the remote outcome unconfirmed.
        let route = serde_json::from_value(snapshot["resource"]["networkRoute"].clone())?;
        let mut response = match finish_unless_dropped(&cancel, {
            self.bus.send_routed_http(
                request,
                CancellationToken::new(),
                &history_secrets,
                &route,
                snapshot["resource"]["sshRevision"].as_i64(),
            )
        })
        .await
        {
            Ok(response) => response,
            Err(unfour_core::AppError::ApiCancelled(_)) => {
                return Err(invalid("FLOW_OUTCOME_UNCERTAIN"));
            }
            Err(
                error @ (unfour_core::AppError::ApiTimeout(_)
                | unfour_core::AppError::ApiNetwork(_)
                | unfour_core::AppError::Http(_)),
            ) => {
                // A transport failure cannot prove that an HTTP action
                // did not take effect (including an earlier redirect hop).
                // Read-only probes retain their existing error policy.
                if snapshot["probe"] != true {
                    return Err(invalid("FLOW_OUTCOME_UNCERTAIN"));
                }
                return Err(error);
            }
            Err(unfour_core::AppError::Validation(code))
                if matches!(
                    code.as_str(),
                    "API_RESPONSE_TOO_LARGE"
                        | "SSH_TUNNEL_TARGET_UNREACHABLE"
                        | "SSH_TUNNEL_TEMPORARY_UNAVAILABLE"
                ) && snapshot["probe"] != true =>
            {
                return Err(invalid("FLOW_OUTCOME_UNCERTAIN"));
            }
            Err(error) => return Err(error),
        };
        self.bus
            .record_api_send_activity(&input.workspace_id, &mut response, persistence.run_step())
            .await;
        let body =
            serde_json::from_str::<Value>(&response.body).unwrap_or(Value::String(response.body));
        let mut details = json!({
            "status": response.status, "headers": response.headers, "body": body,
            "durationMs": response.duration_ms, "historyId": response.history_id,
            "warnings": response.warnings
        });
        if response.status >= 400 {
            history_secrets.extend(request_secrets);
            crate::flow_authoring::scrub_diagnostics(&mut details, &history_secrets);
            return Err(unfour_core::AppError::FlowActionFailed {
                source: Box::new(unfour_core::AppError::HttpStatus(response.status)),
                details: self.flow_diagnostics(details, input)?,
            });
        }
        Ok(details)
    }
}

/// Project validated Flow arguments onto a disposable request for variable
/// resolution. Only the execution path can see values supplied by earlier steps.
fn static_request(saved: &Value, arguments: &Value) -> AppResult<ApiRequestInput> {
    let mut request = saved.clone();
    let mut projected = json!({});
    for field in ["url", "body"] {
        if let Some(value) = arguments.get(field) {
            projected[field] = static_text(value);
        }
    }
    for (group, patch) in [("headers", "headersPatch"), ("query", "queryPatch")] {
        let field = if arguments.get(patch).is_some() {
            patch
        } else {
            group
        };
        let Some(value) = arguments.get(field) else {
            continue;
        };
        let Some(rows) = value.as_array() else {
            projected[group] = json!([]);
            continue;
        };
        // A runtime patch key can replace any inherited row or earlier patch.
        // Defer just that group, as in the editor's apiEnvironmentValidation.
        if field == patch
            && rows
                .iter()
                .any(|row| row["key"].as_str().is_none_or(|key| key.contains("${")))
        {
            projected[group] = json!([]);
            continue;
        }
        let mut pairs = Vec::new();
        for row in rows.iter().filter(|row| row.get("$ref").is_none()) {
            let mut pair = row.clone();
            pair["key"] = static_text(&row["key"]);
            pair["value"] = static_text(&row["value"]);
            // A disabled patch removes its inherited row. A disabled whole
            // replacement is still resolved by the API engine.
            pair["enabled"] = json!(row["enabled"] == true);
            pairs.push(pair);
        }
        projected[field] = Value::Array(pairs);
    }
    // Share case folding, repeated query keys and explicit occurrence handling.
    apply_api_arguments(&mut request, &projected)?;
    Ok(serde_json::from_value(request)?)
}

fn static_text(value: &Value) -> Value {
    let Some(mut text) = value.as_str() else {
        return if value.is_null() {
            Value::Null
        } else {
            json!("")
        };
    };
    if !text.contains("${") {
        return value.clone();
    }
    // Keep complete variable tokens in literal spans. A token spanning a
    // Flow interpolation (e.g. {{${/steps/key/body/name}}}) is dynamic.
    let mut tokens = String::new();
    loop {
        let (literal, rest) = match text.split_once("${") {
            Some((literal, dynamic)) => (literal, dynamic.split_once('}').map(|(_, rest)| rest)),
            None => (text, None),
        };
        let mut span = literal;
        while let Some((_, token)) = span.split_once("{{") {
            let Some((key, remaining)) = token.split_once("}}") else {
                break;
            };
            tokens.push_str("{{");
            tokens.push_str(key);
            tokens.push_str("}}");
            span = remaining;
        }
        let Some(rest) = rest else { break };
        text = rest;
    }
    Value::String(tokens)
}
