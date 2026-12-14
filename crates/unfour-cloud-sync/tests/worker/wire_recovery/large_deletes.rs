//! Each Push is a separate commit. A peer can finish pulling before the next one.
use super::*;

#[path = "large_deletes/parent_conflicts.rs"]
mod parent_conflicts;

#[tokio::test]
async fn large_environment_delete_preserves_every_child_on_a_renamed_peer() {
    delete_on_two_devices(SyncEntityType::WorkspaceEnvironment).await;
}

#[tokio::test]
async fn large_collection_delete_preserves_nested_requests_on_a_renamed_peer() {
    delete_on_two_devices(SyncEntityType::ApiCollection).await;
}

#[path = "large_deletes/byte_limits.rs"]
mod byte_limits;

async fn create_tree(bus: &CommandBus, ws: &str, kind: SyncEntityType) -> String {
    if kind == SyncEntityType::WorkspaceEnvironment {
        let env = bus
            .workspace_environment_create(ws.into(), "Original".into())
            .await
            .unwrap()
            .id;
        for n in 0..200 {
            bus.workspace_environment_variable_create(
                ws.into(),
                env.clone(),
                variable(None, &format!("V{n}"), "kept", false),
            )
            .await
            .unwrap();
        }
        return env;
    }
    let collection = bus
        .api_collection_create(ws.into(), "Original".into())
        .await
        .unwrap()
        .id;
    let outer = bus
        .api_collection_folder_create(ws.into(), collection.clone(), None, "Outer".into())
        .await
        .unwrap();
    let inner = bus
        .api_collection_folder_create(
            ws.into(),
            collection.clone(),
            Some(outer.id),
            "Inner".into(),
        )
        .await
        .unwrap();
    for n in 0..198 {
        let mut request = saved_api_request(ws, &collection, Some(inner.id.clone()));
        request.name = Some(format!("Request {n}"));
        bus.save_api_request(request).await.unwrap();
    }
    collection
}

// Include the live parent and the original values / nested folder links.
async fn live_tree(db: &LocalDb, root: &str, kind: SyncEntityType) -> HashSet<String> {
    let sql = if kind == SyncEntityType::WorkspaceEnvironment {
        "SELECT id FROM workspace_environments WHERE id=?1 AND name='Renamed' AND deleted_at IS NULL
         UNION ALL SELECT id FROM workspace_environment_variables
         WHERE environment_id=?1 AND value='kept' AND deleted_at IS NULL"
    } else {
        "SELECT id FROM api_collections WHERE id=?1 AND name='Renamed' AND deleted_at IS NULL
         UNION ALL SELECT id FROM api_collection_folders WHERE collection_id=?1 AND deleted_at IS NULL
         UNION ALL SELECT r.id FROM api_requests r
         JOIN api_collection_folders inner_f ON r.parent_folder_id=inner_f.id
         JOIN api_collection_folders outer_f ON inner_f.parent_folder_id=outer_f.id
         WHERE r.collection_id=?1 AND r.deleted_at IS NULL
           AND inner_f.name='Inner' AND outer_f.name='Outer'"
    };
    sqlx::query_scalar(sql)
        .bind(root)
        .fetch_all(db.pool())
        .await
        .unwrap()
        .into_iter()
        .collect()
}

fn only_push(wire: &MockTransport) -> Vec<PushOperation> {
    let mut pushes = wire.pushes.lock().unwrap();
    assert_eq!(pushes.len(), 1);
    pushes.pop().unwrap().operations
}

async fn pending_deletes(db: &LocalDb) -> Vec<(String, String, i64)> {
    sqlx::query_as(
        "SELECT operation_id, entity_id, base_version FROM cloud_sync_outbox
         WHERE operation='delete' AND status='pending' AND attempt_count=0 ORDER BY operation_id",
    )
    .fetch_all(db.pool())
    .await
    .unwrap()
}

fn pause_push(wire: &MockTransport) -> Arc<Barrier> {
    let barrier = Arc::new(Barrier::new(2));
    *wire.push_barrier.lock().unwrap() = Some(barrier.clone());
    barrier
}

