use super::support::*;

#[tokio::test]
async fn script_credentials_stay_local_across_outbox_and_second_device_download() {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let db = database().await;
    let sender = Arc::new(MockTransport::new());
    *sender.created_workspace_id.lock().unwrap() = Some("cloud-1".into());
    let (sync, hook, _) = SyncRuntime::build(db.clone(), sender.clone());
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    let ws = bus.create_workspace("Script sync".into()).await.unwrap().id;
    let env = bus
        .workspace_environment_create(ws.clone(), "Test".into())
        .await
        .unwrap();
    sync.enable(&ws).await.unwrap();
    bus.workspace_environment_variable_create(
        ws.clone(),
        env.id.clone(),
        variable(
            None,
            "login",
            r#"{"sid":"rc-cookie-canary","version":"1"}"#,
            true,
        ),
    )
    .await
    .unwrap();

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/login", listener.local_addr().unwrap());
    let server = tokio::spawn(async move {
        let (socket, _) = listener.accept().await.unwrap();
        let mut reader = BufReader::new(socket);
        let mut line = String::new();
        let mut sent_cookie = false;
        while reader.read_line(&mut line).await.unwrap() != 0 && line != "\r\n" {
            sent_cookie |= line
                .trim()
                .eq_ignore_ascii_case("cookie: sid=rc-cookie-canary");
            line.clear();
        }
        let body = r#"{"data":{"access_token":"rc-response-canary"}}"#;
        let reply = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        reader.get_mut().write_all(reply.as_bytes()).await.unwrap();
        assert!(sent_cookie);
    });
    let input = serde_json::from_value(serde_json::json!({
        "workspaceId": ws, "method":"GET", "url":url, "query":[], "bodyKind":"none", "timeoutMs":5000,
        "headers":[{"key":"Cookie","value":"sid={{part}}","enabled":true}],
        "temporaryVariables":[{"key":"page","value":"1","enabled":true}],
        "preRequestScript":"pm.variables.set('part', JSON.parse(pm.environment.get('login')).sid);",
        "postResponseScript": r#"
            pm.environment.set('session', pm.response.json().data.access_token);
            pm.environment.set('cache', pm.variables.get('part'));
            pm.environment.set('page', pm.variables.get('page'));
            pm.environment.set('base', 'https://example.test/v1');
        "#
    })).unwrap();
    let result = bus
        .send_api_request_with_scripts_in_environment(input, Some(env.id.clone()))
        .await
        .unwrap();
    assert!(result.response.unwrap().body.contains("rc-response-canary"));
    server.await.unwrap();
    let local = bus.workspace_environments_list(ws.clone()).await.unwrap();
    let local = &local.iter().find(|e| e.id == env.id).unwrap().variables;
    let session = local.iter().find(|var| var.key == "session").unwrap();
    assert!(session.is_secret && session.value == "rc-response-canary");
    let cache = local.iter().find(|var| var.key == "cache").unwrap();
    assert!(cache.is_secret && cache.value == "rc-cookie-canary");
    for secret in [session, cache] {
        let payload: String = sqlx::query_scalar(
            "SELECT canonical_payload_json FROM cloud_sync_outbox WHERE entity_id=?",
        )
        .bind(&secret.id)
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert!(!payload.contains("canary"));
    }
    sync.sync_workspace(&ws).await.unwrap();
    let operations: Vec<_> = sender
        .pushes
        .lock()
        .unwrap()
        .iter()
        .flat_map(|p| p.operations.clone())
        .collect();
    assert!(!serde_json::to_string(&operations)
        .unwrap()
        .contains("canary"));
    let receiver = Arc::new(MockTransport::new());
    super::second_device::queue_download_snapshot(
        &receiver,
        &ws,
        sender.cursor.load(Ordering::SeqCst) as i64,
        &operations,
    );
    let destination = database().await;
    let (peer, hook, _) = SyncRuntime::build(destination.clone(), receiver);
    let peer_bus =
        CommandBus::from_db_with_extensions(destination, CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    peer.download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();
    let copies = peer_bus.workspace_environments_list(ws).await.unwrap();
    let copy = &copies.iter().find(|e| e.id == env.id).unwrap().variables;
    for secret in [session, cache] {
        assert!(copy
            .iter()
            .any(|v| v.id == secret.id && v.is_secret && v.value.is_empty()));
    }
    assert!(copy
        .iter()
        .any(|v| v.key == "page" && !v.is_secret && v.value == "1"));
    assert!(copy
        .iter()
        .any(|v| v.key == "base" && !v.is_secret && v.value == "https://example.test/v1"));
}

#[tokio::test]
async fn unsafe_legacy_variable_retries_are_parked_without_transmitting_or_rewriting_them() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace = seed.list_workspaces().await.unwrap().active_workspace_id;
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&workspace).await.unwrap();
    transport.pushes.lock().unwrap().clear();
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    let created = bus
        .workspace_variable_create(
            workspace.clone(),
            variable(None, "DB_PASSWORD", "legacy-canary", false),
        )
        .await
        .unwrap();
    let unsafe_payload = serde_json::json!({"key":"DB_PASSWORD","value":"legacy-canary","isSecret":false,"isEnabled":true,"sortOrder":0,"createdAt":"2026-10-09T00:00:00Z","updatedAt":"2026-10-09T00:00:00Z"}).to_string();
    sqlx::query("UPDATE cloud_sync_outbox SET canonical_payload_json=?,status='uncertain' WHERE entity_id=?")
        .bind(&unsafe_payload).bind(&created.id).execute(db.pool()).await.unwrap();
    let operation: String =
        sqlx::query_scalar("SELECT operation_id FROM cloud_sync_outbox WHERE entity_id=?")
            .bind(&created.id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert!(matches!(
        service.sync_workspace(&workspace).await,
        Err(SyncError::DeadLetterBlocked)
    ));
    assert!(transport.pushes.lock().unwrap().is_empty());
    let status = service.status(&workspace).await.unwrap();
    assert_eq!(status.dead_count, 1);
    assert_eq!(
        status.dead_letters[0].error_code,
        "sensitive_variable_payload"
    );
    let retained: (String, String) = sqlx::query_as(
        "SELECT operation_id,canonical_payload_json FROM cloud_sync_outbox WHERE entity_id=?",
    )
    .bind(&created.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(retained, (operation, unsafe_payload));
    let repaired = service
        .retry_dead_letter_current_local(&workspace, &retained.0)
        .await
        .unwrap();
    assert_ne!(repaired, retained.0);
    let pushes = transport.pushes.lock().unwrap();
    assert_eq!(pushes.len(), 1);
    let payload = pushes[0].operations[0].payload.as_ref().unwrap();
    assert_eq!(payload["isSecret"], true);
    assert!(payload.get("value").is_none());
    assert!(!payload.to_string().contains("legacy-canary"));
}
