use super::*;
use crate::{
    output_schema::assert_success_matches_output_schema, response::content_json,
    tools::ToolRegistry,
};
use serde_json::{json, Value};
use unfour_core::models::{FlowDefinition, FlowInitiator, FlowRunInput};

fn setup() -> (Arc<LocalCommandBusAdapter>, ToolRegistry, String) {
    let adapter = LocalCommandBusAdapter::ephemeral().unwrap();
    let workspace = adapter
        .run(adapter.bus.list_workspaces())
        .unwrap()
        .active_workspace_id;
    adapter
        .run(
            adapter
                .bus
                .update_workspace_environment(workspace.clone(), "dev".into()),
        )
        .unwrap();
    let registry = ToolRegistry::with_command_bus(adapter.clone());
    (adapter, registry, workspace)
}
fn definition(workspace: &str) -> FlowDefinition {
    serde_json::from_value(
        json!({"id":"","workspaceId":workspace,"name":"Shared Flow","revision":0,
        "inputs":[{"name":"value","type":"string","secret":true}],
        "steps":[{"id":"wait","name":"Wait","kind":"wait","timeoutMs":60000,"durationMs":30000}]}),
    )
    .unwrap()
}
fn success(registry: &ToolRegistry, tool: &str, args: Value) -> Value {
    let name = format!("unfour.flow.{tool}");
    let schema = registry
        .definitions()
        .into_iter()
        .find(|d| d.name == name)
        .unwrap()
        .input_schema;
    crate::output_schema::assert_valid_against_schema(&schema, &args, &name);
    let result = registry.call(&name, args).unwrap();
    assert_success_matches_output_schema(registry, &name, &result);
    result["structuredContent"].clone()
}

#[test]
fn redis_flow_round_trips_through_published_mcp_schemas() {
    let (adapter, registry, ws) = setup();
    let cache = adapter
        .run(
            adapter.bus.save_redis_connection(
                serde_json::from_value(json!({
                    "workspaceId": ws, "name": "Cache", "host": "127.0.0.1",
                    "port": 6379, "dbIndex": 0, "tls": false
                }))
                .unwrap(),
                None,
            ),
        )
        .unwrap();
    let mut draft = definition(&ws);
    draft.steps = serde_json::from_value(json!([{
        "id": "check", "name": "Check cache", "kind": "action", "timeoutMs": 1000,
        "action": {"capability":"redis","resourceId":cache.id,"arguments":{"key":{"$ref":"/inputs/value"}}}
    }])).unwrap();
    let saved = success(&registry, "save", json!({"definition":draft}))["flow"].clone();
    let fetched = success(&registry, "get", json!({"flowId":saved["id"]}));
    assert_eq!(fetched["flow"]["steps"][0]["action"]["capability"], "redis");
}
fn confirmation(registry: &ToolRegistry, args: Value) -> String {
    let result = registry.call("unfour.flow.run", args).unwrap();
    assert_eq!(result["isError"], true);
    assert!(result.get("structuredContent").is_none());
    let payload = content_json(&result);
    assert_eq!(payload["error"]["code"], "CONFIRMATION_REQUIRED");
    payload["confirmation_text"].as_str().unwrap().into()
}

fn confirmed_run(registry: &ToolRegistry, flow_id: &str) -> Value {
    let mut args = json!({"flowId":flow_id});
    args["confirmationText"] = json!(confirmation(registry, args.clone()));
    args["confirm"] = json!(true);
    success(registry, "run", args)["run"].clone()
}

fn finished_run(registry: &ToolRegistry, run_id: &str) -> Value {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let run = success(registry, "get_run", json!({"runId":run_id}))["run"].clone();
        if run["status"] != "running" {
            return run;
        }
        assert!(std::time::Instant::now() < deadline, "Flow did not finish");
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
}

#[path = "flow_api.rs"]
mod flow_api;

