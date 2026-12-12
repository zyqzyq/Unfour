//! Worker races that require a real SQLite file or an intervening pause.
use super::support::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_workspaces_do_not_upgrade_read_locks_or_rewrite_compatible_records() {
    let path = std::env::temp_dir().join(format!("unfour-rounds-{}.sqlite", uuid::Uuid::new_v4()));
    let db = LocalDb::connect_path(&path).await.unwrap();
    unfour_cloud_sync_storage::migrate(db.pool()).await.unwrap();
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    for i in 0..4 {
        let workspace = bus
            .create_workspace(format!("Project {i}"))
            .await
            .unwrap()
            .id;
        let cloud = format!("cloud-{i}");
        *transport.created_workspace_id.lock().unwrap() = Some(cloud.clone());
        transport.cursor.store(0, Ordering::SeqCst);
        service.enable(&workspace).await.unwrap();
        let changes = (1..=80)
            .map(|n| {
                remote_variable_change(
                    &workspace,
                    n,
                    &format!("op-{i}-{n}"),
                    &format!("v-{i}-{n}"),
                    &format!("K{n}"),
                    "fixture",
                )
            })
            .collect();
        transport.changes.lock().unwrap().push_back(ChangesPage {
            protocol_version: PROTOCOL_VERSION,
            cloud_workspace_id: cloud,
            current_cursor: 80,
            next_cursor: 80,
            changes,
        });
        service.sync_workspace(&workspace).await.unwrap();
    }
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_remote_entity")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(count, 320);
    transport.pushes.lock().unwrap().clear();
    sqlx::query("CREATE TRIGGER no_idle_updates BEFORE UPDATE ON cloud_sync_remote_entity BEGIN SELECT RAISE(ABORT,'rewrote unchanged envelope'); END")
        .execute(db.pool()).await.unwrap();
    for _ in 0..4 {
        service.sync_all().await.unwrap();
        let errors: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM cloud_sync_workspace_bindings WHERE state='error'",
        )
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert_eq!(errors, 0);
    }
    assert!(transport.pushes.lock().unwrap().is_empty());
    db.pool().close().await;
    std::fs::remove_file(&path).unwrap();
    let lock = path.with_extension("sqlite.credentials.lock");
    if lock.exists() {
        std::fs::remove_file(lock).unwrap();
    }
}

#[tokio::test]
async fn stale_worker_cannot_claim_new_edits_after_workspace_or_global_pause() {
    for global in [false, true] {
        let db = database().await;
        let transport = Arc::new(MockTransport::new());
        let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
        let bus =
            CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
                .await
                .unwrap();
        let workspace = bus.create_workspace("Pause race".into()).await.unwrap().id;
        service.enable(&workspace).await.unwrap();
        let binding = service.status(&workspace).await.unwrap().binding.unwrap();
        if global {
            service.set_global_sync_enabled(false).await.unwrap();
        } else {
            service.disable(&workspace).await.unwrap();
        }
        let row = bus
            .workspace_variable_create(
                workspace.clone(),
                variable(None, "AFTER_PAUSE", "local", false),
            )
            .await
            .unwrap();
        let repository = service.repository();
        let entries = repository
            .due_outbox("account-a", &binding.cloud_workspace_id, Utc::now(), 50)
            .await
            .unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].entity_id, row.id);
        assert_eq!(
            repository
                .mark_in_flight(&binding, &entries, "stale-worker", Utc::now())
                .await,
            Err(SyncError::AccountChanged)
        );
        let status = service.status(&workspace).await.unwrap();
        assert_eq!((status.pending_count, status.in_flight_count), (1, 0));
        let attempts: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_attempts WHERE entity_id=?1")
                .bind(row.id)
                .fetch_one(db.pool())
                .await
                .unwrap();
        assert_eq!(attempts, 0);
    }
}

#[tokio::test]
async fn pause_after_claim_rolls_back_unsent_batch_and_preserves_unknown_result() {
    let db = database().await;
    let transport = Arc::new(MockTransport::new());
    let (service, hook, _) = SyncRuntime::build(db.clone(), transport.clone());
    let bus =
        CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(vec![hook]))
            .await
            .unwrap();
    let workspace = bus.create_workspace("Claim race".into()).await.unwrap().id;
    service.enable(&workspace).await.unwrap();
    let first = bus
        .workspace_variable_create(workspace.clone(), variable(None, "UNKNOWN", "local", false))
        .await
        .unwrap();
    transport.fail_on_push_number.store(2, Ordering::SeqCst);
    assert_eq!(
        service.sync_workspace(&workspace).await,
        Err(SyncError::Transport)
    );
    transport.pushes.lock().unwrap().clear();
    sqlx::query("UPDATE cloud_sync_outbox SET next_attempt_at=NULL")
        .execute(db.pool())
        .await
        .unwrap();
    bus.workspace_variable_create(workspace.clone(), variable(None, "PENDING", "local", false))
        .await
        .unwrap();
    // Commit the pause in the lease transaction to force the narrow interval
    // between the first eligibility check and opening the transport request.
    sqlx::query(r#"CREATE TRIGGER pause_after_claim AFTER UPDATE ON cloud_sync_outbox
        WHEN NEW.status = 'in_flight'
        BEGIN
          UPDATE cloud_sync_workspace_bindings SET state='paused', sync_enabled=0, generation=generation+1
          WHERE local_workspace_id=NEW.local_workspace_id;
        END"#).execute(db.pool()).await.unwrap();
    assert_eq!(
        service.sync_workspace(&workspace).await,
        Err(SyncError::AccountChanged)
    );
    assert!(transport.pushes.lock().unwrap().is_empty());
    let status = service.status(&workspace).await.unwrap();
    assert_eq!(
        (
            status.pending_count,
            status.uncertain_count,
            status.in_flight_count
        ),
        (1, 1, 0)
    );
    let attempt: (String, i64, String) = sqlx::query_as(
         r#"SELECT attempts.status, outbox.attempt_count, outbox.last_error FROM cloud_sync_attempts AS attempts
            JOIN cloud_sync_outbox AS outbox ON attempts.operation_id=outbox.operation_id
            WHERE attempts.entity_id=?1 AND attempts.lease_owner IS NULL AND outbox.lease_owner IS NULL"#)
         .bind(first.id).fetch_one(db.pool()).await.unwrap();
    assert_eq!(attempt, ("uncertain".into(), 1, "result_unknown".into()));
    sqlx::query("DROP TRIGGER pause_after_claim")
        .execute(db.pool())
        .await
        .unwrap();
    service.enable(&workspace).await.unwrap();
    let sent = transport.pushes.lock().unwrap();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].operations.len(), 2);
}
