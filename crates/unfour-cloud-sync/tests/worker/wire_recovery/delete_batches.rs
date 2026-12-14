//! Exercise the actual worker's Push boundaries, retries and conflict safety.
use super::*;

#[tokio::test]
async fn reviewed_delete_applies_to_the_same_api_objects_after_a_local_move() {
    let db = database().await;
    let (wire, service, bus) = boot(db.clone()).await;
    let ws = bus
        .create_workspace("Reviewed move".into())
        .await
        .unwrap()
        .id;
    let collection = bus
        .api_collection_create(ws.clone(), "C".into())
        .await
        .unwrap()
        .id;
    let old = bus
        .api_collection_folder_create(ws.clone(), collection.clone(), None, "A".into())
        .await
        .unwrap()
        .id;
    let new = bus
        .api_collection_folder_create(ws.clone(), collection.clone(), None, "B".into())
        .await
        .unwrap()
        .id;
    let child = bus
        .api_collection_folder_create(
            ws.clone(),
            collection.clone(),
            Some(old.clone()),
            "Nested".into(),
        )
        .await
        .unwrap()
        .id;
    let request = bus
        .save_api_request(saved_api_request(&ws, &collection, Some(old.clone())))
        .await
        .unwrap()
        .id;
    service.enable(&ws).await.unwrap();
    let initial = drain(&wire);
    let cursor = initial.len() as i64;
    relay(&wire, 0, initial.clone());
    service.sync_workspace(&ws).await.unwrap();
    bus.api_request_move(
        ws.clone(),
        request.clone(),
        Some(collection),
        Some(new.clone()),
    )
    .await
    .unwrap();
    bus.api_collection_folder_move(ws.clone(), child.clone(), Some(new.clone()))
        .await
        .unwrap();

    let mut deletes = initial
        .into_iter()
        .filter(|op| op.parent_entity_id.as_ref() == Some(&old))
        .collect::<Vec<_>>();
    assert_eq!(deletes.len(), 2);
    for op in &mut deletes {
        op.operation_id = uuid::Uuid::new_v4().to_string();
        op.operation = SyncOperation::Delete;
        op.payload = None;
        op.base_version = 1;
    }
    relay(&wire, cursor, deletes);
    assert_eq!(service.sync_workspace(&ws).await, Err(SyncError::Conflict));
    for (kind, id) in [
        (SyncEntityType::ApiRequest, request),
        (SyncEntityType::ApiFolder, child),
    ] {
        service.use_remote(&ws, kind, &id).await.unwrap();
    }
    let status = service.status(&ws).await.unwrap();
    assert_eq!((status.conflict_count, status.pending_count), (0, 0));
    let active: (i64,i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM api_collection_folders WHERE workspace_id=?1 AND deleted_at IS NULL),
          (SELECT COUNT(*) FROM api_requests WHERE workspace_id=?1 AND deleted_at IS NULL)"
    ).bind(&ws).fetch_one(db.pool()).await.unwrap();
    assert_eq!(active, (2, 0));
}

#[tokio::test]
async fn api_move_protects_a_retained_child_and_updates_a_following_delete() {
    api_move(AfterMove::DeleteOldParent).await;
    api_move(AfterMove::DeleteRequest).await;
    api_move(AfterMove::DeleteRequestLostResponse).await;
    api_move(AfterMove::MoveAgainAndDeleteIntermediate).await;
}

enum AfterMove {
    DeleteOldParent,
    DeleteRequest,
    DeleteRequestLostResponse,
    MoveAgainAndDeleteIntermediate,
}

