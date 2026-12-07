use super::*;
use serde_json::{json, Value};
use unfour_core::models::{TemporaryVariablePreviewInput, WorkspaceVariablePreviewInput};

fn variable(key: &str, value: &str, enabled: bool, secret: bool) -> WorkspaceVariableInput {
    WorkspaceVariableInput {
        id: None,
        key: key.into(),
        value: value.into(),
        is_secret: secret,
        is_enabled: enabled,
        description: None,
        sort_order: 0,
    }
}

fn temporary(key: &str, value: &str, enabled: bool) -> KeyValue {
    KeyValue {
        key: key.into(),
        value: value.into(),
        enabled,
    }
}

fn metadata(value: &KeyValue) -> TemporaryVariablePreviewInput {
    TemporaryVariablePreviewInput {
        key: value.key.clone(),
        enabled: value.enabled,
        empty: value.value.is_empty(),
    }
}

async fn preview(bus: &CommandBus, workspace_id: &str, key: &str, overrides: &[KeyValue]) -> Value {
    let projection = bus
        .workspace_variable_preview(WorkspaceVariablePreviewInput {
            workspace_id: workspace_id.into(),
            key: key.into(),
            temporary_variables: overrides.iter().map(metadata).collect(),
        })
        .await
        .unwrap();
    serde_json::to_value(projection).unwrap()
}

#[tokio::test]
async fn variable_preview_matches_send_and_reads_the_current_environment_on_every_open() {
    let bus = test_bus().await;
    let id = bus.list_workspaces().await.unwrap().active_workspace_id;
    bus.workspace_variables_replace(
        id.clone(),
        vec![
            variable("id", "workspace", true, false),
            variable("empty", "", true, false),
        ],
    )
    .await
    .unwrap();
    let env = bus
        .workspace_environment_create(id.clone(), "QA".into())
        .await
        .unwrap();
    let row = bus
        .workspace_environment_variable_create(
            id.clone(),
            env.id.clone(),
            variable("id", "environment", true, false),
        )
        .await
        .unwrap();
    let temporary = [
        temporary("id", "first", true),
        temporary("id", "last", true),
        temporary("id", "off", false),
    ];
    let mut input = api_script_test_input(id.clone(), "https://example.invalid/{{id}}".into());
    input.temporary_variables = temporary.to_vec();
    let resolved = bus.resolve_api_request_input(input).await.unwrap();
    assert_eq!(resolved.url, "https://example.invalid/last");
    assert_eq!(
        preview(&bus, &id, "id", &temporary).await,
        json!({"state":"temporaryValue", "index":1, "source":"temporary", "overriddenScopes":["workspace","environment"]})
    );
    assert_eq!(
        preview(&bus, &id, "id", &[]).await,
        json!({"state":"value", "source":"environment", "environmentName":"QA", "value":"environment", "overriddenScopes":["workspace"]})
    );
    // MCP also commits environment edits via these CommandBus operations.
    bus.workspace_environment_variable_update(
        id.clone(),
        env.id.clone(),
        row.id.clone(),
        variable("id", "updated", true, false),
    )
    .await
    .unwrap();
    assert_eq!(preview(&bus, &id, "id", &[]).await["value"], "updated");
    bus.workspace_environment_variable_update(
        id.clone(),
        env.id.clone(),
        row.id,
        variable("id", "disabled", false, false),
    )
    .await
    .unwrap();
    assert_eq!(
        preview(&bus, &id, "id", &[]).await,
        json!({"state":"value", "source":"workspace", "value":"workspace"})
    );
    assert_eq!(
        preview(&bus, &id, "empty", &[]).await,
        json!({"state":"empty", "source":"workspace"})
    );
    assert_eq!(
        preview(&bus, &id, "ID", &[]).await,
        json!({"state":"undefined"})
    );
}

