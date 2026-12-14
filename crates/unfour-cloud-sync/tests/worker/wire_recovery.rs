//! Replay sender-produced operations over the mock wire, including retries
//! and real page boundaries. No task or native connection is executed.
use super::support::*;
use std::collections::HashSet;
use unfour_cloud_sync::{PushOperation, SyncService};
use unfour_core::models::{SshTaskSaveInput, SshTaskStepInput};

#[path = "wire_recovery/delete_batches.rs"]
mod delete_batches;
#[path = "wire_recovery/large_deletes.rs"]
mod large_deletes;

#[tokio::test]
async fn workspace_cascade_keeps_unchanged_environment_and_its_variables() {
    workspace_cascade(false).await;
}

#[tokio::test]
async fn workspace_cascade_survives_interrupted_pull_and_file_reopen() {
    workspace_cascade(true).await;
}

async fn workspace_cascade(interrupt: bool) {
    let path = std::env::temp_dir().join(format!("unfour-delete-{}.sqlite", uuid::Uuid::new_v4()));
    let db = LocalDb::connect_path(&path).await.unwrap();
    unfour_cloud_sync_storage::migrate(db.pool()).await.unwrap();
    let (transport, service, bus) = boot(db.clone()).await;
    let ws = bus
        .create_workspace("Complete local copy".into())
        .await
        .unwrap()
        .id;
    let env = bus
        .workspace_environment_create(ws.clone(), "Target".into())
        .await
        .unwrap();
    let count = if interrupt { 200 } else { 1 };
    for n in 0..count {
        bus.workspace_environment_variable_create(
            ws.clone(),
            env.id.clone(),
            variable(None, &format!("V{n}"), "kept", false),
        )
        .await
        .unwrap();
    }
    let edit = bus
        .workspace_variable_create(ws.clone(), variable(None, "EDIT", "before", false))
        .await
        .unwrap();
    service.enable(&ws).await.unwrap();
    let initial = drain(&transport);
    let cursor = initial.len() as i64;
    assert_eq!(cursor, count + 3);
    relay(&transport, 0, initial.clone());
    service.sync_workspace(&ws).await.unwrap();
    bus.workspace_variable_update(
        ws.clone(),
        edit.id.clone(),
        variable(Some(edit.id), "EDIT", "after", false),
    )
    .await
    .unwrap();

    // Protocol 5 deleteCloudWorkspaceAggregate reuses the operation id
    // across child tombstones and writes the workspace itself last.
    let mut deletes = initial;
    deletes.sort_by_key(|op| match op.entity_type {
        SyncEntityType::WorkspaceEnvironmentVariable => 0,
        SyncEntityType::WorkspaceVariable => 1,
        SyncEntityType::WorkspaceEnvironment => 2,
        SyncEntityType::Workspace => 3,
        _ => unreachable!(),
    });
    for op in &mut deletes {
        op.operation_id = "delete-workspace".into();
        op.operation = SyncOperation::Delete;
        op.payload = None;
        op.base_version += 1;
    }
    relay(&transport, cursor, deletes);
    if interrupt {
        transport.fail_changes_on_call.store(
            transport.changes_calls.load(Ordering::SeqCst) + 2,
            Ordering::SeqCst,
        );
        assert_eq!(service.sync_workspace(&ws).await, Err(SyncError::Transport));
        let binding = service.status(&ws).await.unwrap().binding.unwrap();
        assert_eq!(binding.last_pulled_cursor, cursor + 200);
        assert_eq!(live_environment_values(&db, &ws, &env.id).await, count);
    } else {
        assert_eq!(service.sync_workspace(&ws).await, Err(SyncError::Conflict));
    }
    db.pool().close().await;
    drop((bus, service, db));
    let db = LocalDb::connect_path(&path).await.unwrap();
    let (restarted, _, _) = SyncRuntime::build(db.clone(), transport.clone());
    assert_eq!(
        restarted.sync_workspace(&ws).await,
        Err(SyncError::Conflict)
    );
    restarted
        .keep_local(&ws, SyncEntityType::Workspace, &ws)
        .await
        .unwrap();
    let paused = restarted.status(&ws).await.unwrap();
    assert_eq!(paused.binding.unwrap().state, "paused");
    assert_eq!(paused.pending_count, 1);
    assert_eq!(live_environment_values(&db, &ws, &env.id).await, count);
    assert_eq!(paused.conflict_count, count + 3);
    assert!(drain(&transport).is_empty());
    assert_eq!(restarted.enable(&ws).await, Err(SyncError::Conflict));
    restarted
        .use_remote(&ws, SyncEntityType::Workspace, &ws)
        .await
        .unwrap();
    assert_eq!(live_environment_values(&db, &ws, &env.id).await, 0);
    db.pool().close().await;
    std::fs::remove_file(&path).unwrap();
    let lock = path.with_extension("sqlite.credentials.lock");
    if lock.exists() {
        std::fs::remove_file(lock).unwrap();
    }
}