async fn api_move(after_move: AfterMove) {
    let db = database().await;
    let (wire, service, bus) = boot(db).await;
    let ws = bus
        .create_workspace("Move before delete".into())
        .await
        .unwrap()
        .id;
    let collection = bus
        .api_collection_create(ws.clone(), "C".into())
        .await
        .unwrap()
        .id;
    let old = bus
        .api_collection_folder_create(ws.clone(), collection.clone(), None, "A".into())
        .await
        .unwrap()
        .id;
    let new = bus
        .api_collection_folder_create(ws.clone(), collection.clone(), None, "B".into())
        .await
        .unwrap()
        .id;
    let request = bus
        .save_api_request(saved_api_request(&ws, &collection, Some(old.clone())))
        .await
        .unwrap()
        .id;
    service.enable(&ws).await.unwrap();
    let initial = drain(&wire);
    let cursor = initial.len() as i64;
    relay(&wire, 0, initial);
    service.sync_workspace(&ws).await.unwrap();
    bus.api_request_move(
        ws.clone(),
        request.clone(),
        Some(collection.clone()),
        Some(new.clone()),
    )
    .await
    .unwrap();
    if matches!(after_move, AfterMove::DeleteOldParent) {
        bus.api_collection_folder_delete(ws.clone(), old.clone())
            .await
            .unwrap();
        service.sync_workspace(&ws).await.unwrap();
        let sent = wire.pushes.lock().unwrap();
        assert_eq!(sent.len(), 2);
        assert_eq!(sent[0].operations[0].entity_id, request);
        assert_eq!(sent[1].operations[0].entity_id, old);
        return;
    }

    let barrier = Arc::new(Barrier::new(2));
    *wire.push_barrier.lock().unwrap() = Some(barrier.clone());
    let lose_response = matches!(after_move, AfterMove::DeleteRequestLostResponse);
    if lose_response {
        wire.fail_on_push_number.store(1, Ordering::SeqCst);
    }
    let worker = {
        let service = service.clone();
        let id = ws.clone();
        tokio::spawn(async move { service.sync_workspace(&id).await })
    };
    tokio::time::timeout(Duration::from_secs(5), barrier.wait())
        .await
        .unwrap();
    if matches!(after_move, AfterMove::MoveAgainAndDeleteIntermediate) {
        // A -> B is still in flight. Move the request up to the collection
        // and delete B. The retained remote envelope still points at A.
        bus.api_request_move(ws.clone(), request.clone(), Some(collection.clone()), None)
            .await
            .unwrap();
        bus.api_collection_folder_delete(ws.clone(), new.clone())
            .await
            .unwrap();
        let pulling = Arc::new(Barrier::new(2));
        *wire.changes_barrier.lock().unwrap() = Some(pulling.clone());
        barrier.wait().await;
        tokio::time::timeout(Duration::from_secs(5), pulling.wait())
            .await
            .unwrap();
        let confirmed = drain(&wire);
        assert_eq!(confirmed.len(), 1);
        assert_eq!(confirmed[0].parent_entity_id.as_ref(), Some(&new));
        relay(&wire, cursor, confirmed);
        pulling.wait().await;
        worker.await.unwrap().unwrap();
        let sent = drain(&wire);
        assert_eq!(sent.len(), 2);
        assert_eq!(sent[0].entity_id, request);
        assert_eq!(sent[0].parent_entity_id.as_ref(), Some(&collection));
        assert_eq!(sent[0].base_version, 2);
        assert_eq!(sent[1].entity_id, new);
        assert_eq!(sent[1].operation, SyncOperation::Delete);
        return;
    }
    bus.delete_api_request(ws.clone(), request.clone())
        .await
        .unwrap();
    barrier.wait().await;
    let result = worker.await.unwrap();
    if lose_response {
        assert_eq!(result, Err(SyncError::Transport));
        relay(&wire, cursor, drain(&wire));
        service.sync_workspace(&ws).await.unwrap();
    } else {
        result.unwrap();
    }
    let op = drain(&wire).pop().unwrap();
    assert_eq!(op.entity_id, request);
    assert_eq!(op.operation, SyncOperation::Delete);
    assert_eq!(op.base_version, 2);
    assert_eq!(op.parent_entity_id.as_ref(), Some(&new));
}

