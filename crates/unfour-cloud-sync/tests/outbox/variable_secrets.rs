use super::*;
use unfour_core::domain::{
    ExternalApplyPage, ExternalVariableValue, ExternalWorkspaceVariableApply,
    ExternalWorkspaceVariableUpsert,
};

#[tokio::test]
async fn password_names_and_local_handles_are_redacted_even_without_secret_flag() {
    let (bus, db, workspace) = hooked_bus(vec![]).await;
    let environment = bus
        .workspace_environment_create(workspace.clone(), "Test".into())
        .await
        .unwrap();
    for (index, (key, value)) in [
        ("DB_PASSWORD", "password-canary"),
        ("apiKey", "api-key-canary"),
        ("passphrase", "passphrase-canary"),
        ("ordinary", "@unfour-secret:local-handle-canary"),
    ]
    .into_iter()
    .enumerate()
    {
        for environment_scope in [false, true] {
            let key = format!("{key}_{index}");
            let id = if environment_scope {
                bus.workspace_environment_variable_create(
                    workspace.clone(),
                    environment.id.clone(),
                    variable(None, &key, value, false),
                )
                .await
                .unwrap()
                .id
            } else {
                bus.workspace_variable_create(workspace.clone(), variable(None, &key, value, false))
                    .await
                    .unwrap()
                    .id
            };
            let payload: String = sqlx::query_scalar(
                "SELECT canonical_payload_json FROM cloud_sync_outbox WHERE entity_id=?",
            )
            .bind(&id)
            .fetch_one(db.pool())
            .await
            .unwrap();
            let payload: serde_json::Value = serde_json::from_str(&payload).unwrap();
            assert_eq!(payload["isSecret"], true);
            assert!(payload.get("value").is_none());
            assert!(!payload.to_string().contains("canary"));
            let key = unfour_core::domain::DomainEntityKey::new(
                if environment_scope {
                    unfour_core::domain::DomainEntityType::WorkspaceEnvironmentVariable
                } else {
                    unfour_core::domain::DomainEntityType::WorkspaceVariable
                },
                &workspace,
                &id,
            );
            let snapshot =
                serde_json::to_value(bus.read_domain_snapshot(&key).await.unwrap()).unwrap();
            assert!(!snapshot.to_string().contains("canary"));
        }
    }
    let ordinary = bus
        .workspace_variable_create(workspace, variable(None, "region", "local", false))
        .await
        .unwrap();
    let payload: String = sqlx::query_scalar(
        "SELECT canonical_payload_json FROM cloud_sync_outbox WHERE entity_id=?",
    )
    .bind(ordinary.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&payload).unwrap()["value"],
        "local"
    );
}

#[tokio::test]
async fn outbound_safety_outbox_preserves_metrics_and_references_without_literal_secrets() {
    let (bus, db, workspace) = hooked_bus(vec![]).await;
    for (key, value, secret) in [
        ("max_tokens", "250", false),
        ("token_count", "raw-override", true),
    ] {
        let saved = bus
            .workspace_variable_create(workspace.clone(), variable(None, key, value, secret))
            .await
            .unwrap();
        let payload: String = sqlx::query_scalar(
            "SELECT canonical_payload_json FROM cloud_sync_outbox WHERE entity_id=?",
        )
        .bind(&saved.id)
        .fetch_one(db.pool())
        .await
        .unwrap();
        let payload: serde_json::Value = serde_json::from_str(&payload).unwrap();
        assert_eq!(payload["isSecret"], secret);
        if secret {
            assert!(payload.get("value").is_none());
        } else {
            assert_eq!(payload["value"], value);
        }
    }
    let collection = bus
        .api_collection_create(workspace.clone(), "Requests".into())
        .await
        .unwrap();
    let mut input = api_request(&workspace, &collection.id, None);
    input.headers[0].value = "Bearer {{access_token}}".into();
    input.pre_request_script = Some("const token = 'raw-inline';".into());
    input.body = Some(r#"{"max_tokens":250,"client_secret":"raw-body"}"#.into());
    let request = bus.save_api_request(input).await.unwrap();
    // API intents are materialized from the domain snapshot at push time.
    let key = unfour_core::domain::DomainEntityKey::new(
        unfour_core::domain::DomainEntityType::ApiRequest,
        &workspace,
        &request.id,
    );
    let snapshot = bus.read_domain_snapshot(&key).await.unwrap();
    let payload = unfour_cloud_sync::canonical_payload(snapshot)
        .unwrap()
        .unwrap();
    assert!(!payload.to_string().contains("raw-"));
    assert_eq!(payload["headers"][0]["value"], "Bearer {{access_token}}");
    let body: serde_json::Value = serde_json::from_str(payload["body"].as_str().unwrap()).unwrap();
    assert_eq!(body["max_tokens"], 250);
    assert!(request.body.unwrap().contains("raw-body"));
}

#[tokio::test]
async fn external_apply_has_no_echo_and_preserves_local_secret_material() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    let secret = bus
        .workspace_variable_create(
            workspace_id.clone(),
            variable(None, "TOKEN", "device-value", true),
        )
        .await
        .unwrap();
    clear_outbox(&db).await;
    bus.apply_external_page(ExternalApplyPage {
        workspace_variables: vec![ExternalWorkspaceVariableApply::Upsert(
            ExternalWorkspaceVariableUpsert {
                id: secret.id.clone(),
                workspace_id,
                key: "TOKEN".into(),
                value: ExternalVariableValue::PreserveLocal,
                is_secret: true,
                is_enabled: false,
                description: Some("remote metadata".into()),
                sort_order: 0,
                created_at: secret.created_at,
                updated_at: "2026-07-27T12:01:00Z".into(),
            },
        )],
        ..ExternalApplyPage::default()
    })
    .await
    .unwrap();
    let count = outbox_len(&db).await;
    let value: String = sqlx::query_scalar("SELECT value FROM workspace_variables WHERE id = ?1")
        .bind(secret.id)
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(count, 0);
    assert_eq!(value, "device-value");
}