async fn live_environment_values(db: &LocalDb, ws: &str, env: &str) -> i64 {
    sqlx::query_scalar(
        "SELECT COUNT(*) FROM workspace_environment_variables v
         JOIN workspace_environments e ON e.id = v.environment_id AND e.workspace_id = v.workspace_id
         WHERE e.workspace_id = ?1 AND e.id = ?2 AND v.value = 'kept'
           AND e.deleted_at IS NULL AND v.deleted_at IS NULL"
    ).bind(ws).bind(env).fetch_one(db.pool()).await.unwrap()
}

async fn boot(db: LocalDb) -> (Arc<MockTransport>, SyncService, CommandBus) {
    let transport = Arc::new(MockTransport::new());
    *transport.created_workspace_id.lock().unwrap() = Some("cloud-1".into());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    let bus = CommandBus::from_db_with_extensions(db, CommandBusExtensions::new(vec![hook]))
        .await
        .unwrap();
    (transport, service.with_command_bus(bus.clone()), bus)
}

fn drain(transport: &MockTransport) -> Vec<PushOperation> {
    transport
        .pushes
        .lock()
        .unwrap()
        .drain(..)
        .flat_map(|r| r.operations)
        .collect()
}

fn relay(transport: &MockTransport, cursor: i64, operations: Vec<PushOperation>) {
    let cursor2 = cursor + operations.len() as i64;
    let changes = operations
        .into_iter()
        .enumerate()
        .map(|(i, op)| RemoteChange {
            cursor: cursor + i as i64 + 1,
            operation_id: op.operation_id,
            entity_type: op.entity_type.as_str().into(),
            entity_id: op.entity_id,
            parent_entity_id: op.parent_entity_id,
            operation: op.operation,
            server_version: op.base_version + 1,
            payload_schema_version: op.payload_schema_version,
            payload: op.payload,
            deleted_at: (op.operation == SyncOperation::Delete)
                .then(|| "2026-12-12T01:02:03Z".into()),
        })
        .collect::<Vec<_>>();
    for chunk in changes.chunks(200) {
        transport.changes.lock().unwrap().push_back(ChangesPage {
            protocol_version: PROTOCOL_VERSION,
            cloud_workspace_id: "cloud-1".into(),
            current_cursor: cursor2,
            next_cursor: chunk.last().unwrap().cursor,
            changes: chunk.to_vec(),
        });
    }
    transport.cursor.store(cursor2 as u64, Ordering::SeqCst);
}

