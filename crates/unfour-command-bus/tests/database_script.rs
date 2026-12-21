use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use unfour_command_bus::CommandBus;
use unfour_core::models::{DatabaseConnectionInput, DatabaseQueryInput, DatabaseScriptInput};
use unfour_local_storage::LocalDb;

async fn script_fixture() -> (CommandBus, LocalDb, DatabaseScriptInput, std::path::PathBuf) {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(":memory:")
                .create_if_missing(true),
        )
        .await
        .unwrap();
    let db = LocalDb::from_pool(pool);
    db.migrate().await.unwrap();
    let bus = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = bus.list_workspaces().await.unwrap().active_workspace_id;
    let path = std::env::temp_dir().join(format!(
        "unfour-script-{}.sqlite",
        unfour_core::id::new_id()
    ));
    let fixture = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&path)
                .create_if_missing(true),
        )
        .await
        .unwrap();
    fixture.close().await;
    let connection = bus
        .save_database_connection(DatabaseConnectionInput {
            ssh_connection_id: None,
            expected_ssh_revision: None,
            id: None,
            workspace_id: workspace_id.clone(),
            name: "Script test".into(),
            driver: "sqlite".into(),
            sqlite_path: Some(path.to_string_lossy().into_owned()),
            host: None,
            port: None,
            database: None,
            username: None,
            ssl_mode: None,
            credential_ref: None,
            read_only: false,
        })
        .await
        .unwrap();
    let request = DatabaseScriptInput {
        query: DatabaseQueryInput {
            workspace_id,
            connection_id: connection.id,
            sql: "CREATE TABLE repeated(n INT); SELECT 1;".into(),
            limit: Some(10),
            confirm_mutation: Some(true),
            catalog: None,
            schema: None,
            timeout_ms: None,

            enforce_read_only: false,
        },
        run_id: unfour_core::id::new_id(),
        cursor_offset: None,
        explain: false,
    };
    (bus, db, request, path)
}

#[tokio::test]
async fn deleting_a_workspace_cannot_orphan_an_active_batch() {
    use std::{future::Future, task::Poll};
    use unfour_core::domain::{
        DomainEntityKey, DomainEntityType, ExternalDelete, ExternalWorkspaceApply,
    };
    let (bus, db, request, path) = script_fixture().await;
    let workspace = request.query.workspace_id.clone();
    let sync_bus = CommandBus::from_db(db.clone()).await.unwrap();
    let remote_delete = || {
        ExternalWorkspaceApply::Delete(ExternalDelete {
            entity: DomainEntityKey::new(DomainEntityType::Workspace, &workspace, &workspace),
            deleted_at: "2026-12-20T09:00:00Z".into(),
        })
    };
    // Hold the local connection so the batch is registered but no statement has run.
    let held = db.pool().acquire().await.unwrap();
    let batch = bus.execute_database_script(request.clone());
    tokio::pin!(batch);
    assert!(
        std::future::poll_fn(|cx| Poll::Ready(batch.as_mut().poll(cx)))
            .await
            .is_pending()
    );
    drop(held);
    let error = bus.delete_workspace(workspace.clone()).await.unwrap_err();
    assert!(error.to_string().contains("SQL batch"));
    let blocked = sync_bus
        .apply_external_workspaces(vec![remote_delete()])
        .await;
    assert!(
        matches!(blocked, Err(unfour_core::AppError::Validation(message)) if message.contains("SQL batch"))
    );
    assert!(bus
        .stop_database_script(workspace.clone(), request.run_id)
        .unwrap());
    let result = batch.await.unwrap();
    assert!(result.stopped);
    assert!(result.statements.iter().all(|s| s.status == "skipped"));
    assert_eq!(
        bus.list_workspaces().await.unwrap().active_workspace_id,
        workspace
    );
    sync_bus
        .apply_external_workspaces(vec![remote_delete()])
        .await
        .unwrap();
    assert_ne!(
        bus.list_workspaces().await.unwrap().active_workspace_id,
        workspace
    );
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn script_activity_failure_does_not_hide_executed_mutations() {
    let (bus, db, request, path) = script_fixture().await;
    // Only the local activity sink fails; SQL runs against a separate test DB.
    sqlx::query("DROP TABLE activity_events")
        .execute(db.pool())
        .await
        .unwrap();
    let result = bus.execute_database_script(request.clone()).await.unwrap();
    assert!(result.statements.iter().all(|s| s.status == "success"));
    assert_eq!(result.warnings, ["database.batch.activityFailed"]);
    let repeated = bus.execute_database_script(request).await.unwrap();
    assert_eq!(repeated.statements[0].status, "failed");
    assert_eq!(repeated.statements[1].status, "skipped");
    let _ = std::fs::remove_file(path);
}