#[tokio::test]
async fn reused_variable_keys_and_environment_names_wait_for_their_deletes() {
    let db = database().await;
    let (wire, service, bus) = boot(db.clone()).await;
    let ws = bus.create_workspace("Name reuse".into()).await.unwrap().id;
    let env = bus
        .workspace_environment_create(ws.clone(), "Target".into())
        .await
        .unwrap()
        .id;
    let stable = bus
        .workspace_environment_create(ws.clone(), "Stable".into())
        .await
        .unwrap()
        .id;
    let value = |v| variable(None, "KEY", v, false);
    let var = bus
        .workspace_variable_create(ws.clone(), value("old"))
        .await
        .unwrap();
    let ev = bus
        .workspace_environment_variable_create(ws.clone(), stable.clone(), value("old"))
        .await
        .unwrap();
    let child = bus
        .workspace_environment_variable_create(ws.clone(), env.clone(), value("old"))
        .await
        .unwrap();
    service.enable(&ws).await.unwrap();
    drain(&wire);

    bus.workspace_variable_delete(ws.clone(), var.id.clone())
        .await
        .unwrap();
    bus.workspace_environment_variable_delete(ws.clone(), stable.clone(), ev.id.clone())
        .await
        .unwrap();
    bus.workspace_environment_delete(ws.clone(), env.clone())
        .await
        .unwrap();
    let new_var = bus
        .workspace_variable_create(ws.clone(), value("new"))
        .await
        .unwrap();
    let new_ev = bus
        .workspace_environment_variable_create(ws.clone(), stable, value("new"))
        .await
        .unwrap();
    let replacement = bus
        .workspace_environment_create(ws.clone(), "TARGET".into())
        .await
        .unwrap()
        .id;
    let new_child = bus
        .workspace_environment_variable_create(ws.clone(), replacement.clone(), value("new"))
        .await
        .unwrap();
    service.sync_workspace(&ws).await.unwrap();
    let batches = wire.pushes.lock().unwrap();
    let batch_for = |id: &str| {
        batches
            .iter()
            .position(|batch| batch.operations.iter().any(|op| op.entity_id == id))
            .unwrap()
    };
    assert!(batch_for(&var.id) < batch_for(&new_var.id));
    assert!(batch_for(&ev.id) < batch_for(&new_ev.id));
    assert_eq!(batch_for(&child.id), batch_for(&env));
    assert!(batch_for(&env) < batch_for(&replacement));
    assert!(batch_for(&replacement) <= batch_for(&new_child.id));
}

