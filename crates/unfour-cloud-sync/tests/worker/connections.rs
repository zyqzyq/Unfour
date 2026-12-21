//! Routine Connection synchronization: device-local material, conflicts and deletes.

use super::support::*;
use unfour_core::models::{DatabaseConnectionInput, SshConnectionInput};

#[path = "connections/failures.rs"]
mod failures;

#[tokio::test]
async fn redis_device_local_edits_preserve_pending_definition_and_uncertain_retry() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let ws = seed.list_workspaces().await.unwrap().active_workspace_id;
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&ws).await.unwrap();
    clear_pushes(&transport);
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    let mut input = unfour_command_bus::RedisConnectionInput {
        workspace_id: ws.clone(),
        id: None,
        name: "Cache".into(),
        host: "cache.example.test".into(),
        username: None,
        tls: true,
        allow_writes: None,
        ssh_connection_id: None,
        expected_ssh_revision: None,
        db_index: 0,
        port: 6379,
        expected_revision: None,
    };
    let saved = bus
        .save_redis_connection(input.clone(), None)
        .await
        .unwrap();
    input.id = Some(saved.id.clone());
    input.expected_revision = Some(saved.revision);
    let secured = bus
        .save_redis_connection(input.clone(), Some("fixture-first-password".into()))
        .await
        .unwrap();
    assert!(secured.revision > saved.revision);

    transport.fail_pushes.store(1, Ordering::SeqCst);
    assert_eq!(
        service.sync_workspace(&ws).await.unwrap_err(),
        SyncError::Transport
    );
    let uncertain = pushed_operations(&transport);
    assert_eq!(uncertain.len(), 1);
    assert_eq!(uncertain[0].entity_id, saved.id);
    let original = serde_json::to_value(&uncertain[0]).unwrap();
    let serialized = original.to_string();
    assert!(!serialized.contains("fixture-first-password"));
    assert!(!serialized.contains("credentialRef"));
    assert!(!serialized.contains("allowWrites"));

    input.expected_revision = Some(secured.revision);
    input.allow_writes = Some(true);
    let rotated = bus
        .save_redis_connection(input.clone(), Some("fixture-second-password".into()))
        .await
        .unwrap();
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL WHERE entity_id=?")
        .bind(&saved.id)
        .execute(db.pool())
        .await
        .unwrap();
    service.sync_workspace(&ws).await.unwrap();
    let attempts = pushed_operations(&transport);
    assert_eq!(attempts.len(), 2);
    assert_eq!(serde_json::to_value(&attempts[1]).unwrap(), original);

    input.expected_revision = Some(rotated.revision);
    let cleared = bus
        .save_redis_connection(input.clone(), Some(String::new()))
        .await
        .unwrap();
    input.expected_revision = Some(cleared.revision);
    input.allow_writes = Some(false);
    let readonly = bus.save_redis_connection(input, None).await.unwrap();
    assert!(!readonly.allow_writes && readonly.revision > cleared.revision);
    service.sync_workspace(&ws).await.unwrap();
    assert_eq!(pushed_operations(&transport).len(), 2);
    assert_eq!(service.status(&ws).await.unwrap().pending_count, 0);
}

#[tokio::test]
async fn redis_connection_syncs_only_portable_metadata_and_emits_tombstone() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let ws = seed.list_workspaces().await.unwrap().active_workspace_id;
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&ws).await.unwrap();
    clear_pushes(&transport);
    let bus = CommandBus::from_db_with_extensions(db, CommandBusExtensions::new(vec![hook]))
        .await
        .unwrap();
    let record = bus
        .save_redis_connection(
            unfour_command_bus::RedisConnectionInput {
                workspace_id: ws.clone(),
                id: None,
                name: "Cache".into(),
                host: "cache.example.test".into(),
                username: Some("reader".into()),
                tls: true,
                allow_writes: Some(true),
                ssh_connection_id: None,
                expected_ssh_revision: None,
                db_index: 3,
                port: 6379,
                expected_revision: None,
            },
            None,
        )
        .await
        .unwrap();
    service.sync_workspace(&ws).await.unwrap();
    let op = pushed_operations(&transport)
        .into_iter()
        .find(|op| op.entity_id == record.id)
        .unwrap();
    let payload = op.payload.unwrap();
    assert_eq!(payload["connectionType"], "redis");
    assert_eq!(
        payload["config"],
        serde_json::json!({"kind":"redis","username":"reader","tls":true,"dbIndex":3})
    );
    assert!(payload.get("credentialRef").is_none());
    bus.delete_redis_connection(ws.clone(), record.id.clone(), record.revision)
        .await
        .unwrap();
    service.sync_workspace(&ws).await.unwrap();
    assert!(pushed_operations(&transport)
        .iter()
        .any(|op| op.entity_id == record.id && op.operation == SyncOperation::Delete));
}