#[test]
fn flow_mcp_run_reports_success_failure_and_timeout_from_shared_engine() {
    let (adapter, registry, ws) = setup();
    let database = adapter
        .run(
            adapter.bus.save_database_connection(
                serde_json::from_value(json!({
                    "workspaceId":ws,
                    "name":"Flow MCP probe fixture",
                    "driver":"sqlite",
                    "sqlitePath":":memory:",
                    "readOnly":true
                }))
                .unwrap(),
            ),
        )
        .unwrap();
    let cases = [
        (
            json!([{"id":"wait","name":"Wait","kind":"wait","timeoutMs":1000,"durationMs":1}]),
            "succeeded",
            "succeeded",
            Value::Null,
        ),
        (
            json!([{"id":"condition","name":"Condition","kind":"condition","timeoutMs":1000,"predicate":{"left":{"$ref":"/inputs/value/missing"},"op":"eq","right":true},"ifTrue":"$end","ifFalse":"$end"}]),
            "failed",
            "failed",
            json!("FLOW_MISSING_REFERENCE"),
        ),
        (
            json!([{"id":"poll","name":"Poll","kind":"waitUntil","timeoutMs":100,"probe":{"capability":"database","resourceId":database.id,"arguments":{"sql":"SELECT 1 AS ready"}},"successWhen":{"left":true,"op":"eq","right":false},"intervalMs":10}]),
            "timedOut",
            "timedOut",
            json!("FLOW_TIMEOUT"),
        ),
    ];
    for (steps, expected_run, expected_step, expected_error) in cases {
        let mut flow = serde_json::to_value(definition(&ws)).unwrap();
        flow["steps"] = steps;
        let saved = adapter
            .save_flow(serde_json::from_value(flow).unwrap())
            .unwrap();
        let started = confirmed_run(&registry, &saved.id);
        assert_eq!(started["context"]["initiator"], "mcp");
        let completed = finished_run(&registry, started["id"].as_str().unwrap());
        assert_eq!(completed["status"], expected_run, "{completed:?}");
        assert_eq!(completed["steps"][0]["status"], expected_step);
        assert_eq!(completed["error"], expected_error);
        assert!(completed["finishedAt"].is_string());
        assert_eq!(completed["context"]["initiator"], "mcp");
        let summaries = success(&registry, "list_runs", json!({"flowId":saved.id}));
        assert_eq!(summaries["runs"][0]["status"], expected_run);
        assert_eq!(summaries["runs"][0]["finishedAt"], completed["finishedAt"]);
    }
}

#[test]
fn flow_mcp_sidecar_eof_leaves_run_for_shared_interruption_recovery() {
    let storage_dir = test_storage_dir("flow-sidecar-eof");
    let ws = initialize_storage_dir(&storage_dir);
    let adapter = LocalCommandBusAdapter::from_storage_dir(&storage_dir).unwrap();
    adapter
        .run(
            adapter
                .bus
                .update_workspace_environment(ws.clone(), "dev".into()),
        )
        .unwrap();
    let registry = ToolRegistry::with_command_bus(adapter.clone());
    let saved = adapter.save_flow(definition(&ws)).unwrap();
    let started = confirmed_run(&registry, &saved.id);
    assert_eq!(started["status"], "running");
    let run_id = started["id"].as_str().unwrap().to_owned();

    // The real stdio EOF path stops the adapter runtime and its background run.
    crate::run_stdio_with_adapter(
        adapter.clone(),
        std::io::Cursor::new(Vec::<u8>::new()),
        Vec::new(),
    )
    .unwrap();
    drop(registry);
    drop(adapter);

    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let db = LocalDb::connect_path(storage_dir.join(unfour_command_bus::DEFAULT_DATABASE_FILE))
            .await
            .unwrap();
        sqlx::query("UPDATE flow_runs SET updated_at = '2000-01-01T00:00:00+00:00' WHERE id = ?")
            .bind(&run_id)
            .execute(db.pool())
            .await
            .unwrap();
        db.pool().close().await;
    });
    let reopened_db = runtime.block_on(async {
        LocalDb::connect_path(storage_dir.join(unfour_command_bus::DEFAULT_DATABASE_FILE))
            .await
            .unwrap()
    });
    let reopened =
        LocalCommandBusAdapter::from_command_bus_future(CommandBus::from_db(reopened_db.clone()))
            .unwrap();
    let registry = ToolRegistry::with_command_bus(reopened.clone());
    let recovered = success(
        &registry,
        "get_run",
        json!({"workspaceId":ws,"runId":run_id}),
    )["run"]
        .clone();
    assert_eq!(recovered["status"], "interrupted");
    assert_eq!(recovered["error"], "FLOW_INTERRUPTED");
    assert_eq!(recovered["context"]["initiator"], "mcp");
    assert!(recovered["finishedAt"].is_string());
    let summary = success(
        &registry,
        "list_runs",
        json!({"workspaceId":ws,"flowId":saved.id}),
    );
    assert_eq!(summary["runs"][0]["status"], "interrupted");
    assert_eq!(summary["runs"][0]["finishedAt"], recovered["finishedAt"]);
    drop(registry);
    runtime.block_on(reopened_db.pool().close());
    reopened.shutdown();
    drop(reopened);
    drop(runtime);
    std::fs::remove_dir_all(storage_dir).unwrap();
}

