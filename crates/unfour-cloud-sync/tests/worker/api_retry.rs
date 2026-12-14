use super::support::*;
use serde_json::{json, Value};

const POST: &str = "pm.environment.set('token', pm.response.json().access_token);";

/// Create a real uncertain operation, then substitute the frozen bytes an older
/// writer could have stored. The restarted service must inspect those bytes.
async fn retry_fixture(
    edit: impl FnOnce(&mut Value),
) -> (LocalDb, Arc<MockTransport>, String, String, String) {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let ws = seed.list_workspaces().await.unwrap().active_workspace_id;
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&ws).await.unwrap();
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    let collection = bus
        .api_collection_create(ws.clone(), "Retry".into())
        .await
        .unwrap();
    service.sync_workspace(&ws).await.unwrap();
    let mut input = saved_api_request(&ws, &collection.id, None);
    input.auth_json =
        Some(r#"{"type":"api-key","addTo":"query","key":"code","value":"local-canary"}"#.into());
    input.post_response_script = Some(POST.into());
    let saved = bus.save_api_request(input).await.unwrap();
    transport.fail_pushes.store(1, Ordering::SeqCst);
    assert!(matches!(
        service.sync_workspace(&ws).await,
        Err(SyncError::Transport)
    ));
    let (id, raw): (String,String) = sqlx::query_as(
        "SELECT operation_id,canonical_payload_json FROM cloud_sync_outbox WHERE entity_id=? AND status='uncertain'")
        .bind(&saved.id).fetch_one(db.pool()).await.unwrap();
    let mut payload: Value = serde_json::from_str(&raw).unwrap();
    edit(&mut payload);
    let frozen = serde_json::to_string_pretty(&payload).unwrap();
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL, canonical_payload_json=? WHERE operation_id=?")
        .bind(&frozen).bind(&id).execute(db.pool()).await.unwrap();
    transport.pushes.lock().unwrap().clear();
    (db, transport, ws, id, frozen)
}

#[tokio::test]
async fn review_regression_unsafe_frozen_api_payload_never_leaves_and_repair_uses_a_new_id() {
    for (field, value) in [
        (
            "preRequestScript",
            json!("pm.environment.set('token', 'legacy-canary');"),
        ),
        (
            "name",
            json!("GET https://example.invalid/old?code=legacy-canary"),
        ),
        (
            "url",
            json!("https://example.invalid/path?%63ode=legacy-canary"),
        ),
        (
            "query",
            json!([{"key":"code","value":"legacy-canary","enabled":false}]),
        ),
        (
            "headers",
            json!([{"key":"session_cookie","value":"legacy-canary","enabled":false}]),
        ),
        ("body", json!(r#"{"client_secret":"legacy-canary"}"#)),
        (
            "settingsJson",
            json!(r#"{"timeoutMs":"legacy-canary","timeoutMs":null}"#),
        ),
        (
            "body",
            json!(r#"{"password":"legacy-canary","password":"<redacted>"}"#),
        ),
        (
            "body",
            json!(r#"{"rows":[{"token":"legacy-canary","to\u006ben":"{{safe}}"}]}"#),
        ),
        (
            "body",
            json!(r#"{"item":{"secret":"legacy-canary"},"item":{"public":1}}"#),
        ),
        (
            "authJson",
            json!(
                r#"{"type":"basic","nested":[{"password":"legacy-canary","password":"<redacted>"}]}"#
            ),
        ),
        (
            "name",
            json!(format!("GET https://user:legacy-canary{}", "x".repeat(120))
                .chars()
                .take(120)
                .collect::<String>()),
        ),
        (
            "authJson",
            json!(r#"{"type":"bearer","token":"legacy-canary"}"#),
        ),
    ] {
        let (db, transport, ws, id, frozen) = retry_fixture(|payload| payload[field] = value).await;
        let (service, _, _) = SyncRuntime::build(db.clone(), transport.clone());
        assert!(
            matches!(
                service.sync_workspace(&ws).await,
                Err(SyncError::DeadLetterBlocked)
            ),
            "{field}"
        );
        assert!(transport.pushes.lock().unwrap().is_empty(), "{field}");
        let status = service.status(&ws).await.unwrap();
        assert_eq!(status.dead_count, 1);
        assert_eq!(
            status.dead_letters[0].error_code,
            "sensitive_api_request_payload"
        );
        let retained: (String,String) = sqlx::query_as(
            "SELECT operation_id,canonical_payload_json FROM cloud_sync_outbox WHERE operation_id=?")
            .bind(&id).fetch_one(db.pool()).await.unwrap();
        assert_eq!(retained, (id.clone(), frozen));
        let repaired = service
            .retry_dead_letter_current_local(&ws, &id)
            .await
            .unwrap();
        assert_ne!(repaired, id);
        let pushes = transport.pushes.lock().unwrap();
        assert_eq!(pushes.len(), 1);
        let op = &pushes[0].operations[0];
        assert_eq!(op.operation_id, repaired);
        let payload = op.payload.as_ref().unwrap();
        assert_eq!(payload["postResponseScript"], POST);
        assert!(!payload.to_string().contains("canary"));
    }
}

#[tokio::test]
async fn review_regression_safe_legacy_api_retry_keeps_exact_operation_and_payload() {
    let (db, transport, ws, id, frozen) = retry_fixture(|payload| {
        payload.as_object_mut().unwrap().remove("settingsJson");
        payload["postResponseScript"] = json!(POST);
        payload["preRequestScript"] = json!("const token = pm.environment.get('token');");
        payload["authJson"] = json!(r#"{ "type": "bearer", "token": "{{access_token}}" }"#);
        payload["body"] = json!(
            r#"{ "token": "<redacted>", "max_tokens": 200, "items": [{"b": 1, "a": 2}, {"b": 3}] }"#
        );
        payload["name"] = json!("GET named by user");
    })
    .await;
    let (service, _, _) = SyncRuntime::build(db, transport.clone());
    service.sync_workspace(&ws).await.unwrap();
    let pushes = transport.pushes.lock().unwrap();
    assert_eq!(pushes.len(), 1);
    let op = &pushes[0].operations[0];
    assert_eq!(op.operation_id, id);
    assert_eq!(op.payload, Some(serde_json::from_str(&frozen).unwrap()));
}

#[tokio::test]
async fn review_regression_frozen_envelope_rejects_duplicate_members_before_push() {
    let (db, transport, ws, id, frozen) = retry_fixture(|_| {}).await;
    let ambiguous = frozen.replacen('{', r#"{"n\u0061me":"legacy-canary","#, 1);
    sqlx::query("UPDATE cloud_sync_outbox SET canonical_payload_json=? WHERE operation_id=?")
        .bind(&ambiguous)
        .bind(&id)
        .execute(db.pool())
        .await
        .unwrap();
    let (service, _, _) = SyncRuntime::build(db, transport.clone());
    assert!(matches!(
        service.sync_workspace(&ws).await,
        Err(SyncError::DeadLetterBlocked)
    ));
    assert!(transport.pushes.lock().unwrap().is_empty());
    assert_eq!(
        service.status(&ws).await.unwrap().dead_letters[0].error_code,
        "sensitive_api_request_payload"
    );
}
