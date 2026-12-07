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
        contains_secret_reference: value.value.contains("@unfour-secret:"),
    }
}

async fn preview(
    bus: &CommandBus,
    workspace_id: &str,
    key: &str,
    field_key: Option<&str>,
    overrides: &[KeyValue],
) -> Value {
    let projection = bus
        .workspace_variable_preview(WorkspaceVariablePreviewInput {
            workspace_id: workspace_id.into(),
            key: key.into(),
            temporary_variables: overrides.iter().map(metadata).collect(),
            field_key: field_key.map(str::to_owned),
            sensitive_field_key: None,
            sensitive_field: false,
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
        preview(&bus, &id, "id", None, &temporary).await,
        json!({"state":"temporaryValue", "index":1})
    );
    assert_eq!(
        preview(&bus, &id, "id", None, &[]).await,
        json!({"state":"value", "source":"environment", "environmentName":"QA", "value":"environment"})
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
    assert_eq!(
        preview(&bus, &id, "id", None, &[]).await["value"],
        "updated"
    );
    bus.workspace_environment_variable_update(
        id.clone(),
        env.id.clone(),
        row.id,
        variable("id", "disabled", false, false),
    )
    .await
    .unwrap();
    assert_eq!(
        preview(&bus, &id, "id", None, &[]).await,
        json!({"state":"value", "source":"workspace", "value":"workspace"})
    );
    assert_eq!(
        preview(&bus, &id, "empty", None, &[]).await,
        json!({"state":"empty", "source":"workspace"})
    );
    assert_eq!(
        preview(&bus, &id, "ID", None, &[]).await,
        json!({"state":"undefined"})
    );
}

#[tokio::test]
async fn variable_preview_projects_sensitive_context_before_serialization() {
    let bus = test_bus().await;
    let id = bus.list_workspaces().await.unwrap().active_workspace_id;
    bus.workspace_variables_replace(
        id.clone(),
        vec![
            variable("v", "private-sentinel", true, false),
            variable("flagged", "private-sentinel", true, true),
            variable("key", "Authorization", true, false),
            variable("requestKey", "X-Client-Id", true, false),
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
    for (key, field) in [
        ("v", Some("Authorization")),
        ("v", Some("{{key}}")),
        ("v", Some("{{missing}}")),
        ("flagged", None),
        ("handle", None),
    ] {
        assert_eq!(
            preview(&bus, &id, key, field, &[]).await,
            json!({"state":"maskedSet", "source":"workspace"})
        );
    }
    assert_eq!(
        preview(
            &bus,
            &id,
            "flagged",
            None,
            &[temporary("flagged", "private-sentinel", true)]
        )
        .await,
        json!({"state":"maskedSet","source":"temporary"})
    );
    assert_eq!(
        preview(&bus, &id, "credential_id", None, &[]).await,
        json!({"state":"maskedEmpty","source":"workspace"})
    );
    for (field, value) in [
        (Some("Authorization"), "private-sentinel"),
        (None, "@unfour-secret:private-sentinel"),
    ] {
        assert_eq!(
            preview(&bus, &id, "v", field, &[temporary("v", value, true)]).await,
            json!({"state":"maskedSet","source":"temporary"})
        );
    }
    let alias = bus
        .workspace_variable_preview(WorkspaceVariablePreviewInput {
            workspace_id: id.clone(),
            key: "v".into(),
            temporary_variables: vec![],
            field_key: Some("{{requestKey}}".into()),
            sensitive_field_key: Some("x-client-id".into()),
            sensitive_field: false,
        })
        .await
        .unwrap();
    assert_eq!(
        serde_json::to_value(alias).unwrap(),
        json!({"state":"maskedSet","source":"workspace"})
    );
    let userinfo = bus
        .workspace_variable_preview(WorkspaceVariablePreviewInput {
            workspace_id: id,
            key: "v".into(),
            temporary_variables: vec![],
            field_key: None,
            sensitive_field_key: None,
            sensitive_field: true,
        })
        .await
        .unwrap();
    assert_eq!(
        serde_json::to_value(userinfo).unwrap(),
        json!({"state":"maskedSet","source":"workspace"})
    );
    assert_eq!(
        activity_count().await,
        activity_before,
        "preview is a read-only action"
    );
}
