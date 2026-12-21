//! Two independent local stores connected by captured production wire payloads.
//! This verifies client compatibility, not the hosted server's reconciliation.
use super::support::*;
use unfour_cloud_sync::PushOperation;

pub(super) fn queue_download_snapshot(
    transport: &MockTransport,
    workspace_id: &str,
    cursor: i64,
    operations: &[PushOperation],
) {
    *transport.roots.lock().unwrap() = vec![workspace_id.to_owned()];
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    let items = operations
        .iter()
        .map(|operation| SnapshotItem {
            entity_type: operation.entity_type.as_str().into(),
            entity_id: operation.entity_id.clone(),
            parent_entity_id: operation.parent_entity_id.clone(),
            server_version: operation.base_version + 1,
            payload_schema_version: operation.payload_schema_version,
            payload: operation.payload.clone().unwrap(),
        })
        .collect();
    transport.snapshots.lock().unwrap().push_back(SnapshotPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-1".into(),
        at_cursor: cursor,
        current_cursor: cursor,
        items,
        next_page_token: None,
    });
}

#[tokio::test]
async fn pushed_data_bootstraps_second_device_then_tombstone_survives_restart_without_echo() {
    let first_db = database().await;
    let first_transport = Arc::new(MockTransport::new());
    *first_transport.created_workspace_id.lock().unwrap() = Some("cloud-1".into());
    let (first, hook, _) = SyncRuntime::build(first_db.clone(), first_transport.clone());
    let first_bus = CommandBus::from_db_with_extensions(
        first_db.clone(),
        CommandBusExtensions::new(vec![hook]),
    )
    .await
    .unwrap();
    let workspace = first_bus
        .create_workspace("Relay workspace".into())
        .await
        .unwrap();
    let variables = first_bus
        .workspace_variable_create(
            workspace.id.clone(),
            variable(None, "SHARED", "first-device-value", false),
        )
        .await
        .unwrap();
    let variable_id = variables.id;
    first_bus
        .workspace_variable_create(
            workspace.id.clone(),
            variable(None, "TOKEN", "second-device-secret-canary", true),
        )
        .await
        .unwrap();
    first.enable(&workspace.id).await.unwrap();
    let operations = first_transport
        .pushes
        .lock()
        .unwrap()
        .iter()
        .flat_map(|request| request.operations.clone())
        .collect::<Vec<_>>();
    assert!(!serde_json::to_string(&operations)
        .unwrap()
        .contains("second-device-secret-canary"));
    let cursor = first_transport.cursor.load(Ordering::SeqCst) as i64;

    let second_db = database().await;
    let second_transport = Arc::new(MockTransport::new());
    queue_download_snapshot(&second_transport, &workspace.id, cursor, &operations);
    let (second, hook, _) = SyncRuntime::build(second_db.clone(), second_transport.clone());
    let second_bus = CommandBus::from_db_with_extensions(
        second_db.clone(),
        CommandBusExtensions::new(vec![hook]),
    )
    .await
    .unwrap();
    assert_eq!(
        second
            .download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
            .await
            .unwrap(),
        workspace.id
    );
    let downloaded = second_bus
        .workspace_variables_list(workspace.id.clone())
        .await
        .unwrap();
    assert!(downloaded
        .iter()
        .any(|item| item.id == variable_id && item.value == "first-device-value"));
    assert!(!serde_json::to_string(&downloaded)
        .unwrap()
        .contains("second-device-secret-canary"));

    first_transport.pushes.lock().unwrap().clear();
    first_bus
        .workspace_variable_delete(workspace.id.clone(), variable_id.clone())
        .await
        .unwrap();
    first.sync_workspace(&workspace.id).await.unwrap();
    let tombstone = first_transport
        .pushes
        .lock()
        .unwrap()
        .iter()
        .flat_map(|request| request.operations.iter())
        .find(|operation| operation.entity_id == variable_id)
        .unwrap()
        .clone();
    assert_eq!(tombstone.operation, SyncOperation::Delete);
    second_transport
        .changes
        .lock()
        .unwrap()
        .push_back(ChangesPage {
            protocol_version: PROTOCOL_VERSION,
            cloud_workspace_id: "cloud-1".into(),
            current_cursor: cursor + 1,
            next_cursor: cursor + 1,
            changes: vec![RemoteChange {
                cursor: cursor + 1,
                operation_id: tombstone.operation_id,
                entity_type: tombstone.entity_type.as_str().into(),
                entity_id: tombstone.entity_id,
                parent_entity_id: tombstone.parent_entity_id,
                operation: tombstone.operation,
                server_version: tombstone.base_version + 1,
                payload_schema_version: tombstone.payload_schema_version,
                payload: tombstone.payload,
                deleted_at: Some("2026-08-30T00:00:00Z".into()),
            }],
        });
    second.sync_workspace(&workspace.id).await.unwrap();
    let (restarted, _, _) = SyncRuntime::build(second_db.clone(), second_transport.clone());
    restarted.sync_workspace(&workspace.id).await.unwrap();
    assert!(!second_bus
        .workspace_variables_list(workspace.id.clone())
        .await
        .unwrap()
        .iter()
        .any(|item| item.id == variable_id));
    let status = restarted.status(&workspace.id).await.unwrap();
    assert_eq!(status.binding.unwrap().last_pulled_cursor, cursor + 1);
    assert!(
        second_transport.pushes.lock().unwrap().is_empty(),
        "remote snapshot/tombstone must not echo"
    );
    let state: (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM cloud_sync_outbox), (SELECT COUNT(*) FROM cloud_sync_snapshot_staging)",
    ).fetch_one(second_db.pool()).await.unwrap();
    assert_eq!(state, (0, 0));
}