fn download(transport: &MockTransport, workspace_id: &str, ops: &[PushOperation]) {
    *transport.roots.lock().unwrap() = vec![workspace_id.into()];
    let cursor = ops.len() as i64;
    transport.cursor.store(cursor as u64, Ordering::SeqCst);
    let items = ops
        .iter()
        .map(|op| SnapshotItem {
            entity_type: op.entity_type.as_str().into(),
            entity_id: op.entity_id.clone(),
            parent_entity_id: op.parent_entity_id.clone(),
            server_version: op.base_version + 1,
            payload_schema_version: op.payload_schema_version,
            payload: op.payload.clone().unwrap(),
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
async fn changes_acknowledge_lost_initial_response_and_repair_legacy_progress() {
    let db = database().await;
    let (transport, service, bus) = boot(db.clone()).await;
    let workspace_id = bus
        .create_workspace("First upload".into())
        .await
        .unwrap()
        .id;
    bus.workspace_variable_create(
        workspace_id.clone(),
        variable(None, "BASE", "example.test", false),
    )
    .await
    .unwrap();
    transport.fail_pushes.store(1, Ordering::SeqCst);
    assert_eq!(
        service.enable(&workspace_id).await,
        Err(SyncError::Transport)
    );
    let ops = drain(&transport);
    assert_eq!(ops.len(), 2);
    relay(&transport, 0, ops);
    let (restarted, _, _) = SyncRuntime::build(db.clone(), transport.clone());
    for round in 1..=2 {
        if round == 2 {
            sqlx::query("UPDATE cloud_sync_workspace_bindings SET initial_confirmed = 0, state = 'uploading'")
                .execute(db.pool()).await.unwrap();
        }
        restarted.sync_workspace(&workspace_id).await.unwrap();
        let status = restarted.status(&workspace_id).await.unwrap();
        let binding = status.binding.unwrap();
        let applied: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_attempts WHERE status='applied'")
                .fetch_one(db.pool())
                .await
                .unwrap();
        assert_eq!(binding.initial_total, applied);
        assert_eq!(binding.initial_confirmed, 2);
        assert_eq!(binding.state, "active");
    }
    assert!(drain(&transport).is_empty());
}

#[tokio::test]
async fn new_child_waits_for_parent_create_retry_but_unrelated_updates_do_not() {
    let db = database().await;
    let (transport, service, bus) = boot(db.clone()).await;
    let workspace_id = bus
        .create_workspace("Retry parent".into())
        .await
        .unwrap()
        .id;
    service.enable(&workspace_id).await.unwrap();
    let collection = bus
        .api_collection_create(workspace_id.clone(), "New collection".into())
        .await
        .unwrap();
    transport.fail_on_push_number.store(2, Ordering::SeqCst);
    assert_eq!(
        service.sync_workspace(&workspace_id).await,
        Err(SyncError::Transport)
    );
    let first = drain(&transport);
    assert_eq!(first.last().unwrap().entity_id, collection.id);
    // Keep the retry window deterministic even on slow CI workers.
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at='2099-01-01T00:00:00Z'")
        .execute(db.pool())
        .await
        .unwrap();
    let folder = bus
        .api_collection_folder_create(
            workspace_id.clone(),
            collection.id.clone(),
            None,
            "New folder".into(),
        )
        .await
        .unwrap();
    let unrelated = bus
        .workspace_variable_create(
            workspace_id.clone(),
            variable(None, "OTHER", "ready", false),
        )
        .await
        .unwrap();
    service.sync_workspace(&workspace_id).await.unwrap();
    let sent = drain(&transport);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].entity_id, unrelated.id);
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL")
        .execute(db.pool())
        .await
        .unwrap();
    service.sync_workspace(&workspace_id).await.unwrap();
    let sent = drain(&transport);
    assert_eq!(sent.len(), 2);
    assert_eq!(sent[0].entity_id, collection.id);
    assert_eq!(sent[1].entity_id, folder.id);
    assert_eq!(service.status(&workspace_id).await.unwrap().dead_count, 0);
}

async fn task_case(same_id: bool, padding: usize, split_push: bool) {
    let source_db = database().await;
    let (sender, source, source_bus) = boot(source_db.clone()).await;
    let workspace_id = source_bus
        .create_workspace("Relay task".into())
        .await
        .unwrap()
        .id;
    let steps = (0..2)
        .map(|i| SshTaskStepInput {
            id: None,
            name: format!("Step {i}"),
            step_type: "command".into(),
            position: i,
            enabled: true,
            config_version: Some(1),
            config_json: serde_json::json!({
                "command": format!("echo step{i}"),
                "workingDirectory": "",
                "timeoutSeconds": 30,
                "continueOnError": false,
            }),
        })
        .collect();
    let original = source_bus
        .save_ssh_task(SshTaskSaveInput {
            id: None,
            workspace_id: workspace_id.clone(),
            name: "Original".into(),
            description: "Unexecuted fixture".into(),
            default_connection_id: None,
            steps,
        })
        .await
        .unwrap();
    let id = original.task.id.clone();
    source.enable(&workspace_id).await.unwrap();
    let first = drain(&sender);
    let cursor = first.len() as i64;
    let target_db = database().await;
    let (receiver, target, target_bus) = boot(target_db.clone()).await;
    download(&receiver, &workspace_id, &first);
    target
        .download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();
    let renamed = target_bus
        .save_ssh_task(SshTaskSaveInput {
            id: Some(id.clone()),
            workspace_id: workspace_id.clone(),
            name: "Locally renamed".into(),
            description: original.task.description,
            default_connection_id: None,
            steps: original
                .steps
                .iter()
                .map(|service| SshTaskStepInput {
                    id: Some(service.id.clone()),
                    name: service.name.clone(),
                    step_type: service.step_type.clone(),
                    position: service.position,
                    enabled: service.enabled,
                    config_version: Some(service.config_version),
                    config_json: service.config_json.clone(),
                })
                .collect(),
        })
        .await
        .unwrap();
    assert_eq!(renamed.steps.len(), 2);
    let pending: Vec<String> = sqlx::query_scalar("SELECT entity_type FROM cloud_sync_outbox")
        .fetch_all(target_db.pool())
        .await
        .unwrap();
    assert_eq!(pending, vec!["sshTask".to_owned()]);
    if split_push {
        for n in 0..48 {
            source_bus
                .workspace_variable_create(
                    workspace_id.clone(),
                    variable(None, &format!("OTHER{n}"), "ordinary", false),
                )
                .await
                .unwrap();
        }
        sender.fail_on_push_number.store(2, Ordering::SeqCst);
    }
    source_bus
        .delete_ssh_task(workspace_id.clone(), id.clone())
        .await
        .unwrap();
    let (cursor, mut ops) = if split_push {
        assert_eq!(
            source.sync_workspace(&workspace_id).await,
            Err(SyncError::Transport)
        );
        let (committed, failed) = {
            let mut pushes = sender.pushes.lock().unwrap();
            assert_eq!(pushes.len(), 2);
            (pushes.remove(0).operations, pushes.remove(0).operations)
        };
        // Deliver only the first server transaction. The rename remains
        // pending while this device completes a separate pull-only round.
        let next = cursor + committed.len() as i64;
        relay(&receiver, cursor, committed);
        sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at='2099-01-01T00:00:00Z'")
            .execute(target_db.pool())
            .await
            .unwrap();
        target.sync_workspace(&workspace_id).await.unwrap();
        let state = target.status(&workspace_id).await.unwrap();
        assert_eq!(state.binding.unwrap().last_pulled_cursor, next);
        assert_eq!(state.pending_count, 1);
        let between = target_bus
            .get_ssh_task(workspace_id.clone(), id.clone())
            .await
            .unwrap();
        assert_eq!(
            between.steps.len(),
            2,
            "first push exposed a partial delete"
        );
        assert_eq!(next - cursor, 48);
        assert!(drain(&receiver).is_empty());

        // The unknown second Push did not commit. Reopen the runtime and
        // make only one retry due, then allow the entire group to retry.
        let (restarted, _, _) = SyncRuntime::build(source_db.clone(), sender.clone());
        sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=CASE WHEN entity_type='sshTask' THEN '2099-01-01T00:00:00Z' ELSE NULL END")
            .execute(source_db.pool()).await.unwrap();
        restarted.sync_workspace(&workspace_id).await.unwrap();
        assert!(drain(&sender).is_empty());
        sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL")
            .execute(source_db.pool())
            .await
            .unwrap();
        restarted.sync_workspace(&workspace_id).await.unwrap();
        let retry = sender.pushes.lock().unwrap().pop().unwrap().operations;
        assert!(drain(&sender).is_empty());
        assert_eq!(
            serde_json::to_value(&retry).unwrap(),
            serde_json::to_value(&failed).unwrap()
        );
        (next, retry)
    } else {
        source.sync_workspace(&workspace_id).await.unwrap();
        (cursor, drain(&sender))
    };
    let ids = ops
        .iter()
        .map(|v| v.operation_id.clone())
        .collect::<HashSet<_>>();
    assert_eq!(ops.len(), 3);
    assert_eq!(ids.len(), 3);
    if same_id {
        let root_id = ops.last().unwrap().operation_id.clone();
        for op in &mut ops {
            op.operation_id = root_id.clone();
        }
        // A step may exist only on the server. It must not generate a
        // keep-local conflict requiring a nonexistent local revision.
        let mut unknown = ops[0].clone();
        unknown.entity_id = uuid::Uuid::new_v4().to_string();
        ops.insert(0, unknown);
    }
    if padding > 0 {
        for i in 0..padding {
            source_bus
                .workspace_variable_create(
                    workspace_id.clone(),
                    variable(None, &format!("K{i}"), "demo", false),
                )
                .await
                .unwrap();
        }
        source.sync_workspace(&workspace_id).await.unwrap();
        let mut padded = drain(&sender);
        assert_eq!(padded.len(), padding);
        padded.append(&mut ops);
        ops = padded;
    }
    relay(&receiver, cursor, ops);
    let sync = target.sync_workspace(&workspace_id).await;
    assert_eq!(sync, Err(SyncError::Conflict));
    let conflicts = target.status(&workspace_id).await.unwrap().conflict_count;
    let live = || async {
        sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM ssh_task_step WHERE task_id=?1 AND deleted_at IS NULL",
        )
        .bind(&id)
        .fetch_one(target_db.pool())
        .await
        .unwrap()
    };
    let before = live().await;
    let kept = target
        .keep_local(&workspace_id, SyncEntityType::SshTask, &id)
        .await;
    let after = live().await;
    let status = target.status(&workspace_id).await.unwrap();
    let visible = target_bus
        .get_ssh_task(workspace_id.clone(), id.clone())
        .await
        .unwrap();
    assert_eq!(visible.steps.len(), after as usize);
    assert_eq!((conflicts, before, after), (3, 2, 2));
    assert_eq!(kept, Ok(()));
    assert_eq!(status.binding.unwrap().state, "active");
    let restored = drain(&receiver);
    assert_eq!(restored.len(), 3);
    assert_eq!(restored[0].entity_type, SyncEntityType::SshTask);
    assert!(restored[1..]
        .iter()
        .all(|entry| entry.entity_type == SyncEntityType::SshTaskStep));
}