#[tokio::test]
async fn redis_connection_remote_pull_is_workspace_scoped_and_does_not_echo() {
    let db = database().await;
    let bus = CommandBus::from_db(db.clone()).await.unwrap();
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let transport = Arc::new(MockTransport::new());
    let (service, _, _) = SyncRuntime::build(db, transport.clone());
    service.enable(&ws).await.unwrap();
    clear_pushes(&transport);
    let binding = service.status(&ws).await.unwrap().binding.unwrap();
    let cursor = binding.last_pulled_cursor + 1;
    let mut payload = connection_payload(
        &ws,
        "remote-cache",
        "redis",
        serde_json::json!({"kind":"redisSsh","username":"reader","dbIndex":2,"tls":true,"sshConnectionId":"missing-jump"}),
    );
    payload["host"] = serde_json::json!("cache.example.test");
    payload["port"] = serde_json::json!(6380);
    transport.changes.lock().unwrap().push_back(ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: binding.cloud_workspace_id,
        current_cursor: cursor,
        next_cursor: cursor,
        changes: vec![remote_connection(
            &ws,
            cursor,
            "remote-cache-op",
            "remote-cache",
            payload,
        )],
    });
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    service.sync_workspace(&ws).await.unwrap();
    let records = bus.list_redis_connections(&ws).await.unwrap();
    let cache = records.iter().find(|c| c.id == "remote-cache").unwrap();
    assert!(!cache.allow_writes);
    assert_eq!(cache.ssh_connection_id.as_deref(), Some("missing-jump"));
    assert!(cache.ssh_connection_name.is_none());
    assert_eq!(
        unfour_redis_engine::test_connection(&cache.endpoint(), None)
            .await
            .unwrap_err()
            .code(),
        "SSH_TUNNEL_ROUTE_MISSING"
    );
    assert_eq!(
        (
            cache.workspace_id.as_str(),
            cache.db_index,
            cache.tls,
            cache.has_password
        ),
        (ws.as_str(), 2, true, false)
    );
    assert!(pushed_operations(&transport).is_empty());
}

fn ssh_input(
    workspace_id: &str,
    id: Option<String>,
    name: &str,
    auth_kind: &str,
    key_path: Option<&str>,
) -> SshConnectionInput {
    SshConnectionInput {
        id,
        workspace_id: workspace_id.into(),
        name: name.into(),
        host: "ssh.example.test".into(),
        port: Some(22),
        username: "deploy".into(),
        auth_kind: auth_kind.into(),
        key_path: key_path.map(str::to_string),
        credential_ref: None,
        secret: None,
    }
}

fn database_input(
    workspace_id: &str,
    id: Option<String>,
    name: &str,
    driver: &str,
    sqlite_path: Option<&str>,
) -> DatabaseConnectionInput {
    let sqlite = driver == "sqlite";
    DatabaseConnectionInput {
        ssh_connection_id: None,
        expected_ssh_revision: None,
        id,
        workspace_id: workspace_id.into(),
        name: name.into(),
        driver: driver.into(),
        host: (!sqlite).then(|| "db.example.test".into()),
        port: (!sqlite).then_some(5432),
        database: (!sqlite).then(|| "app".into()),
        username: (!sqlite).then(|| "app_user".into()),
        ssl_mode: (!sqlite).then(|| "require".into()),
        sqlite_path: sqlite_path.map(str::to_string),
        credential_ref: None,
        read_only: false,
    }
}

