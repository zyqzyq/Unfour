//! Let the peer upload its rename while the local delete is deferred.
use super::*;

#[tokio::test]
async fn accepting_a_cloud_rename_cannot_release_orphan_environment_deletes() {
    resolve_rename(SyncEntityType::WorkspaceEnvironment, Choice::UseRemote).await;
}

#[tokio::test]
async fn accepting_a_cloud_rename_restores_the_nested_collection() {
    resolve_rename(SyncEntityType::ApiCollection, Choice::UseRemote).await;
}

#[tokio::test]
async fn keeping_a_deferred_local_delete_commits_the_choice_once() {
    resolve_rename(SyncEntityType::WorkspaceEnvironment, Choice::KeepLocal).await;
}

#[tokio::test]
async fn a_missing_child_envelope_leaves_the_delete_and_review_intact() {
    resolve_rename(SyncEntityType::ApiCollection, Choice::MissingChild).await;
}

enum Choice {
    UseRemote,
    KeepLocal,
    MissingChild,
}

async fn resolve_rename(kind: SyncEntityType, choice: Choice) {
    let db = database().await;
    let (sender, source, bus) = boot(db.clone()).await;
    let ws = bus
        .create_workspace("Renamed peer".into())
        .await
        .unwrap()
        .id;
    let root = create_tree(&bus, &ws, kind).await;
    source.enable(&ws).await.unwrap();
    let initial = drain(&sender);
    let cursor = initial.len() as i64;
    let peer_db = database().await;
    let (receiver, target, peer) = boot(peer_db.clone()).await;
    download(&receiver, &ws, &initial);
    target
        .download_workspace("cloud-1", DownloadDecision::DownloadToNewWorkspace)
        .await
        .unwrap();
    relay(&sender, 0, initial);
    source.sync_workspace(&ws).await.unwrap();
    if kind == SyncEntityType::WorkspaceEnvironment {
        bus.workspace_environment_delete(ws.clone(), root.clone())
            .await
            .unwrap();
        peer.workspace_environment_update_metadata(ws.clone(), root.clone(), "Renamed".into(), 0)
            .await
            .unwrap();
    } else {
        bus.api_collection_delete(ws.clone(), root.clone())
            .await
            .unwrap();
        peer.api_collection_rename(ws.clone(), root.clone(), "Renamed".into())
            .await
            .unwrap();
    }
    let held = Err(SyncError::DeleteGroupTooLarge);
    assert_eq!(source.sync_workspace(&ws).await, held);
    target.sync_workspace(&ws).await.unwrap();
    let rename = only_push(&receiver);
    assert_eq!(rename.len(), 1);
    assert_eq!(rename[0].entity_id, root);
    relay(&sender, cursor, rename);
    assert_eq!(source.sync_workspace(&ws).await, Err(SyncError::Conflict));
    let conflicts = source.conflicts(&ws).await.unwrap();
    assert_eq!(conflicts.len(), 1);
    let review = &conflicts[0].review;
    if matches!(choice, Choice::MissingChild) {
        let before = pending_deletes(&db).await;
        let removed = sqlx::query(
            "DELETE FROM cloud_sync_remote_entity WHERE entity_id = (
               SELECT entity_id FROM cloud_sync_remote_entity WHERE entity_type='apiRequest' LIMIT 1
             )",
        )
        .execute(db.pool())
        .await
        .unwrap();
        assert_eq!(removed.rows_affected(), 1);
        assert_eq!(
            source.use_remote_reviewed(&ws, review).await,
            Err(SyncError::SafeReplaceUnavailable)
        );
        let (restarted, _, _) = SyncRuntime::build(db.clone(), sender.clone());
        assert_eq!(
            restarted.sync_workspace(&ws).await,
            Err(SyncError::Conflict)
        );
        assert_eq!(restarted.status(&ws).await.unwrap().conflict_count, 1);
        assert_eq!(before.len(), 201);
        assert_eq!(pending_deletes(&db).await, before);
        assert!(live_tree(&db, &root, kind).await.is_empty());
    } else if matches!(choice, Choice::KeepLocal) {
        source.keep_local_reviewed(&ws, review).await.unwrap();
        let status = source.status(&ws).await.unwrap();
        assert_eq!((status.pending_count, status.conflict_count), (201, 0));
        assert_eq!(
            status.binding.unwrap().last_error.as_deref(),
            Some("cloud_sync_delete_group_too_large")
        );
        assert_eq!(source.sync_workspace(&ws).await, held);
    } else {
        source.use_remote_reviewed(&ws, review).await.unwrap();
        let (restarted, _, _) = SyncRuntime::build(db.clone(), sender.clone());
        restarted.sync_workspace(&ws).await.unwrap();
        assert_eq!(
            drain(&sender).len(),
            0,
            "accepting the remote parent sent child deletes"
        );
        let expected = live_tree(&peer_db, &root, kind).await;
        assert_eq!(expected.len(), 201);
        assert_eq!(live_tree(&db, &root, kind).await, expected);
        let status = restarted.status(&ws).await.unwrap();
        assert_eq!((status.pending_count, status.conflict_count), (0, 0));
    }
    assert!(sender.pushes.lock().unwrap().is_empty());
}