#[tokio::test]
async fn large_environment_delete_reconciles_only_after_the_root_echo() {
    let count = 199;
    let db = database().await;
    let (wire, service, bus) = boot(db.clone()).await;
    let ws = bus
        .create_workspace("Large cascade".into())
        .await
        .unwrap()
        .id;
    let env = bus
        .workspace_environment_create(ws.clone(), "Many".into())
        .await
        .unwrap()
        .id;
    for n in 0..count {
        bus.workspace_environment_variable_create(
            ws.clone(),
            env.clone(),
            variable(None, &format!("E{n}"), "original", false),
        )
        .await
        .unwrap();
    }
    service.enable(&ws).await.unwrap();
    let initial = drain(&wire);
    let cursor = initial.len() as i64;
    relay(&wire, 0, initial.clone());
    service.sync_workspace(&ws).await.unwrap();

    bus.workspace_environment_delete(ws.clone(), env.clone())
        .await
        .unwrap();
    wire.fail_on_push_number.store(1, Ordering::SeqCst);
    assert_eq!(service.sync_workspace(&ws).await, Err(SyncError::Transport));
    let mut cascade = {
        let mut batches = wire.pushes.lock().unwrap();
        assert_eq!(batches.len(), 1);
        batches.pop().unwrap().operations
    };
    assert_eq!(cascade.len(), 200);
    let root = cascade.last().unwrap();
    assert_eq!(root.entity_id, env);
    assert_eq!(root.operation, SyncOperation::Delete);
    let op_id = root.operation_id.clone();
    assert_eq!(
        cascade
            .iter()
            .map(|op| &op.entity_id)
            .collect::<HashSet<_>>()
            .len(),
        count + 1
    );
    assert!(cascade
        .iter()
        .all(|op| op.base_version == 1 && op.operation == SyncOperation::Delete));
    // A concurrent child unknown to this sender is cascaded under the root
    // operation id. Its tombstone must not acknowledge the root lease.
    let mut extra = cascade[0].clone();
    extra.operation_id.clone_from(&op_id);
    extra.entity_id = "unknown-to-sender".into();
    cascade.insert(count, extra);
    // A reader that already knows the extra child must be able to keep all
    // 200 variables, even though the root arrives on the second Changes page.
    let peer_db = database().await;
    let (receiver, target, peer) = boot(peer_db.clone()).await;
    let mut snapshot = initial;
    let mut concurrent = snapshot.last().unwrap().clone();
    assert_eq!(
        concurrent.entity_type,
        SyncEntityType::WorkspaceEnvironmentVariable
    );
    concurrent.entity_id = "unknown-to-sender".into();
    concurrent.payload.as_mut().unwrap()["key"] = serde_json::json!("EXTRA");
    snapshot.push(concurrent);
    download(&receiver, &ws, &snapshot);
    target
        .download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();
    peer.workspace_environment_update_metadata(ws.clone(), env.clone(), "Renamed".into(), 0)
        .await
        .unwrap();
    relay(&receiver, snapshot.len() as i64, cascade.clone());
    assert_eq!(target.sync_workspace(&ws).await, Err(SyncError::Conflict));
    assert_eq!(target.status(&ws).await.unwrap().conflict_count, 201);
    target
        .keep_local(&ws, SyncEntityType::WorkspaceEnvironment, &env)
        .await
        .unwrap();
    let restored = drain(&receiver);
    assert_eq!(restored.len(), 201);
    assert_eq!(restored[0].payload.as_ref().unwrap()["name"], "Renamed");
    assert!(restored[1..]
        .iter()
        .all(|op| op.payload.as_ref().unwrap()["value"] == "original"));
    assert_eq!(
        restored
            .iter()
            .map(|op| &op.entity_id)
            .collect::<HashSet<_>>(),
        cascade
            .iter()
            .map(|op| &op.entity_id)
            .collect::<HashSet<_>>()
    );

    relay(&wire, cursor, cascade);
    wire.fail_changes_on_call.store(
        wire.changes_calls.load(Ordering::SeqCst) + 2,
        Ordering::SeqCst,
    );
    assert_eq!(service.sync_workspace(&ws).await, Err(SyncError::Transport));
    let status = service.status(&ws).await.unwrap();
    assert_eq!((status.pending_count, status.uncertain_count), (0, 1));
    let (restarted, _, _) = SyncRuntime::build(db.clone(), wire.clone());
    restarted.sync_workspace(&ws).await.unwrap();
    let status = restarted.status(&ws).await.unwrap();
    assert_eq!(
        (
            status.pending_count,
            status.uncertain_count,
            status.conflict_count
        ),
        (0, 0, 0)
    );
    assert!(drain(&wire).is_empty());
    let actual: i64 =
        sqlx::query_scalar("SELECT result_cursor FROM cloud_sync_attempts WHERE operation_id=?")
            .bind(op_id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(actual, cursor + count as i64 + 2);
}

#[tokio::test]
async fn coalesced_api_move_and_delete_use_the_confirmed_parent_and_per_child_versions() {
    let db = database().await;
    let (wire, service, bus) = boot(db.clone()).await;
    let ws = bus
        .create_workspace("Coalesced move".into())
        .await
        .unwrap()
        .id;
    let collection = bus
        .api_collection_create(ws.clone(), "C".into())
        .await
        .unwrap()
        .id;
    let original = bus
        .api_collection_folder_create(ws.clone(), collection.clone(), None, "A".into())
        .await
        .unwrap()
        .id;
    let target = bus
        .api_collection_folder_create(ws.clone(), collection.clone(), None, "B".into())
        .await
        .unwrap()
        .id;
    let request = bus
        .save_api_request(saved_api_request(&ws, &collection, Some(original.clone())))
        .await
        .unwrap();
    for n in 0..50 {
        bus.api_collection_folder_create(
            ws.clone(),
            collection.clone(),
            Some(target.clone()),
            format!("F{n}"),
        )
        .await
        .unwrap();
    }
    service.enable(&ws).await.unwrap();
    relay(&wire, 0, drain(&wire));
    service.sync_workspace(&ws).await.unwrap();
    bus.api_request_move(
        ws.clone(),
        request.id.clone(),
        Some(collection),
        Some(target.clone()),
    )
    .await
    .unwrap();
    bus.api_collection_folder_delete(ws.clone(), target.clone())
        .await
        .unwrap();
    service.sync_workspace(&ws).await.unwrap();
    let batches = wire.pushes.lock().unwrap();
    assert_eq!(batches.len(), 2);
    let moved = &batches[0].operations;
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0].entity_id, request.id);
    assert_eq!(moved[0].parent_entity_id.as_ref(), Some(&original));
    let tree = &batches[1].operations;
    assert_eq!(tree.len(), 51);
    assert_eq!(tree.last().unwrap().entity_id, target);
    assert!(moved
        .iter()
        .chain(tree)
        .all(|op| op.operation == SyncOperation::Delete && op.base_version == 1));
}