fn connection_payload(
    workspace_id: &str,
    id: &str,
    connection_type: &str,
    config: serde_json::Value,
) -> serde_json::Value {
    serde_json::json!({
        "id": id,
        "workspaceId": workspace_id,
        "connectionType": connection_type,
        "name": format!("Remote {id}"),
        "host": if connection_type == "ssh" { serde_json::json!("remote.example.test") } else { serde_json::Value::Null },
        "port": if connection_type == "ssh" { serde_json::json!(2222) } else { serde_json::Value::Null },
        "config": config,
        "createdAt": "2026-08-21T00:00:00Z",
        "updatedAt": "2026-08-21T01:00:00Z"
    })
}

fn remote_connection(
    _workspace_id: &str,
    cursor: i64,
    operation_id: &str,
    id: &str,
    payload: serde_json::Value,
) -> RemoteChange {
    RemoteChange {
        cursor,
        operation_id: operation_id.into(),
        entity_type: SyncEntityType::Connection.as_str().into(),
        entity_id: id.into(),
        parent_entity_id: None,
        operation: SyncOperation::Upsert,
        server_version: cursor,
        payload_schema_version: PAYLOAD_SCHEMA_VERSION,
        payload: Some(payload),
        deleted_at: None,
    }
}

fn pushed_operations(transport: &MockTransport) -> Vec<unfour_cloud_sync::PushOperation> {
    transport
        .pushes
        .lock()
        .unwrap()
        .iter()
        .flat_map(|request| request.operations.iter().cloned())
        .collect()
}

fn clear_pushes(transport: &MockTransport) {
    transport.pushes.lock().unwrap().clear();
}

#[tokio::test]
async fn snapshot_download_creates_connection_aggregates_without_device_material() {
    let db = database().await;
    let transport = Arc::new(MockTransport::new());
    *transport.roots.lock().unwrap() = vec!["remote-workspace".into()];
    transport.cursor.store(1, Ordering::SeqCst);
    transport.snapshots.lock().unwrap().push_back(SnapshotPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-1".into(),
        at_cursor: 1,
        current_cursor: 1,
        items: vec![
            SnapshotItem {
                entity_type: SyncEntityType::Workspace.as_str().into(),
                entity_id: "remote-workspace".into(),
                parent_entity_id: None,
                server_version: 1,
                payload_schema_version: PAYLOAD_SCHEMA_VERSION,
                payload: workspace_payload("Remote Workspace"),
            },
            SnapshotItem {
                entity_type: SyncEntityType::Connection.as_str().into(),
                entity_id: "remote-snapshot-ssh".into(),
                parent_entity_id: None,
                server_version: 1,
                payload_schema_version: PAYLOAD_SCHEMA_VERSION,
                payload: connection_payload(
                    "remote-workspace",
                    "remote-snapshot-ssh",
                    "ssh",
                    serde_json::json!({
                        "kind": "ssh", "username": "deploy", "authMethod": "private-key"
                    }),
                ),
            },
        ],
        next_page_token: None,
    });
    let (service, _, _) = SyncRuntime::build(db.clone(), transport);
    let workspace_id = service
        .download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();
    assert_eq!(workspace_id, "remote-workspace");
    let bus = CommandBus::from_db(db).await.unwrap();
    let connection = bus
        .list_ssh_connections(workspace_id)
        .await
        .unwrap()
        .into_iter()
        .find(|value| value.id == "remote-snapshot-ssh")
        .unwrap();
    assert!(connection.key_path.is_none());
    assert!(connection.credential_ref.is_none());
}