#[tokio::test]
async fn reordered_collections_reach_a_second_device_with_an_unranked_legacy_snapshot() {
    let db = database().await;
    let sender = Arc::new(MockTransport::new());
    *sender.created_workspace_id.lock().unwrap() = Some("cloud-1".into());
    let (sync, hook, _) = SyncRuntime::build(db.clone(), sender.clone());
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    let ws = bus
        .create_workspace("Collection order".into())
        .await
        .unwrap()
        .id;
    let mut ids = Vec::new();
    for name in ["Alpha", "Beta", "Gamma"] {
        ids.push(
            bus.api_collection_create(ws.clone(), name.into())
                .await
                .unwrap()
                .id,
        );
    }
    sync.enable(&ws).await.unwrap();
    // Model a cloud workspace seeded by a pre-ordering client, then upgraded locally.
    let mut initial: Vec<_> = sender
        .pushes
        .lock()
        .unwrap()
        .drain(..)
        .flat_map(|request| request.operations)
        .collect();
    for operation in &mut initial {
        if operation.entity_type == SyncEntityType::ApiCollection {
            operation
                .payload
                .as_mut()
                .unwrap()
                .as_object_mut()
                .unwrap()
                .remove("sortOrder");
        }
    }
    let cursor = sender.cursor.load(Ordering::SeqCst) as i64;
    let receiver = Arc::new(MockTransport::new());
    queue_download_snapshot(&receiver, &ws, cursor, &initial);
    let destination = database().await;
    let (peer, hook, _) = SyncRuntime::build(destination.clone(), receiver.clone());
    let peer_bus = CommandBus::from_db_with_extensions(
        destination.clone(),
        CommandBusExtensions::new(vec![hook]),
    )
    .await
    .unwrap();
    peer.download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();

    // The previous reader had fully applied these envelopes before the upgrade.
    // Its offline drag now needs to upload against the same remote versions.
    let legacy = sqlx::query(
        "UPDATE cloud_sync_entity_state SET applied_reader_revision = 1
         WHERE entity_type = 'apiCollection' AND entity_id IN (
           SELECT entity_id FROM cloud_sync_remote_entity WHERE entity_type = 'apiCollection'
           AND json_type(canonical_payload_json, '$.sortOrder') IS NULL
         )",
    )
    .execute(destination.pool())
    .await
    .unwrap();
    assert_eq!(legacy.rows_affected() as usize, ids.len());
    ids.swap(0, 1);
    peer_bus
        .api_collections_reorder(ws.clone(), ids.clone())
        .await
        .unwrap();
    peer.sync_workspace(&ws).await.unwrap();
    let pushed: Vec<_> = receiver
        .pushes
        .lock()
        .unwrap()
        .drain(..)
        .flat_map(|request| request.operations)
        .collect();
    assert_eq!(pushed.len(), ids.len());
    // This transport acknowledges initial uploads without delivering an echo
    // change feed to the uploader. Its next incoming page starts at this cursor.
    let sender_cursor = sync
        .status(&ws)
        .await
        .unwrap()
        .binding
        .unwrap()
        .last_pulled_cursor;
    let mut changes = Vec::new();
    for (i, operation) in pushed.into_iter().rev().enumerate() {
        assert_eq!(operation.entity_type, SyncEntityType::ApiCollection);
        let rank = operation.payload.as_ref().unwrap()["sortOrder"]
            .as_u64()
            .unwrap() as usize;
        assert_eq!(ids[rank], operation.entity_id);
        changes.push(RemoteChange {
            cursor: sender_cursor + i as i64 + 1,
            operation_id: operation.operation_id,
            entity_type: operation.entity_type.as_str().into(),
            entity_id: operation.entity_id,
            parent_entity_id: operation.parent_entity_id,
            operation: operation.operation,
            server_version: operation.base_version + 1,
            payload_schema_version: operation.payload_schema_version,
            payload: operation.payload,
            deleted_at: None,
        });
    }
    let next_cursor = sender_cursor + changes.len() as i64;
    sender.changes.lock().unwrap().push_back(ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-1".into(),
        current_cursor: next_cursor,
        next_cursor,
        changes,
    });
    sync.sync_workspace(&ws).await.unwrap();
    let received = bus.api_collection_list(ws.clone()).await.unwrap();
    assert_eq!(
        received.into_iter().map(|row| row.id).collect::<Vec<_>>(),
        ids
    );
    assert!(sender.pushes.lock().unwrap().is_empty());

    // A v1 reader could retain a ranked envelope without applying its rank.
    // The upgraded reader must replay this case even without new server events.
    sqlx::query("UPDATE api_collections SET sort_order = 0 WHERE workspace_id = ?")
        .bind(&ws)
        .execute(db.pool())
        .await
        .unwrap();
    sqlx::query("UPDATE cloud_sync_entity_state SET applied_reader_revision = 1 WHERE entity_type = 'apiCollection'")
        .execute(db.pool()).await.unwrap();
    sync.sync_workspace(&ws).await.unwrap();
    let replayed = bus.api_collection_list(ws).await.unwrap();
    assert_eq!(
        replayed.into_iter().map(|row| row.id).collect::<Vec<_>>(),
        ids
    );
    assert!(sender.pushes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn account_switch_during_snapshot_discards_old_account_data_and_staging() {
    let db = database().await;
    let bus = CommandBus::from_db(db.clone()).await.unwrap();
    let before = bus.list_workspaces().await.unwrap();
    let transport = Arc::new(MockTransport::new());
    transport.snapshots.lock().unwrap().push_back(SnapshotPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-1".into(),
        at_cursor: 1,
        current_cursor: 1,
        next_page_token: None,
        items: vec![SnapshotItem {
            entity_type: SyncEntityType::Workspace.as_str().into(),
            entity_id: "workspace-remote".into(),
            parent_entity_id: None,
            server_version: 1,
            payload_schema_version: 1,
            payload: workspace_payload("Private account A workspace"),
        }],
    });
    let gate = Arc::new(Barrier::new(2));
    *transport.snapshot_barrier.lock().unwrap() = Some(gate.clone());
    let (service, _, _) = SyncRuntime::build(db.clone(), transport.clone());
    let download = tokio::spawn(async move {
        service
            .download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
            .await
    });
    tokio::time::timeout(Duration::from_secs(5), gate.wait())
        .await
        .unwrap();
    transport.switch_account("account-b");
    gate.wait().await;
    assert!(matches!(
        download.await.unwrap(),
        Err(SyncError::AccountChanged)
    ));
    let after = bus.list_workspaces().await.unwrap();
    assert_eq!(after.active_workspace_id, before.active_workspace_id);
    assert_eq!(after.workspaces.len(), before.workspaces.len());
    let state: (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM cloud_sync_workspace_bindings), (SELECT COUNT(*) FROM cloud_sync_outbox), (SELECT COUNT(*) FROM cloud_sync_snapshot_staging)",
    ).fetch_one(db.pool()).await.unwrap();
    assert_eq!(state, (0, 0, 0));
}

