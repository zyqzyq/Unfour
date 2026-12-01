use super::*;

#[tokio::test]
async fn local_only_mutation_does_not_wake_the_sync_worker() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let (trigger, mut receiver) = tokio::sync::mpsc::unbounded_channel();
    let hook = Arc::new(SyncOutboxHook::new(
        Arc::new(SequenceIds::default()),
        Arc::new(FixedClock),
        Some(trigger),
    ));
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();

    let created = bus
        .workspace_variable_create(
            workspace_id.clone(),
            variable(None, "LOCAL_ONLY", "value", false),
        )
        .await
        .unwrap();

    let business: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workspace_variables WHERE workspace_id = ?1 AND id = ?2",
    )
    .bind(&workspace_id)
    .bind(&created.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    let outbox: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!((business, outbox), (1, 0));

    assert!(matches!(
        receiver.try_recv(),
        Err(tokio::sync::mpsc::error::TryRecvError::Empty)
    ));
}

#[tokio::test]
async fn global_pause_captures_outbox_without_waking_the_sync_worker() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let ids: Arc<dyn IdGenerator> = Arc::new(SequenceIds::default());
    let clock: Arc<dyn Clock> = Arc::new(FixedClock);
    let repository = SyncRepository::new(db.pool().clone());
    create_registry_binding(
        &repository,
        &db,
        "account-1",
        0,
        &workspace_id,
        "cloud-1",
        ids.as_ref(),
        clock.as_ref(),
    )
    .await
    .unwrap();
    repository
        .activate_account("account-1", 0, clock.now())
        .await
        .unwrap();
    repository
        .set_global_sync_enabled("account-1", false, clock.now())
        .await
        .unwrap();
    clear_outbox(&db).await;
    let (trigger, mut receiver) = tokio::sync::mpsc::unbounded_channel();
    let hook = Arc::new(SyncOutboxHook::new(ids, clock, Some(trigger)));
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();

    bus.workspace_variable_create(workspace_id, variable(None, "PAUSED", "value", false))
        .await
        .unwrap();

    let pending: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(pending, 1);
    assert!(matches!(
        receiver.try_recv(),
        Err(tokio::sync::mpsc::error::TryRecvError::Empty)
    ));
}

#[tokio::test]
async fn workspace_pause_captures_outbox_without_waking_the_sync_worker() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let ids: Arc<dyn IdGenerator> = Arc::new(SequenceIds::default());
    let clock: Arc<dyn Clock> = Arc::new(FixedClock);
    let repository = SyncRepository::new(db.pool().clone());
    create_registry_binding(
        &repository,
        &db,
        "account-1",
        0,
        &workspace_id,
        "cloud-1",
        ids.as_ref(),
        clock.as_ref(),
    )
    .await
    .unwrap();
    repository
        .activate_account("account-1", 0, clock.now())
        .await
        .unwrap();
    repository
        .set_global_sync_enabled("account-1", true, clock.now())
        .await
        .unwrap();
    repository
        .set_enabled("account-1", &workspace_id, false, clock.now())
        .await
        .unwrap();
    clear_outbox(&db).await;
    let (trigger, mut receiver) = tokio::sync::mpsc::unbounded_channel();
    let hook = Arc::new(SyncOutboxHook::new(ids, clock, Some(trigger)));
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();

    bus.workspace_variable_create(
        workspace_id,
        variable(None, "WORKSPACE_PAUSED", "value", false),
    )
    .await
    .unwrap();

    let pending: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(pending, 1);
    assert!(matches!(
        receiver.try_recv(),
        Err(tokio::sync::mpsc::error::TryRecvError::Empty)
    ));
}