#[tokio::test]
async fn connection_conflicts_reuse_keep_local_and_use_remote_without_path_leaks() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&workspace_id).await.unwrap();
    clear_pushes(&transport);
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    let local_path = r"C:\device\conflict-key";
    let connection = bus
        .save_ssh_connection(ssh_input(
            &workspace_id,
            None,
            "Local Conflict",
            "private-key",
            Some(local_path),
        ))
        .await
        .unwrap();
    let base = service
        .status(&workspace_id)
        .await
        .unwrap()
        .binding
        .unwrap()
        .last_pulled_cursor;
    transport.changes.lock().unwrap().push_back(ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-created".into(),
        current_cursor: base + 1,
        next_cursor: base + 1,
        changes: vec![remote_connection(
            &workspace_id,
            base + 1,
            "remote-conflict-one",
            &connection.id,
            connection_payload(
                &workspace_id,
                &connection.id,
                "ssh",
                serde_json::json!({
                    "kind": "ssh", "username": "remote", "authMethod": "private-key"
                }),
            ),
        )],
    });
    transport.cursor.store((base + 1) as u64, Ordering::SeqCst);
    assert_eq!(
        service.sync_workspace(&workspace_id).await.unwrap_err(),
        SyncError::Conflict
    );
    let conflicts = service.conflicts(&workspace_id).await.unwrap();
    assert_eq!(conflicts.len(), 1);
    let encoded = serde_json::to_string(&conflicts).unwrap();
    for forbidden in [
        local_path,
        "credentialRef",
        "keyPath",
        "secret",
        "passphrase",
    ] {
        assert!(!encoded.contains(forbidden), "leaked {forbidden}");
    }

    clear_pushes(&transport);
    service
        .keep_local(&workspace_id, SyncEntityType::Connection, &connection.id)
        .await
        .unwrap();
    let kept = pushed_operations(&transport)
        .into_iter()
        .find(|operation| operation.entity_id == connection.id)
        .unwrap();
    assert_eq!(kept.entity_type, SyncEntityType::Connection);
    assert_eq!(kept.payload.as_ref().unwrap()["host"], "ssh.example.test");
    assert!(!serde_json::to_string(&kept).unwrap().contains(local_path));

    bus.save_ssh_connection(SshConnectionInput {
        id: Some(connection.id.clone()),
        workspace_id: workspace_id.clone(),
        name: "Second Local Edit".into(),
        host: "local-second.example.test".into(),
        port: Some(22),
        username: "deploy".into(),
        auth_kind: "private-key".into(),
        key_path: Some(local_path.into()),
        credential_ref: None,
        secret: None,
    })
    .await
    .unwrap();
    let cursor = base + 2;
    let mut remote = remote_connection(
        &workspace_id,
        cursor,
        "remote-conflict-two",
        &connection.id,
        connection_payload(
            &workspace_id,
            &connection.id,
            "ssh",
            serde_json::json!({
                "kind": "ssh", "username": "remote", "authMethod": "password"
            }),
        ),
    );
    remote.server_version = 3;
    transport.changes.lock().unwrap().push_back(ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-created".into(),
        current_cursor: cursor,
        next_cursor: cursor,
        changes: vec![remote],
    });
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    assert_eq!(
        service.sync_workspace(&workspace_id).await.unwrap_err(),
        SyncError::Conflict
    );
    service
        .use_remote(&workspace_id, SyncEntityType::Connection, &connection.id)
        .await
        .unwrap();
    let applied = seed
        .list_ssh_connections(workspace_id.clone())
        .await
        .unwrap()
        .into_iter()
        .find(|value| value.id == connection.id)
        .unwrap();
    assert_eq!(applied.host, "remote.example.test");
    assert_eq!(applied.auth_kind, "password");
    assert!(applied.key_path.is_none());
    let echo: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE local_workspace_id = ?1")
            .bind(workspace_id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(echo, 0);
}

#[tokio::test]
async fn local_workspace_delete_pushes_connection_tombstones_before_workspace() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace = seed.create_workspace("Local Delete".into()).await.unwrap();
    let connection = seed
        .save_database_connection(database_input(
            &workspace.id,
            None,
            "Delete First",
            "sqlite",
            Some(r"C:\device\delete.sqlite"),
        ))
        .await
        .unwrap();
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&workspace.id).await.unwrap();
    clear_pushes(&transport);
    let bus = CommandBus::from_db_with_extensions(db, CommandBusExtensions::new(vec![hook]))
        .await
        .unwrap();
    bus.delete_workspace(workspace.id.clone()).await.unwrap();
    service.sync_workspace(&workspace.id).await.unwrap();
    let operations = pushed_operations(&transport);
    let connection_index = operations
        .iter()
        .position(|operation| {
            operation.entity_type == SyncEntityType::Connection
                && operation.entity_id == connection.id
                && operation.operation == SyncOperation::Delete
        })
        .unwrap();
    let workspace_index = operations
        .iter()
        .position(|operation| {
            operation.entity_type == SyncEntityType::Workspace
                && operation.operation == SyncOperation::Delete
        })
        .unwrap();
    assert!(connection_index < workspace_index);
}