#[tokio::test]
async fn review_regression_scripts_and_legacy_query_names_across_two_devices() {
    let db = database().await;
    let sender = Arc::new(MockTransport::new());
    *sender.created_workspace_id.lock().unwrap() = Some("cloud-1".into());
    let (sync, hook, _) = SyncRuntime::build(db.clone(), sender.clone());
    let bus = CommandBus::from_db_with_extensions(db, CommandBusExtensions::new(vec![hook]))
        .await
        .unwrap();
    let ws = bus.create_workspace("Scripts".into()).await.unwrap().id;
    let collection = bus
        .api_collection_create(ws.clone(), "Login".into())
        .await
        .unwrap();
    let mut input = saved_api_request(&ws, &collection.id, None);
    input.name = Some("GET https://example.test/old?code=legacy-canary".into());
    input.auth_json =
        Some(r#"{"type":"api-key","key":"code","addTo":"query","value":"auth-canary"}"#.into());
    input.pre_request_script = Some("const token = 'first-canary';\nuseFirst(token);".into());
    input.post_response_script = Some(
        concat!(
            "// login; keep this comment\r\n",
            "if (pm.response.code === 200 && pm.response.json().access_token) {\r\n",
            "  pm.environment.set('token', pm.response.json().access_token);\r\n",
            "} else if (pm.response.headers.get('Authorization')) {\r\n",
            "  pm.environment.set('token', pm.response.headers.get('Authorization').slice(7));\r\n",
            "}"
        )
        .into(),
    );
    let saved = bus.save_api_request(input.clone()).await.unwrap();
    sync.enable(&ws).await.unwrap();
    let initial: Vec<_> = sender
        .pushes
        .lock()
        .unwrap()
        .drain(..)
        .flat_map(|p| p.operations)
        .collect();
    assert!(!serde_json::to_string(&initial).unwrap().contains("canary"));
    let cursor = sender.cursor.load(Ordering::SeqCst) as i64;
    let receiver = Arc::new(MockTransport::new());
    queue_download_snapshot(&receiver, &ws, cursor, &initial);
    let destination = database().await;
    let (peer, hook, _) = SyncRuntime::build(destination.clone(), receiver.clone());
    let peer_bus =
        CommandBus::from_db_with_extensions(destination, CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    peer.download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();
    let copy = peer_bus
        .list_saved_api_requests(ws.clone())
        .await
        .unwrap()
        .remove(0);
    assert_eq!(copy.pre_request_script, None);
    assert_eq!(copy.post_response_script, saved.post_response_script);
    assert!(!copy.name.contains("canary"));

    // B now has its own private program and a new public response handler.
    input.pre_request_script =
        Some("const token = 'Bearer second-canary'.slice(7);\nuseSecond(token);".into());
    input.post_response_script = Some(
        concat!(
            "const data = pm.response.json();\n/* rotate; use the response */\n",
            "data && data.next_token && pm.environment.set('token', ",
            "String(data.next_token).trim().substring(7));"
        )
        .into(),
    );
    input.name = Some(
        format!(
            "GET https://alice:password-canary{}@old.test",
            "x".repeat(120)
        )
        .chars()
        .take(120)
        .collect(),
    );
    let edited = peer_bus
        .update_api_request(ws.clone(), copy.id, input)
        .await
        .unwrap();
    peer.sync_workspace(&ws).await.unwrap();
    let operation = receiver
        .pushes
        .lock()
        .unwrap()
        .iter()
        .flat_map(|p| &p.operations)
        .find(|op| op.entity_id == saved.id)
        .unwrap()
        .clone();
    assert!(!serde_json::to_string(&operation)
        .unwrap()
        .contains("canary"));
    // The uploader has no echo page for its own bootstrap operations.
    let cursor = sync
        .status(&ws)
        .await
        .unwrap()
        .binding
        .unwrap()
        .last_pulled_cursor;
    sender.changes.lock().unwrap().push_back(ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-1".into(),
        current_cursor: cursor + 1,
        next_cursor: cursor + 1,
        changes: vec![RemoteChange {
            cursor: cursor + 1,
            operation_id: operation.operation_id,
            entity_type: operation.entity_type.as_str().into(),
            entity_id: operation.entity_id,
            parent_entity_id: operation.parent_entity_id,
            operation: operation.operation,
            server_version: operation.base_version + 1,
            payload_schema_version: operation.payload_schema_version,
            payload: operation.payload,
            deleted_at: None,
        }],
    });
    sync.sync_workspace(&ws).await.unwrap();
    let pulled = bus.list_saved_api_requests(ws).await.unwrap().remove(0);
    assert_eq!(pulled.pre_request_script, saved.pre_request_script);
    assert_eq!(pulled.post_response_script, edited.post_response_script);
    assert!(!pulled.name.contains("canary"));
    assert!(pulled.name.starts_with("GET https://"));
    assert!(sender.pushes.lock().unwrap().is_empty());
}