async fn wait_for_push(barrier: &Barrier) {
    tokio::time::timeout(Duration::from_secs(15), barrier.wait())
        .await
        .expect("worker did not reach the next Push");
}

async fn check_staggered_retry(service: &SyncService, wire: &MockTransport) {
    // A due child must remain eligible, without waking the scheduler in a
    // tight loop while the whole group waits for the parent's later retry.
    let calls = wire.changes_calls.load(Ordering::SeqCst);
    let (stop, rx) = tokio::sync::mpsc::unbounded_channel();
    let background = tokio::spawn({
        let service = service.clone();
        async move { service.run_background(rx).await }
    });
    let next = tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            let (_, _, _, next) = service
                .repository()
                .next_scheduled_retry()
                .await
                .unwrap()
                .unwrap();
            if next.starts_with("2099") || wire.changes_calls.load(Ordering::SeqCst) >= calls + 5 {
                break next;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    drop(stop);
    background.await.unwrap();
    assert_eq!(next, "2099-01-01T00:00:00Z");
    assert!(wire.pushes.lock().unwrap().is_empty());
}

async fn delete_on_two_devices(kind: SyncEntityType) {
    let path = std::env::temp_dir().join(format!("unfour-limit-{}.sqlite", uuid::Uuid::new_v4()));
    let source_db = LocalDb::connect_path(&path).await.unwrap();
    unfour_cloud_sync_storage::migrate(source_db.pool())
        .await
        .unwrap();
    let (sender, source, bus) = boot(source_db.clone()).await;
    let ws = bus
        .create_workspace("Large delete".into())
        .await
        .unwrap()
        .id;
    let root = create_tree(&bus, &ws, kind).await;
    source.enable(&ws).await.unwrap();
    let initial = drain(&sender);
    let mut cursor = initial.len() as i64;
    let mut expected: HashSet<_> = initial
        .iter()
        .filter(|op| op.entity_id != ws)
        .map(|op| op.entity_id.clone())
        .collect();
    assert_eq!(expected.len(), 201);
    let target_db = database().await;
    let (receiver, target, peer) = boot(target_db.clone()).await;
    download(&receiver, &ws, &initial);
    target
        .download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();
    relay(&sender, 0, initial.clone());
    source.sync_workspace(&ws).await.unwrap();
    if kind == SyncEntityType::WorkspaceEnvironment {
        peer.workspace_environment_update_metadata(ws.clone(), root.clone(), "Renamed".into(), 0)
            .await
            .unwrap();
        bus.workspace_environment_delete(ws.clone(), root.clone())
            .await
            .unwrap();
    } else {
        peer.api_collection_rename(ws.clone(), root.clone(), "Renamed".into())
            .await
            .unwrap();
        bus.api_collection_delete(ws.clone(), root.clone())
            .await
            .unwrap();
    }
    // Keep only the rename pending while B performs pull-only rounds.
    let pending: Vec<String> = sqlx::query_scalar(
        "UPDATE cloud_sync_outbox SET next_attempt_at='2099-01-01T00:00:00Z' RETURNING entity_id",
    )
    .fetch_all(target_db.pool())
    .await
    .unwrap();
    assert_eq!(pending, vec![root.clone()]);
    assert_eq!(live_tree(&target_db, &root, kind).await, expected);
    let intents = pending_deletes(&source_db).await;
    assert_eq!(intents.len(), 201);

    // On the old worker this delivers 50 and 151 separately. Finish a real
    // terminal pull (including Keep Local on the root conflict) for each.
    let result = source.sync_workspace(&ws).await;
    let pushes = std::mem::take(&mut *sender.pushes.lock().unwrap());
    let mut observed = Vec::new();
    for push in pushes {
        let size = push.operations.len();
        relay(&receiver, cursor, push.operations);
        cursor += size as i64;
        match target.sync_workspace(&ws).await {
            Ok(()) => assert!(drain(&receiver).is_empty()),
            Err(SyncError::Conflict) => target.keep_local(&ws, kind, &root).await.unwrap(),
            other => panic!("unexpected peer result {other:?}"),
        }
        assert_eq!(
            target
                .status(&ws)
                .await
                .unwrap()
                .binding
                .unwrap()
                .last_pulled_cursor,
            cursor
        );
        observed.push((size, live_tree(&target_db, &root, kind).await.len() - 1));
    }
    assert!(
        observed.is_empty(),
        "(Push size, remaining children) {observed:?}"
    );
    let held = Err(SyncError::DeleteGroupTooLarge);
    assert_eq!(result, held);
    assert_eq!(source.sync_workspace(&ws).await, held);
    assert!(sender.pushes.lock().unwrap().is_empty());
    source_db.pool().close().await;
    drop((bus, source, source_db));

    let db = LocalDb::connect_path(&path).await.unwrap();
    let (sender, source, bus) = boot(db.clone()).await;
    sender.cursor.store(cursor as u64, Ordering::SeqCst);
    let status = source.status(&ws).await.unwrap();
    assert_eq!((status.pending_count, status.dead_count), (201, 0));
    assert_eq!(
        status.binding.unwrap().last_error.as_deref(),
        Some("cloud_sync_delete_group_too_large")
    );
    assert!(source
        .repository()
        .due_outbox("account-a", "cloud-1", Utc::now(), 500)
        .await
        .unwrap()
        .is_empty());

    // Force two real Push calls in one round. Stop A inside the second so
    // B finishes pulling the first transaction before the second can commit.
    for n in 0..51 {
        bus.workspace_variable_create(
            ws.clone(),
            variable(None, &format!("OTHER{n}"), "independent", false),
        )
        .await
        .unwrap();
    }
    let first = pause_push(&sender);
    let mut worker = tokio::spawn({
        let source = source.clone();
        async move { source.sync_all().await }
    });
    wait_for_push(&first).await;
    let second = pause_push(&sender);
    first.wait().await;
    wait_for_push(&second).await;
    for size in [50, 1] {
        let pushed = only_push(&sender);
        assert_eq!(pushed.len(), size);
        assert!(pushed.iter().all(|op| op.operation == SyncOperation::Upsert
            && op.entity_type == SyncEntityType::WorkspaceVariable));
        relay(&receiver, cursor, pushed.clone());
        relay(&sender, cursor, pushed);
        cursor += size as i64;
        target.sync_workspace(&ws).await.unwrap();
        assert_eq!(
            target
                .status(&ws)
                .await
                .unwrap()
                .binding
                .unwrap()
                .last_pulled_cursor,
            cursor
        );
        assert_eq!(live_tree(&target_db, &root, kind).await, expected);
        assert!(receiver.pushes.lock().unwrap().is_empty());
        assert_eq!(pending_deletes(&db).await, intents);
        if size == 50 {
            second.wait().await;
            assert_eq!((&mut worker).await.unwrap(), held);
        }
    }
    assert_eq!(source.sync_workspace(&ws).await, held);

    // Exercise the UI recovery instructions. B intentionally deletes ONE
    // leaf. A accepts that cloud deletion, leaving exactly 200 versions.
    let leaf = initial
        .iter()
        .find(|op| {
            matches!(
                op.entity_type,
                SyncEntityType::ApiRequest | SyncEntityType::WorkspaceEnvironmentVariable
            )
        })
        .unwrap();
    if kind == SyncEntityType::WorkspaceEnvironment {
        peer.workspace_environment_variable_delete(
            ws.clone(),
            root.clone(),
            leaf.entity_id.clone(),
        )
        .await
        .unwrap();
    } else {
        peer.delete_api_request(ws.clone(), leaf.entity_id.clone())
            .await
            .unwrap();
    }
    target.sync_workspace(&ws).await.unwrap();
    let single = only_push(&receiver);
    assert_eq!(single.len(), 1);
    assert_eq!(single[0].entity_id, leaf.entity_id);
    assert_eq!(single[0].operation, SyncOperation::Delete);
    relay(&sender, cursor, single.clone());
    relay(&receiver, cursor, single);
    cursor += 1;
    assert_eq!(source.sync_workspace(&ws).await, Err(SyncError::Conflict));
    let conflicts = source.conflicts(&ws).await.unwrap();
    assert_eq!(conflicts.len(), 1);
    assert_eq!(conflicts[0].entity_id, leaf.entity_id);
    source
        .use_remote_reviewed(&ws, &conflicts[0].review)
        .await
        .unwrap();
    expected.remove(&leaf.entity_id);
    assert_eq!(pending_deletes(&db).await.len(), 200);
    target.sync_workspace(&ws).await.unwrap();

    // Simulate an unknown result that did not commit. A restart and only
    // 199 due members must not publish a prefix of this boundary-sized Push.
    sender.fail_on_push_number.store(1, Ordering::SeqCst);
    assert_eq!(source.sync_workspace(&ws).await, Err(SyncError::Transport));
    let failed = only_push(&sender);
    assert_eq!(failed.len(), 200);
    assert_eq!(failed.last().unwrap().entity_id, root);
    assert!(failed
        .iter()
        .all(|op| op.operation == SyncOperation::Delete && op.base_version == 1));
    assert_eq!(source.status(&ws).await.unwrap().uncertain_count, 200);
    let (restarted, _, _) = SyncRuntime::build(db.clone(), sender.clone());
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=CASE WHEN entity_id=? THEN '2099-01-01T00:00:00Z' ELSE '2020-01-01T00:00:00Z' END")
        .bind(&root).execute(db.pool()).await.unwrap();
    check_staggered_retry(&restarted, &sender).await;
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL WHERE entity_id=?")
        .bind(&root)
        .execute(db.pool())
        .await
        .unwrap();
    restarted.sync_workspace(&ws).await.unwrap();
    let retry = only_push(&sender);
    assert_eq!(
        serde_json::to_value(&retry).unwrap(),
        serde_json::to_value(&failed).unwrap()
    );
    assert_eq!(
        restarted.status(&ws).await.unwrap().binding.unwrap().state,
        "active"
    );
    relay(&receiver, cursor, retry);
    assert_eq!(target.sync_workspace(&ws).await, Err(SyncError::Conflict));
    assert_eq!(target.status(&ws).await.unwrap().conflict_count, 200);
    assert_eq!(live_tree(&target_db, &root, kind).await, expected);
    // The first restore request never committed. Even though every member
    // has a nonzero base version, the cloud parent is still a tombstone.
    receiver.fail_on_push_number.store(1, Ordering::SeqCst);
    assert_eq!(
        target.keep_local(&ws, kind, &root).await,
        Err(SyncError::Transport)
    );
    let first_restore = only_push(&receiver);
    assert_eq!(first_restore.len(), 50);
    assert_eq!(first_restore[0].entity_id, root);
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=CASE WHEN entity_id=? THEN '2099-01-01T00:00:00Z' ELSE '2020-01-01T00:00:00Z' END")
        .bind(&root).execute(target_db.pool()).await.unwrap();
    let (resumed, _, _) = SyncRuntime::build(target_db.clone(), receiver.clone());
    check_staggered_retry(&resumed, &receiver).await;
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL WHERE entity_id=?")
        .bind(&root)
        .execute(target_db.pool())
        .await
        .unwrap();
    resumed.sync_workspace(&ws).await.unwrap();
    assert_eq!(resumed.status(&ws).await.unwrap().pending_count, 0);
    assert_eq!(live_tree(&target_db, &root, kind).await, expected);
    let restored = drain(&receiver);
    assert_eq!(
        serde_json::to_value(&restored[..50]).unwrap(),
        serde_json::to_value(&first_restore).unwrap()
    );
    assert_eq!(restored.len(), 200);
    assert_eq!(restored[0].entity_id, root);
    assert!(restored
        .iter()
        .all(|op| op.operation == SyncOperation::Upsert && op.base_version == 2));
    assert_eq!(
        restored
            .into_iter()
            .map(|op| op.entity_id)
            .collect::<HashSet<_>>(),
        expected
    );
    db.pool().close().await;
    std::fs::remove_file(&path).unwrap();
    let lock = path.with_extension("sqlite.credentials.lock");
    if lock.exists() {
        std::fs::remove_file(lock).unwrap();
    }
}