#[tokio::test]
async fn variable_preview_returns_only_the_selected_binding_without_recording_activity() {
    let bus = test_bus().await;
    let id = bus.list_workspaces().await.unwrap().active_workspace_id;
    bus.workspace_variables_replace(
        id.clone(),
        vec![
            variable("v", "demo123", true, false),
            variable("token", "demo123", true, true),
            variable("credential_id", "", true, false),
            variable("handle", "@unfour-secret:private-sentinel", true, false),
        ],
    )
    .await
    .unwrap();
    let activity_count = || async {
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM activity_events")
            .fetch_one(bus.db.pool())
            .await
            .unwrap()
    };
    let activity_before = activity_count().await;
    for (key, value) in [
        ("v", "demo123"),
        ("token", "demo123"),
        ("handle", "@unfour-secret:private-sentinel"),
    ] {
        assert_eq!(
            preview(&bus, &id, key, &[]).await,
            json!({"state":"value", "value":value, "source":"workspace"})
        );
    }
    assert_eq!(
        preview(
            &bus,
            &id,
            "token",
            &[temporary("token", "draft-token", true)]
        )
        .await,
        json!({"state":"temporaryValue","index":0,"source":"temporary","overriddenScopes":["workspace"]})
    );
    assert_eq!(
        preview(&bus, &id, "credential_id", &[]).await,
        json!({"state":"empty","source":"workspace"})
    );
    assert_eq!(
        activity_count().await,
        activity_before,
        "preview is a read-only action"
    );
}

#[tokio::test]
async fn variable_preview_preserves_the_same_credential_url_as_send() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let timeout = std::time::Duration::from_secs(2);
    let bus = test_bus().await;
    let id = bus.list_workspaces().await.unwrap().active_workspace_id;
    let (server, workspace_request) = spawn_api_test_server();
    let password = unfour_core::id::new_id();
    let basic_url = server.replacen("http://", &format!("http://demo:{password}@"), 1);
    let public = "https://example.test/%2f?q=a%20b~&next=x%2fy";
    bus.workspace_variables_replace(
        id.clone(),
        vec![
            variable("BASE_URL", &basic_url, true, false),
            variable("PUBLIC", public, true, false),
        ],
    )
    .await
    .unwrap();
    assert_eq!(preview(&bus, &id, "PUBLIC", &[]).await["value"], public);
    assert_eq!(
        preview(&bus, &id, "BASE_URL", &[]).await,
        json!({"state":"value","source":"workspace","value":basic_url})
    );
    let input = api_script_test_input(id.clone(), "{{BASE_URL}}".into());
    assert_eq!(
        bus.send_api_request(input.clone()).await.unwrap().status,
        200
    );
    let auth = format!("Basic {}", STANDARD.encode(format!("demo:{password}")));
    assert!(workspace_request
        .recv_timeout(timeout)
        .unwrap()
        .lines()
        .filter_map(|line| line.split_once(':'))
        .any(|(name, value)| name.eq_ignore_ascii_case("authorization") && value.trim() == auth));

    let (server, environment_request) = spawn_api_test_server();
    let token = unfour_core::id::new_id();
    let query = format!("access_token={token}");
    let env = bus
        .workspace_environment_create(id.clone(), "QA".into())
        .await
        .unwrap();
    bus.workspace_environment_variable_create(
        id.clone(),
        env.id,
        variable("BASE_URL", &format!("{server}?{query}"), true, false),
    )
    .await
    .unwrap();
    assert_eq!(
        preview(&bus, &id, "BASE_URL", &[]).await,
        json!({"state":"value","value":format!("{server}?{query}"),"source":"environment","environmentName":"QA","overriddenScopes":["workspace"]})
    );
    assert_eq!(
        bus.send_api_request(input.clone()).await.unwrap().status,
        200
    );
    assert!(environment_request
        .recv_timeout(timeout)
        .unwrap()
        .starts_with(&format!("GET /echo?{query} HTTP/1.1")));

    let (server, temporary_request) = spawn_api_test_server();
    let query = format!("api_key={}", unfour_core::id::new_id());
    let mut input = input;
    input.temporary_variables = vec![temporary("BASE_URL", &format!("{server}?{query}"), true)];
    // Only a draft index and scope metadata may cross IPC. The card reads the original URL from its draft.
    assert_eq!(
        preview(&bus, &id, "BASE_URL", &input.temporary_variables).await,
        json!({"state":"temporaryValue","index":0,"source":"temporary","overriddenScopes":["workspace","environment"]})
    );
    assert_eq!(bus.send_api_request(input).await.unwrap().status, 200);
    assert!(temporary_request
        .recv_timeout(timeout)
        .unwrap()
        .starts_with(&format!("GET /echo?{query} HTTP/1.1")));
}