#[tokio::test]
async fn remote_connections_allow_missing_device_material_and_do_not_echo() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let transport = Arc::new(MockTransport::new());
    let (service, _, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&workspace_id).await.unwrap();
    clear_pushes(&transport);
    let base = service
        .status(&workspace_id)
        .await
        .unwrap()
        .binding
        .unwrap()
        .last_pulled_cursor;
    let changes = vec![
        remote_connection(
            &workspace_id,
            base + 1,
            "remote-private-key",
            "remote-private-key",
            connection_payload(
                &workspace_id,
                "remote-private-key",
                "ssh",
                serde_json::json!({
                    "kind": "ssh", "username": "deploy", "authMethod": "private-key"
                }),
            ),
        ),
        remote_connection(
            &workspace_id,
            base + 2,
            "remote-password",
            "remote-password",
            connection_payload(
                &workspace_id,
                "remote-password",
                "ssh",
                serde_json::json!({
                    "kind": "ssh", "username": "deploy", "authMethod": "password"
                }),
            ),
        ),
        remote_connection(
            &workspace_id,
            base + 3,
            "remote-sqlite",
            "remote-sqlite",
            connection_payload(
                &workspace_id,
                "remote-sqlite",
                "database",
                serde_json::json!({
                    "kind": "database", "driver": "sqlite", "databaseName": null,
                    "username": null, "sslMode": null, "readOnly": false
                }),
            ),
        ),
    ];
    transport.changes.lock().unwrap().push_back(ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-created".into(),
        current_cursor: base + 3,
        next_cursor: base + 3,
        changes,
    });
    transport.cursor.store((base + 3) as u64, Ordering::SeqCst);
    service.sync_workspace(&workspace_id).await.unwrap();

    let ssh_connections = seed
        .list_ssh_connections(workspace_id.clone())
        .await
        .unwrap();
    for id in ["remote-private-key", "remote-password"] {
        let connection = ssh_connections.iter().find(|value| value.id == id).unwrap();
        assert!(connection.key_path.is_none());
        assert!(connection.credential_ref.is_none());
    }
    let databases = seed
        .list_database_connections(workspace_id.clone())
        .await
        .unwrap();
    let sqlite = databases
        .iter()
        .find(|value| value.id == "remote-sqlite")
        .unwrap();
    assert!(sqlite.sqlite_path.is_none());
    assert!(sqlite.credential_ref.is_none());
    assert!(pushed_operations(&transport).is_empty());

    let repeated_cursor = base + 4;
    transport.changes.lock().unwrap().push_back(ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-created".into(),
        current_cursor: repeated_cursor,
        next_cursor: repeated_cursor,
        changes: vec![remote_connection(
            &workspace_id,
            repeated_cursor,
            "remote-private-key-repeat",
            "remote-private-key",
            connection_payload(
                &workspace_id,
                "remote-private-key",
                "ssh",
                serde_json::json!({
                    "kind": "ssh", "username": "deploy", "authMethod": "private-key"
                }),
            ),
        )],
    });
    transport
        .cursor
        .store(repeated_cursor as u64, Ordering::SeqCst);
    service.sync_workspace(&workspace_id).await.unwrap();
    let live_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM connections WHERE id = 'remote-private-key' AND deleted_at IS NULL",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(live_count, 1);
    assert!(pushed_operations(&transport).is_empty());

    let outbox_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE local_workspace_id = ?1")
            .bind(&workspace_id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(outbox_count, 0);
}