#[tokio::test]
async fn task_delete_cannot_straddle_pushes_even_after_retry_and_restart() {
    task_case(false, 0, true).await;
}

#[tokio::test]
async fn sender_task_deletion_preserves_renamed_task_and_all_steps() {
    task_case(false, 0, false).await;
}

#[tokio::test]
async fn split_task_delete_preserves_steps_with_distinct_or_shared_operation_ids() {
    task_case(false, 199, false).await;
    task_case(true, 199, false).await;
}

#[tokio::test]
async fn resolution_requires_review_of_latest_remote_and_local_versions() {
    let db = database().await;
    let (transport, service, bus) = boot(db.clone()).await;
    let workspace_id = bus
        .create_workspace("Stale selection".into())
        .await
        .unwrap()
        .id;
    let v = bus
        .workspace_variable_create(
            workspace_id.clone(),
            variable(None, "CITY", "initial", false),
        )
        .await
        .unwrap();
    service.enable(&workspace_id).await.unwrap();
    let initial = drain(&transport);
    let mut op = initial
        .iter()
        .find(|o| o.entity_id == v.id)
        .unwrap()
        .clone();
    relay(&transport, 0, initial);
    service.sync_workspace(&workspace_id).await.unwrap();
    bus.workspace_variable_update(
        workspace_id.clone(),
        v.id.clone(),
        variable(Some(v.id.clone()), "CITY", "local-draft", false),
    )
    .await
    .unwrap();
    op.base_version = 1;
    op.operation_id = uuid::Uuid::new_v4().to_string();
    op.payload.as_mut().unwrap()["value"] = serde_json::json!("remote-edit");
    relay(&transport, 2, vec![op.clone()]);
    assert_eq!(
        service.sync_workspace(&workspace_id).await,
        Err(SyncError::Conflict)
    );
    let seen = service.conflicts(&workspace_id).await.unwrap().remove(0);
    assert_eq!(seen.operation, "upsert");
    assert_eq!(
        seen.remote_payload.as_ref().unwrap()["value"],
        "remote-edit"
    );
    // A later background tick receives a deletion while the conflict dialog is open.
    op.base_version = 2;
    op.operation = SyncOperation::Delete;
    op.payload = None;
    op.operation_id = uuid::Uuid::new_v4().to_string();
    relay(&transport, 3, vec![op]);
    assert_eq!(service.sync_all().await, Err(SyncError::Conflict));
    let current = service.conflicts(&workspace_id).await.unwrap().remove(0);
    assert_eq!(current.operation, "delete");
    assert_eq!(current.entity_id, seen.entity_id);
    let pre = bus
        .workspace_variables_list(workspace_id.clone())
        .await
        .unwrap();
    assert_eq!(pre[0].value, "local-draft");
    assert_eq!(
        service
            .use_remote_reviewed(&workspace_id, &seen.review)
            .await,
        Err(SyncError::ConflictChanged)
    );
    assert_eq!(
        service
            .keep_local_reviewed(&workspace_id, &seen.review)
            .await,
        Err(SyncError::ConflictChanged)
    );
    bus.workspace_variable_update(
        workspace_id.clone(),
        v.id.clone(),
        variable(Some(v.id.clone()), "CITY", "newer-local", false),
    )
    .await
    .unwrap();
    assert_eq!(
        service
            .use_remote_reviewed(&workspace_id, &current.review)
            .await,
        Err(SyncError::ConflictChanged)
    );
    let post = bus
        .workspace_variables_list(workspace_id.clone())
        .await
        .unwrap();
    assert_eq!(post[0].value, "newer-local");
    let status = service.status(&workspace_id).await.unwrap();
    assert_eq!((status.pending_count, status.conflict_count), (1, 1));
    let refreshed = service.conflicts(&workspace_id).await.unwrap().remove(0);
    service
        .use_remote_reviewed(&workspace_id, &refreshed.review)
        .await
        .unwrap();
    assert!(bus
        .workspace_variables_list(workspace_id)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn committed_cloud_delete_closes_the_interactive_simulated_session() {
    use unfour_core::models::{SshConnectInput, SshConnectionInput};
    let db = database().await;
    let (transport, service, bus) = boot(db.clone()).await;
    if bus.reserved_status()["ssh"]["transport"] != "simulated" {
        return;
    }
    let workspace_id = bus
        .create_workspace("Session cleanup".into())
        .await
        .unwrap()
        .id;
    let record = bus
        .save_ssh_connection(SshConnectionInput {
            id: None,
            workspace_id: workspace_id.clone(),
            name: "simulated".into(),
            host: "127.0.0.1".into(),
            port: Some(1),
            username: "fixture".into(),
            auth_kind: "private-key".into(),
            key_path: Some("simulated-no-key".into()),
            credential_ref: None,
            secret: None,
        })
        .await
        .unwrap();
    service.enable(&workspace_id).await.unwrap();
    let first = drain(&transport);
    let mut op = first
        .iter()
        .find(|v| v.entity_id == record.id)
        .unwrap()
        .clone();
    let cursor = first.len() as i64;
    relay(&transport, 0, first);
    service.sync_workspace(&workspace_id).await.unwrap();
    // Non-native feature build only, this session exists solely in a HashMap.
    let session = bus
        .connect_ssh_session(SshConnectInput {
            workspace_id: workspace_id.clone(),
            connection_id: record.id.clone(),
            rows: None,
            cols: None,
            secret: None,
        })
        .await
        .unwrap();
    assert_eq!(session.status, "connected");
    op.base_version = 1;
    op.operation = SyncOperation::Delete;
    op.payload = None;
    op.operation_id = uuid::Uuid::new_v4().to_string();
    relay(&transport, cursor, vec![op]);
    service.sync_workspace(&workspace_id).await.unwrap();
    let connections = bus
        .list_ssh_connections(workspace_id.clone())
        .await
        .unwrap();
    let sessions = bus.list_ssh_sessions(workspace_id.clone()).await.unwrap();
    let active = sessions.iter().filter(|v| v.status == "connected").count();
    assert!(connections.is_empty());
    assert_eq!(active, 0);
}
