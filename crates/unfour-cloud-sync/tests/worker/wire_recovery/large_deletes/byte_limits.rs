//! Group size is bounded independently of the number of tombstones.
use super::*;

#[tokio::test]
async fn byte_limit_holds_a_whole_tree_without_blocking_an_independent_delete() {
    let db = database().await;
    let (sender, source, bus) = boot(db.clone()).await;
    let ws = bus.create_workspace("Byte limit".into()).await.unwrap().id;
    let env = bus
        .workspace_environment_create(ws.clone(), "Large".into())
        .await
        .unwrap();
    for n in 0..2 {
        bus.workspace_environment_variable_create(
            ws.clone(),
            env.id.clone(),
            variable(None, &format!("V{n}"), "ordinary", false),
        )
        .await
        .unwrap();
    }
    let other = bus
        .workspace_variable_create(ws.clone(), variable(None, "OTHER", "ordinary", false))
        .await
        .unwrap();
    source.enable(&ws).await.unwrap();
    drain(&sender);
    bus.workspace_environment_delete(ws.clone(), env.id)
        .await
        .unwrap();
    // Enlarge only the wire envelope. Each member fits 512 KiB, but the
    // three together exceed 1 MiB. No real user payload is needed.
    sqlx::query("UPDATE cloud_sync_outbox SET operation_id = operation_id || ?")
        .bind("x".repeat(360 * 1024))
        .execute(db.pool())
        .await
        .unwrap();
    bus.workspace_variable_delete(ws.clone(), other.id.clone())
        .await
        .unwrap();
    assert_eq!(
        source.sync_workspace(&ws).await,
        Err(SyncError::DeleteGroupTooLarge)
    );
    let sent = only_push(&sender);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].entity_id, other.id);
    assert_eq!(pending_deletes(&db).await.len(), 3);
}

#[tokio::test]
async fn independent_deletes_can_use_separate_requests_to_fit_the_byte_limit() {
    let db = database().await;
    let (sender, source, bus) = boot(db.clone()).await;
    let ws = bus.create_workspace("Independent".into()).await.unwrap().id;
    let mut ids = Vec::new();
    for n in 0..3 {
        let item = bus
            .workspace_variable_create(ws.clone(), variable(None, &format!("V{n}"), "value", false))
            .await
            .unwrap();
        ids.push(item.id);
    }
    source.enable(&ws).await.unwrap();
    drain(&sender);
    for id in ids {
        bus.workspace_variable_delete(ws.clone(), id).await.unwrap();
    }
    sqlx::query("UPDATE cloud_sync_outbox SET operation_id = operation_id || ?")
        .bind("x".repeat(360 * 1024))
        .execute(db.pool())
        .await
        .unwrap();
    source.sync_workspace(&ws).await.unwrap();
    assert_eq!(source.status(&ws).await.unwrap().pending_count, 0);
    let pushes = sender.pushes.lock().unwrap();
    assert_eq!(pushes.len(), 2);
    assert_eq!(pushes[0].operations.len(), 2);
    assert_eq!(pushes[1].operations.len(), 1);
}