#[tokio::test]
async fn remote_apply_preserves_compatible_paths_and_core_clears_incompatible_paths() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let ssh = seed
        .save_ssh_connection(ssh_input(
            &workspace_id,
            None,
            "Local SSH",
            "private-key",
            Some(r"C:\device\preserve-key"),
        ))
        .await
        .unwrap();
    let database = seed
        .save_database_connection(database_input(
            &workspace_id,
            None,
            "Local SQLite",
            "sqlite",
            Some(r"C:\device\preserve.sqlite"),
        ))
        .await
        .unwrap();
    let transport = Arc::new(MockTransport::new());
    let (service, _, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&workspace_id).await.unwrap();
    clear_pushes(&transport);

    let mut cursor = service
        .status(&workspace_id)
        .await
        .unwrap()
        .binding
        .unwrap()
        .last_pulled_cursor;
    let apply_page = |cursor: i64, changes: Vec<RemoteChange>| ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-created".into(),
        current_cursor: cursor,
        next_cursor: cursor,
        changes,
    };
    cursor += 1;
    transport.changes.lock().unwrap().push_back(apply_page(
        cursor,
        vec![remote_connection(
            &workspace_id,
            cursor,
            "preserve-ssh",
            &ssh.id,
            connection_payload(
                &workspace_id,
                &ssh.id,
                "ssh",
                serde_json::json!({
                    "kind": "ssh", "username": "remote", "authMethod": "private-key"
                }),
            ),
        )],
    ));
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    service.sync_workspace(&workspace_id).await.unwrap();
    let preserved = seed
        .list_ssh_connections(workspace_id.clone())
        .await
        .unwrap();
    assert_eq!(
        preserved
            .iter()
            .find(|value| value.id == ssh.id)
            .unwrap()
            .key_path
            .as_deref(),
        Some(r"C:\device\preserve-key")
    );

    cursor += 1;
    let mut password_payload = connection_payload(
        &workspace_id,
        &ssh.id,
        "ssh",
        serde_json::json!({
            "kind": "ssh", "username": "remote", "authMethod": "password"
        }),
    );
    password_payload["updatedAt"] = serde_json::json!("2026-08-21T02:00:00Z");
    transport.changes.lock().unwrap().push_back(apply_page(
        cursor,
        vec![remote_connection(
            &workspace_id,
            cursor,
            "change-auth",
            &ssh.id,
            password_payload,
        )],
    ));
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    service.sync_workspace(&workspace_id).await.unwrap();
    assert!(seed
        .list_ssh_connections(workspace_id.clone())
        .await
        .unwrap()
        .iter()
        .find(|value| value.id == ssh.id)
        .unwrap()
        .key_path
        .is_none());

    cursor += 1;
    transport.changes.lock().unwrap().push_back(apply_page(
        cursor,
        vec![remote_connection(
            &workspace_id,
            cursor,
            "preserve-sqlite",
            &database.id,
            connection_payload(
                &workspace_id,
                &database.id,
                "database",
                serde_json::json!({
                    "kind": "database", "driver": "sqlite", "databaseName": null,
                    "username": null, "sslMode": null, "readOnly": true
                }),
            ),
        )],
    ));
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    service.sync_workspace(&workspace_id).await.unwrap();
    assert_eq!(
        seed.list_database_connections(workspace_id.clone())
            .await
            .unwrap()
            .iter()
            .find(|value| value.id == database.id)
            .unwrap()
            .sqlite_path
            .as_deref(),
        Some(r"C:\device\preserve.sqlite")
    );

    cursor += 1;
    transport.changes.lock().unwrap().push_back(apply_page(
        cursor,
        vec![remote_connection(
            &workspace_id,
            cursor,
            "change-driver",
            &database.id,
            connection_payload(
                &workspace_id,
                &database.id,
                "database",
                serde_json::json!({
                    "kind": "database", "driver": "postgres", "databaseName": "app",
                    "username": "remote", "sslMode": "require", "readOnly": true
                }),
            ),
        )],
    ));
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    service.sync_workspace(&workspace_id).await.unwrap();
    assert!(seed
        .list_database_connections(workspace_id)
        .await
        .unwrap()
        .iter()
        .find(|value| value.id == database.id)
        .unwrap()
        .sqlite_path
        .is_none());
}