#[tokio::test]
async fn nested_api_deletes_wait_for_their_root_and_leave_other_groups_ready() {
    let db = database().await;
    let (wire, service, bus) = boot(db.clone()).await;
    let ws = bus
        .create_workspace("Nested deletes".into())
        .await
        .unwrap()
        .id;
    let collection = bus
        .api_collection_create(ws.clone(), "Root".into())
        .await
        .unwrap()
        .id;
    let outer = bus
        .api_collection_folder_create(ws.clone(), collection.clone(), None, "Parent".into())
        .await
        .unwrap();
    let inner = bus
        .api_collection_folder_create(
            ws.clone(),
            collection.clone(),
            Some(outer.id),
            "Child".into(),
        )
        .await
        .unwrap();
    bus.save_api_request(saved_api_request(&ws, &collection, Some(inner.id)))
        .await
        .unwrap();
    let independent = bus
        .workspace_variable_create(ws.clone(), variable(None, "OTHER", "deleted", false))
        .await
        .unwrap();
    service.enable(&ws).await.unwrap();
    let initial = drain(&wire);
    relay(&wire, 0, initial.clone());
    service.sync_workspace(&ws).await.unwrap();
    bus.api_collection_delete(ws.clone(), collection.clone())
        .await
        .unwrap();
    bus.workspace_variable_delete(ws.clone(), independent.id.clone())
        .await
        .unwrap();
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at='2099-01-01T00:00:00Z' WHERE entity_type='apiCollection'")
        .execute(db.pool()).await.unwrap();
    service.sync_workspace(&ws).await.unwrap();
    let sent = drain(&wire);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].entity_id, independent.id);
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL")
        .execute(db.pool())
        .await
        .unwrap();
    wire.fail_operation_once(&collection, "invalid_sync_entity");
    assert_eq!(service.sync_workspace(&ws).await, Err(SyncError::Permanent));
    assert_eq!(drain(&wire).len(), 4);
    let failed = service.status(&ws).await.unwrap();
    assert_eq!((failed.dead_count, failed.pending_count), (1, 3));
    // A single-entity repair would resurrect just the collection and
    // release all three child deletes. Leave it available for a group retry.
    download(&wire, &ws, &initial);
    assert_eq!(
        service
            .use_remote_dead_letter(&ws, &failed.dead_letters[0].operation_id)
            .await,
        Err(SyncError::SafeReplaceUnavailable)
    );
    let unchanged = service.status(&ws).await.unwrap();
    assert_eq!((unchanged.dead_count, unchanged.pending_count), (1, 3));
    assert!(wire.pushes.lock().unwrap().is_empty());
    let unrelated = bus
        .workspace_variable_create(ws.clone(), variable(None, "NEXT", "ready", false))
        .await
        .unwrap();
    assert_eq!(
        service.sync_workspace(&ws).await,
        Err(SyncError::DeadLetterBlocked)
    );
    let sent = drain(&wire);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].entity_id, unrelated.id);
    service
        .retry_dead_letter_current_local(&ws, &failed.dead_letters[0].operation_id)
        .await
        .unwrap();
    let repaired = service.status(&ws).await.unwrap();
    assert_eq!((repaired.dead_count, repaired.pending_count), (0, 0));
    let mut batches = wire.pushes.lock().unwrap();
    assert_eq!(batches.len(), 1);
    let sent = batches.pop().unwrap().operations;
    assert_eq!(sent.len(), 4);
    assert_eq!(sent[0].entity_type, SyncEntityType::ApiRequest);
    assert_eq!(sent[3].entity_id, collection);
}