#[test]
fn flow_tools_list_exposes_valid_schemas_and_shared_crud_revision() {
    let (adapter, registry, ws) = setup();
    let server = crate::McpServer::new(adapter.clone());
    let response = server
        .handle_message(&json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}))
        .unwrap();
    let tools: Vec<_> = response["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|d| d["name"].as_str().unwrap().starts_with("unfour.flow."))
        .collect();
    assert_eq!(tools.len(), 8);
    for tool in tools {
        jsonschema::validator_for(&tool["inputSchema"]).unwrap();
        jsonschema::validator_for(&tool["outputSchema"]).unwrap();
    }
    // Desktop uses the same CommandBus methods, with no MCP-specific storage.
    let desktop = adapter.run(adapter.bus.save_flow(definition(&ws))).unwrap();
    let result = success(&registry, "get", json!({"flowId":desktop.id}));
    assert_eq!(result["flow"], serde_json::to_value(&desktop).unwrap());
    assert_eq!(
        success(&registry, "list", json!({}))["flows"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let created = success(
        &registry,
        "save",
        json!({"workspaceId":ws,"definition":definition(&ws)}),
    )["flow"]
        .clone();
    let from_desktop = adapter
        .run(
            adapter
                .bus
                .get_flow(ws.clone(), created["id"].as_str().unwrap().into()),
        )
        .unwrap();
    assert_eq!(serde_json::to_value(from_desktop).unwrap(), created);
    assert_eq!(
        success(&registry, "save", json!({"definition":created}))["flow"]["revision"],
        2
    );
    let conflict = registry
        .call("unfour.flow.save", json!({"definition":created}))
        .unwrap();
    assert_eq!(
        content_json(&conflict)["error"]["code"],
        "FLOW_REVISION_CONFLICT"
    );
    let mut invalid = serde_json::to_value(definition(&ws)).unwrap();
    invalid["steps"] = json!([]);
    assert_eq!(
        registry
            .call("unfour.flow.save", json!({"definition":invalid}))
            .unwrap()["isError"],
        true
    );
    let flow_id = created["id"].as_str().unwrap();
    assert!(registry
        .call(
            "unfour.flow.delete",
            json!({"flowId":flow_id,"expectedRevision":2,"confirm":"yes"})
        )
        .is_err());
    assert!(adapter.get_flow(&ws, flow_id).is_ok());
    assert_eq!(
        success(
            &registry,
            "delete",
            json!({"flowId":flow_id,"expectedRevision":2})
        ),
        json!({"deleted":true,"flowId":flow_id})
    );
    assert!(adapter.get_flow(&ws, flow_id).is_err());
}

#[test]
fn flow_delete_requires_guarded_confirmation_and_preserves_history() {
    let (adapter, registry, ws) = setup();
    let mut flow = definition(&ws);
    flow.steps = serde_json::from_value(
        json!([{"id":"wait","name":"Wait","kind":"wait","timeoutMs":1000,"durationMs":1}]),
    )
    .unwrap();
    let saved = adapter.save_flow(flow).unwrap();
    let run = confirmed_run(&registry, &saved.id);
    let completed = finished_run(&registry, run["id"].as_str().unwrap());
    assert_eq!(completed["status"], "succeeded");
    adapter
        .run(
            adapter
                .bus
                .update_workspace_environment(ws.clone(), "test".into()),
        )
        .unwrap();
    let args = json!({"flowId":saved.id,"expectedRevision":saved.revision});
    let initial = registry.call("unfour.flow.delete", args.clone()).unwrap();
    assert_eq!(
        content_json(&initial)["error"]["code"],
        "CONFIRMATION_REQUIRED"
    );
    let old_token = content_json(&initial)["confirmation_text"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(adapter.get_flow(&ws, &saved.id).is_ok());
    let revised = adapter.save_flow(saved.clone()).unwrap();
    let outdated = registry.call("unfour.flow.delete", args.clone()).unwrap();
    assert_eq!(
        content_json(&outdated)["error"]["code"],
        "FLOW_REVISION_CONFLICT"
    );
    assert_eq!(
        adapter
            .delete_flow(&ws, &saved.id, saved.revision)
            .unwrap_err()
            .code,
        "FLOW_REVISION_CONFLICT"
    );
    let stale = registry
        .call(
            "unfour.flow.delete",
            json!({"flowId":saved.id,"expectedRevision":revised.revision,"confirm":true,"confirmationText":old_token}),
        )
        .unwrap();
    assert_eq!(
        content_json(&stale)["error"]["code"],
        "CONFIRMATION_REQUIRED"
    );
    assert!(adapter.get_flow(&ws, &saved.id).is_ok());
    let stale_payload = content_json(&stale);
    let new_token = stale_payload["confirmation_text"].as_str().unwrap();
    assert_eq!(
        success(
            &registry,
            "delete",
            json!({"flowId":saved.id,"expectedRevision":revised.revision,"confirm":true,"confirmationText":new_token})
        ),
        json!({"deleted":true,"flowId":saved.id})
    );
    assert!(adapter.get_flow(&ws, &saved.id).is_err());
    assert_eq!(adapter.list_flow_runs(&ws, &revised.id).unwrap().len(), 1);
    assert_eq!(
        success(&registry, "get_run", json!({"runId":run["id"]}))["run"]["status"],
        "succeeded"
    );
}

#[test]
fn flow_delete_requires_an_explicit_positive_expected_revision() {
    let (adapter, registry, ws) = setup();
    let saved = adapter.save_flow(definition(&ws)).unwrap();
    for value in [Value::Null, json!(0), json!(-1), json!(1.5), json!("1")] {
        assert!(registry
            .call(
                "unfour.flow.delete",
                json!({"flowId":saved.id,"expectedRevision":value})
            )
            .is_err());
    }
    assert!(registry
        .call("unfour.flow.delete", json!({"flowId":saved.id}))
        .is_err());
    assert!(adapter.get_flow(&ws, &saved.id).is_ok());
}

#[test]
fn flow_branch_unsafe_references_have_the_same_error_in_desktop_and_mcp() {
    let (adapter, registry, ws) = setup();
    let mut value = serde_json::to_value(definition(&ws)).unwrap();
    value["steps"] = json!([
        {"id":"split","name":"Split","kind":"condition","timeoutMs":1000,"predicate":{"left":true,"op":"eq","right":true},"ifTrue":"branch","ifFalse":"join"},
        {"id":"branch","name":"Branch","kind":"wait","timeoutMs":1000,"durationMs":0},
        {"id":"join","name":"Join","kind":"condition","timeoutMs":1000,"predicate":{"left":{"$ref":"/steps/branch/waitedMs"},"op":"eq","right":0},"ifTrue":"$end","ifFalse":"$end"}
    ]);
    let error = adapter
        .run(
            adapter
                .bus
                .save_flow(serde_json::from_value(value.clone()).unwrap()),
        )
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(&error).unwrap()["code"],
        "FLOW_UNSAFE_REFERENCE"
    );
    let result = registry
        .call("unfour.flow.save", json!({"definition":value}))
        .unwrap();
    assert_eq!(
        content_json(&result)["error"]["code"],
        "FLOW_UNSAFE_REFERENCE"
    );
    value["steps"][0]["ifFalse"] = json!("branch");
    let saved = success(&registry, "save", json!({"definition":value}));
    let normalized: FlowDefinition = serde_json::from_value(value).unwrap();
    assert_eq!(
        saved["flow"]["steps"],
        serde_json::to_value(normalized).unwrap()["steps"]
    );
}

#[test]
fn flow_confirmation_initiator_redaction_summary_detail_and_cancel_share_desktop_history() {
    let (adapter, registry, ws) = setup();
    let saved = adapter.run(adapter.bus.save_flow(definition(&ws))).unwrap();
    let mut args = json!({"flowId":saved.id,"inputs":{"value":"flow-secret-canary"}});
    let token = confirmation(&registry, args.clone());
    assert!(!token.contains("flow-secret-canary"));
    assert!(adapter.list_flow_runs(&ws, &saved.id).unwrap().is_empty());
    args["confirm"] = json!(true);
    args["confirmationText"] = json!("wrong");
    assert_eq!(confirmation(&registry, args.clone()), token);
    args["confirmationText"] = json!(token);
    let run = success(&registry, "run", args.clone())["run"].clone();
    assert_eq!(run["context"]["initiator"], "mcp");
    assert_eq!(run["context"]["confirmEffects"], true);
    assert!(!run.to_string().contains("flow-secret-canary"));
    let run_id = run["id"].as_str().unwrap();
    let detail = success(&registry, "get_run", json!({"runId":run_id}))["run"].clone();
    assert!(detail["definition"].is_object());
    assert!(detail["steps"].is_array());
    assert!(!detail.to_string().contains("flow-secret-canary"));
    let summary = success(&registry, "list_runs", json!({"flowId":saved.id}));
    assert_eq!(summary["runs"][0].as_object().unwrap().len(), 5);
    assert!(summary["runs"][0].get("definition").is_none());
    let desktop = adapter
        .run(adapter.bus.get_flow_run(ws.clone(), run_id.into()))
        .unwrap();
    assert_eq!(desktop.id, run_id);
    assert!(matches!(desktop.context.initiator, FlowInitiator::Mcp));
    success(&registry, "cancel_run", json!({"runId":run_id}));
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let detail = adapter.get_flow_run(&ws, run_id).unwrap();
        if detail.status == unfour_core::models::FlowRunStatus::Cancelled {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "cancel did not finish"
        );
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    // Human runs are visible through MCP too.
    let human = adapter
        .run(adapter.bus.run_flow(FlowRunInput {
            workspace_id: ws.clone(),
            flow_id: saved.id.clone(),
            environment_id: None,
            inputs: json!({}),
            secret_input_names: vec![],
            initiator: FlowInitiator::Human,
            confirm_effects: true,
        }))
        .unwrap();
    assert_eq!(
        success(&registry, "get_run", json!({"runId":human.id}))["run"]["context"]["initiator"],
        "human"
    );
    success(&registry, "cancel_run", json!({"runId":human.id}));
    assert_eq!(
        success(&registry, "list_runs", json!({"flowId":saved.id}))["runs"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    // Changed inputs and changed revisions invalidate the old confirmation.
    args["inputs"]["value"] = json!("changed");
    assert_ne!(confirmation(&registry, args.clone()), token);
    args["inputs"]["value"] = json!("flow-secret-canary");
    adapter.save_flow(saved).unwrap();
    assert_ne!(confirmation(&registry, args), token);
}

#[test]
fn flow_workspace_policy_cannot_be_bypassed_by_confirmation_or_nested_workspace() {
    let (adapter, registry, ws) = setup();
    let saved = adapter.save_flow(definition(&ws)).unwrap();
    let base = json!({"workspaceId":ws,"flowId":saved.id});
    let token = confirmation(&registry, base.clone());
    for (env, policy, allowed) in [
        ("dev", "auto", true),
        ("test", "auto", true),
        ("prod", "auto", false),
        ("dev", "read_only", false),
        ("dev", "disabled", false),
        ("prod", "full_access", true),
    ] {
        adapter
            .run(
                adapter
                    .bus
                    .update_workspace_environment(ws.clone(), env.into()),
            )
            .unwrap();
        adapter
            .run(
                adapter
                    .bus
                    .update_workspace_mcp_policy(ws.clone(), policy.into()),
            )
            .unwrap();
        if allowed {
            confirmation(&registry, base.clone());
        } else {
            let mut args = base.clone();
            args["confirm"] = json!(true);
            args["confirmationText"] = json!(token);
            let denied = registry.call("unfour.flow.run", args).unwrap();
            assert_eq!(
                content_json(&denied)["error"]["code"],
                "WORKSPACE_POLICY_BLOCKED"
            );
            let denied = registry
                .call(
                    "unfour.flow.save",
                    json!({"workspaceId":ws,"definition":saved}),
                )
                .unwrap();
            assert_eq!(
                content_json(&denied)["error"]["code"],
                "WORKSPACE_POLICY_BLOCKED"
            );
            let denied = registry
                .call(
                    "unfour.flow.delete",
                    json!({"workspaceId":ws,"flowId":saved.id}),
                )
                .unwrap();
            assert_eq!(
                content_json(&denied)["error"]["code"],
                "WORKSPACE_POLICY_BLOCKED"
            );
        }
    }
    assert!(adapter.list_flow_runs(&ws, &saved.id).unwrap().is_empty());
    let mut foreign = definition(&ws);
    foreign.workspace_id = "another-workspace".into();
    assert!(registry
        .call(
            "unfour.flow.save",
            json!({"workspaceId":ws,"definition":foreign})
        )
        .is_err());
    for bad in [
        json!({"flowId":saved.id,"confirmEffects":true}),
        json!({"flowId":saved.id,"initiator":"human"}),
        json!({"flowId":saved.id,"inputs":[]}),
    ] {
        assert!(registry.call("unfour.flow.run", bad).is_err());
    }
}

#[test]
fn flow_all_node_schemas_and_sensitive_inputs_keep_wire_contracts() {
    let (adapter, registry, ws) = setup();
    let connection = adapter
        .run(
            adapter.bus.save_database_connection(
                serde_json::from_value(json!({
                    "workspaceId": ws,
                    "name": "Flow validation fixture",
                    "driver": "sqlite",
                    "sqlitePath": ":memory:",
                    "readOnly": true
                }))
                .unwrap(),
            ),
        )
        .unwrap();
    let mut value = serde_json::to_value(definition(&ws)).unwrap();
    value["steps"] = json!([
        {"id":"action","name":"Action","kind":"action","timeoutMs":1000,"action":{"capability":"api","resourceId":"missing","arguments":{}}},
        {"id":"condition","name":"Condition","kind":"condition","timeoutMs":1000,"predicate":{"left":true,"op":"eq","right":true},"ifTrue":"poll","ifFalse":"$end"},
        {"id":"poll","name":"Poll","kind":"poll","timeoutMs":1000,"probe":{"capability":"database","resourceId":connection.id,"arguments":{"sql":"select 1"}},"predicate":{"left":true,"op":"eq","right":true},"intervalMs":10,"maxAttempts":2},
        {"id":"until","name":"Until","kind":"waitUntil","timeoutMs":1000,"probe":{"capability":"api","resourceId":"missing","arguments":{}},"successWhen":{"left":true,"op":"eq","right":true},"intervalMs":10},
        {"id":"wait","name":"Wait","kind":"wait","timeoutMs":1000,"durationMs":1}
    ]);
    let saved = success(&registry, "save", json!({"definition":value}))["flow"].clone();
    assert_eq!(
        success(&registry, "get", json!({"flowId":saved["id"]}))["flow"],
        saved
    );
    let mut args = json!({"flowId":saved["id"],"inputs":{
        "value":"schema-secret-canary", "manual":"manual-secret-canary",
        "headers":{"authorization":"auth-canary","cookie":"cookie-canary","proxy-authorization":"proxy-canary","x-api-key":"api-key-canary","x-auth-token":"auth-token-canary"}
    },"secretInputNames":["manual"]});
    let token = confirmation(&registry, args.clone());
    args["confirm"] = json!(true);
    args["confirmation_text"] = json!(token);
    // Missing resource fails preflight; no external request is made.
    let result = success(&registry, "run", args)["run"].clone();
    assert_eq!(result["status"], "validationFailed");
    assert!(!result.to_string().contains("canary"));
    let detail = success(&registry, "get_run", json!({"runId":result["id"]}));
    assert!(!detail.to_string().contains("canary"));
    assert_eq!(result["definition"]["inputs"][0]["secret"], true);
    let mut secret_definition = definition(&ws);
    secret_definition.inputs[0].default = Some(json!("inline-secret-canary"));
    let rejected = registry
        .call("unfour.flow.save", json!({"definition":secret_definition}))
        .unwrap();
    assert_eq!(rejected["isError"], true);
    assert!(!rejected.to_string().contains("inline-secret-canary"));
    assert_eq!(adapter.list_flows(&ws).unwrap().len(), 1);
}

#[test]
fn flow_mcp_summary_does_not_decode_run_json() {
    let storage_dir = test_storage_dir("flow-summary");
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let db = runtime.block_on(async {
        let db = LocalDb::connect_path(storage_dir.join(unfour_command_bus::DEFAULT_DATABASE_FILE))
            .await
            .unwrap();
        db.migrate().await.unwrap();
        db
    });
    let adapter =
        LocalCommandBusAdapter::from_command_bus_future(CommandBus::from_db(db.clone())).unwrap();
    let ws = adapter
        .run(adapter.bus.list_workspaces())
        .unwrap()
        .active_workspace_id;
    adapter.run(async {
        sqlx::query("INSERT INTO flow_runs (id, workspace_id, flow_id, status, run_json, started_at, updated_at, finished_at) VALUES ('broken', ?, 'flow', 'succeeded', 'invalid snapshot', '2026-09-21T00:00:01Z', 'heartbeat', 'finish')")
            .bind(&ws).execute(db.pool()).await.unwrap();
    });
    adapter.run(async {
        sqlx::query("INSERT INTO flow_definitions (id, workspace_id, revision, definition_json, updated_at) VALUES ('summary-only', ?, 7, ?, 'now')")
            .bind(&ws).bind(r#"{"name":"Metadata","steps":"not valid steps","inputs":{"not":"valid inputs"}}"#)
            .execute(db.pool()).await.unwrap();
    });
    let registry = ToolRegistry::with_command_bus(adapter.clone());
    assert_eq!(
        success(&registry, "list", json!({"workspaceId":ws}))["flows"],
        json!([{"id":"summary-only","workspaceId":ws,"name":"Metadata","revision":7}])
    );
    assert!(adapter.run(adapter.bus.list_flows(ws.clone())).is_err());
    let summaries = success(
        &registry,
        "list_runs",
        json!({"workspaceId":ws,"flowId":"flow"}),
    );
    assert_eq!(
        summaries["runs"],
        json!([{"id":"broken","flowId":"flow","status":"succeeded","startedAt":"2026-09-21T00:00:01Z","finishedAt":"finish"}])
    );
    assert_eq!(summaries["nextCursor"], Value::Null);
    adapter.run(async {
        for (id, started) in [
            ("older", "2026-09-21T00:00:00Z"),
            ("newer", "2026-09-21T00:00:02Z"),
        ] {
            sqlx::query("INSERT INTO flow_runs (id, workspace_id, flow_id, status, run_json, started_at, updated_at, finished_at) VALUES (?, ?, 'flow', 'succeeded', 'invalid snapshot', ?, 'heartbeat', 'finish')")
                .bind(id).bind(&ws).bind(started).execute(db.pool()).await.unwrap();
        }
    });
    let first = success(&registry, "list_runs", json!({"flowId":"flow","limit":1}));
    assert_eq!(first["runs"][0]["id"], "newer");
    assert_eq!(first["nextCursor"], "newer");
    let second = success(
        &registry,
        "list_runs",
        json!({"flowId":"flow","limit":1,"cursor":first["nextCursor"]}),
    );
    assert_eq!(second["runs"][0]["id"], "broken");
    assert_eq!(second["nextCursor"], "broken");
    let third = success(
        &registry,
        "list_runs",
        json!({"flowId":"flow","limit":1,"cursor":second["nextCursor"]}),
    );
    assert_eq!(third["runs"][0]["id"], "older");
    assert_eq!(third["nextCursor"], Value::Null);
    assert!(registry
        .call("unfour.flow.list_runs", json!({"flowId":"flow","limit":0}))
        .is_err());
    let foreign_cursor = registry
        .call(
            "unfour.flow.list_runs",
            json!({"flowId":"other","cursor":"newer"}),
        )
        .unwrap();
    assert_eq!(content_json(&foreign_cursor)["error"]["code"], "NOT_FOUND");
    let detail = registry
        .call(
            "unfour.flow.get_run",
            json!({"workspaceId":ws,"runId":"broken"}),
        )
        .unwrap();
    assert_eq!(detail["isError"], true);
    drop(registry);
    runtime.block_on(db.pool().close());
    adapter.shutdown();
    drop(adapter);
    std::fs::remove_dir_all(storage_dir).unwrap();
}

#[test]
fn flow_old_confirmation_and_post_confirmation_revision_race_create_no_run() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use unfour_command_bus::{ReadCommand, ReadCommandResult};
    use unfour_core::models::*;

    struct RacingAdapter {
        inner: Arc<LocalCommandBusAdapter>,
        mutate_on_run: AtomicBool,
    }
    impl CommandBusAdapter for RacingAdapter {
        fn execute_read(
            &self,
            command: ReadCommand,
        ) -> Result<ReadCommandResult, CommandBusAdapterError> {
            self.inner.execute_read(command)
        }
        fn execute_saved_api_request(
            &self,
            id: &str,
            timeout: Option<u64>,
        ) -> Result<ApiResponse, CommandBusAdapterError> {
            self.inner.execute_saved_api_request(id, timeout)
        }
        fn list_db_connections(
            &self,
            ws: &str,
        ) -> Result<Vec<DatabaseConnection>, CommandBusAdapterError> {
            self.inner.list_db_connections(ws)
        }
        fn get_db_schema(
            &self,
            ws: &str,
            id: &str,
        ) -> Result<DatabaseSchema, CommandBusAdapterError> {
            self.inner.get_db_schema(ws, id)
        }
        fn execute_db_query(
            &self,
            input: DatabaseQueryInput,
        ) -> Result<DatabaseQueryResult, CommandBusAdapterError> {
            self.inner.execute_db_query(input)
        }
        fn get_flow(&self, ws: &str, id: &str) -> Result<FlowDefinition, CommandBusAdapterError> {
            self.inner.get_flow(ws, id)
        }
        fn run_flow(
            &self,
            input: FlowRunInput,
            revision: i64,
        ) -> Result<FlowRun, CommandBusAdapterError> {
            // Deterministic concurrent-writer interleaving: confirmation has passed,
            // but the service has not loaded its execution definition yet.
            if self.mutate_on_run.swap(false, Ordering::SeqCst) {
                let flow = self.inner.get_flow(&input.workspace_id, &input.flow_id)?;
                self.inner.save_flow(flow)?;
            }
            self.inner.run_flow(input, revision)
        }
    }
    let (adapter, registry, ws) = setup();
    let saved = adapter.save_flow(definition(&ws)).unwrap();
    let mut args = json!({"flowId":saved.id});
    let old = confirmation(&registry, args.clone());
    adapter.save_flow(saved.clone()).unwrap();
    args["confirm"] = json!(true);
    args["confirmationText"] = json!(old);
    assert_ne!(confirmation(&registry, args.clone()), old);
    assert!(adapter.list_flow_runs(&ws, &saved.id).unwrap().is_empty());

    let racing = ToolRegistry::with_command_bus(Arc::new(RacingAdapter {
        inner: adapter.clone(),
        mutate_on_run: AtomicBool::new(true),
    }));
    args["confirmationText"] = json!(confirmation(&racing, args.clone()));
    let rejected = racing.call("unfour.flow.run", args).unwrap();
    assert_eq!(
        content_json(&rejected)["error"]["code"],
        "FLOW_CONFIRMATION_STALE"
    );
    assert!(content_json(&rejected)["error"]["message"]
        .as_str()
        .unwrap()
        .contains("new confirmation"));
    assert!(adapter.list_flow_runs(&ws, &saved.id).unwrap().is_empty());
}

#[test]
fn flow_save_rejects_invalid_api_patches_through_shared_command_bus() {
    let (adapter, registry, ws) = setup();
    for arguments in [
        json!({"headers":[],"headersPatch":[]}),
        json!({"queryPatch":[{"key":" ","value":"x","enabled":true}]}),
        json!({"headersPatch":{}}),
    ] {
        let mut flow = definition(&ws);
        flow.steps = serde_json::from_value(json!([{"id":"api","name":"API","kind":"action","timeoutMs":1000,"action":{"capability":"api","resourceId":"saved-request","arguments":arguments}}])).unwrap();
        assert!(adapter.run(adapter.bus.save_flow(flow.clone())).is_err());
        let result = registry
            .call(
                "unfour.flow.save",
                json!({"workspaceId":ws,"definition":flow}),
            )
            .unwrap();
        assert_eq!(result["isError"], true);
        assert_eq!(content_json(&result)["error"]["code"], "VALIDATION_ERROR");
    }
    assert!(adapter.run(adapter.bus.list_flows(ws)).unwrap().is_empty());
}

#[test]
fn flow_invalid_reference_errors_match_desktop_and_mcp_save_and_run() {
    let storage_dir = test_storage_dir("flow-invalid-reference");
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let db = runtime.block_on(async {
        let db = LocalDb::connect_path(storage_dir.join(unfour_command_bus::DEFAULT_DATABASE_FILE))
            .await
            .unwrap();
        db.migrate().await.unwrap();
        db
    });
    let adapter =
        LocalCommandBusAdapter::from_command_bus_future(CommandBus::from_db(db.clone())).unwrap();
    let ws = adapter
        .run(adapter.bus.list_workspaces())
        .unwrap()
        .active_workspace_id;
    let registry = ToolRegistry::with_command_bus(adapter.clone());
    let mut flow = serde_json::to_value(definition(&ws)).unwrap();
    flow["steps"] = json!([{"id":"check","name":"Check","kind":"condition","timeoutMs":1000,"predicate":{"left":true,"op":"eq","right":true},"ifTrue":"$end","ifFalse":"$end"}]);
    let saved = adapter
        .save_flow(serde_json::from_value(flow).unwrap())
        .unwrap();
    for operand in [
        json!({"$ref":42}),
        json!({"$ref":"/inputs/value","extra":true}),
        json!("${/inputs/value} ${bad}"),
        json!("${/inputs/value"),
    ] {
        let mut value = serde_json::to_value(&saved).unwrap();
        value["steps"][0]["predicate"]["left"] = operand;
        let error = adapter
            .run(
                adapter
                    .bus
                    .save_flow(serde_json::from_value(value.clone()).unwrap()),
            )
            .unwrap_err();
        assert_eq!(
            serde_json::to_value(&error).unwrap()["code"],
            "FLOW_INVALID_REFERENCE"
        );
        let result = registry
            .call("unfour.flow.save", json!({"definition":value}))
            .unwrap();
        assert_eq!(
            content_json(&result)["error"]["code"],
            "FLOW_INVALID_REFERENCE"
        );
        adapter
            .run(async {
                sqlx::query("UPDATE flow_definitions SET definition_json = ? WHERE id = ?")
                    .bind(value.to_string())
                    .bind(&saved.id)
                    .execute(db.pool())
                    .await
                    .unwrap();
                Ok::<(), AppError>(())
            })
            .unwrap();
        let mut args = json!({"flowId":saved.id});
        args["confirmationText"] = json!(confirmation(&registry, args.clone()));
        args["confirm"] = json!(true);
        let result = registry.call("unfour.flow.run", args).unwrap();
        assert_eq!(
            content_json(&result)["error"]["code"],
            "FLOW_INVALID_REFERENCE"
        );
        assert!(adapter.list_flow_runs(&ws, &saved.id).unwrap().is_empty());
    }
}