#[tokio::test]
async fn remote_workspace_delete_cascades_connections_without_local_echo() {
    use std::{future::Future, task::Poll};
    let path = std::env::temp_dir().join(format!("unfour-pull-{}.sqlite", uuid::Uuid::new_v4()));
    let db = LocalDb::connect_path(&path).await.unwrap();
    unfour_cloud_sync_storage::migrate(db.pool()).await.unwrap();
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace = seed.create_workspace("Delete Target".into()).await.unwrap();
    let ssh = seed
        .save_ssh_connection(ssh_input(
            &workspace.id,
            None,
            "Cascade SSH",
            "private-key",
            Some(r"C:\device\cascade-key"),
        ))
        .await
        .unwrap();
    let database = seed
        .save_database_connection(database_input(
            &workspace.id,
            None,
            "Cascade SQLite",
            "sqlite",
            Some(r"C:\device\cascade.sqlite"),
        ))
        .await
        .unwrap();
    let transport = Arc::new(MockTransport::new());
    let (service, _, _) = SyncRuntime::build(db.clone(), transport.clone());
    service.enable(&workspace.id).await.unwrap();
    clear_pushes(&transport);
    let base = service
        .status(&workspace.id)
        .await
        .unwrap()
        .binding
        .unwrap()
        .last_pulled_cursor;
    let deleted_at = "2026-08-21T03:00:00Z";
    let page = ChangesPage {
        protocol_version: PROTOCOL_VERSION,
        cloud_workspace_id: "cloud-created".into(),
        current_cursor: base + 1,
        next_cursor: base + 1,
        changes: vec![RemoteChange {
            cursor: base + 1,
            operation_id: "remote-workspace-delete".into(),
            entity_type: SyncEntityType::Workspace.as_str().into(),
            entity_id: workspace.id.clone(),
            parent_entity_id: None,
            operation: SyncOperation::Delete,
            server_version: 2,
            payload_schema_version: PAYLOAD_SCHEMA_VERSION,
            payload: None,
            deleted_at: Some(deleted_at.into()),
        }],
    };
    transport.cursor.store((base + 1) as u64, Ordering::SeqCst);
    transport.changes.lock().unwrap().push_back(page.clone());

    // Pause a registered desktop batch before it loads its connection. The
    // worker can then use another checkout to apply the remote deletion.
    let input = serde_json::from_value(serde_json::json!({
        "workspaceId": workspace.id, "connectionId": database.id,
        "sql": "SELECT 1; SELECT 2;", "runId": "cloud-delete"
    }))
    .unwrap();
    let mut held = Vec::new();
    for _ in 0..db.pool().options().get_max_connections() {
        held.push(db.pool().acquire().await.unwrap());
    }
    let batch = seed.execute_database_script(input);
    tokio::pin!(batch);
    assert!(
        std::future::poll_fn(|cx| Poll::Ready(batch.as_mut().poll(cx)))
            .await
            .is_pending()
    );
    drop(held);
    assert_eq!(
        service.sync_workspace(&workspace.id).await,
        Err(SyncError::Core)
    );
    assert!(seed
        .stop_database_script(workspace.id.clone(), "cloud-delete".into())
        .unwrap());
    let result = batch.await.unwrap();
    assert!(result.stopped && result.statements.iter().all(|s| s.status == "skipped"));
    assert_eq!(
        service
            .status(&workspace.id)
            .await
            .unwrap()
            .binding
            .unwrap()
            .last_pulled_cursor,
        base
    );

    transport.changes.lock().unwrap().push_back(page);
    service.sync_workspace(&workspace.id).await.unwrap();

    for id in [ssh.id, database.id] {
        let value: String = sqlx::query_scalar("SELECT deleted_at FROM connections WHERE id = ?1")
            .bind(id)
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(value, deleted_at);
    }
    let echo: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox WHERE local_workspace_id = ?1")
            .bind(&workspace.id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(echo, 0);
    assert!(pushed_operations(&transport).is_empty());
    db.pool().close().await;
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_file(path.with_extension("sqlite.credentials.lock"));
}
