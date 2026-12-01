use super::*;

#[tokio::test]
async fn protocol_v3_upgrade_marks_existing_bindings_for_ssh_task_bootstrap() {
    let pool = test_pool().await;
    let db = unfour_local_storage::LocalDb::from_pool(pool.clone());
    db.migrate().await.expect("run core migrations");
    for migration in [
        include_str!("../../migrations/20260727120000_pro_workspace_cloud_sync_v1.sql"),
        include_str!("../../migrations/20260728100000_pro_cloud_sync_recovery_and_accounts.sql"),
        include_str!("../../migrations/20260729120000_pro_global_sync_settings.sql"),
        include_str!("../../migrations/20260813010000_pro_api_client_cloud_sync_entities.sql"),
        include_str!("../../migrations/20260817020000_pro_ssh_task_cloud_sync_entities.sql"),
    ] {
        sqlx::raw_sql(migration)
            .execute(&pool)
            .await
            .expect("apply pre-bootstrap pro migration");
    }
    sqlx::query(
        r#"INSERT INTO workspaces (
                 id, name, is_default, last_opened_at, environment_type, mcp_policy,
                 created_at, updated_at, revision
               ) VALUES ('v2-workspace', 'V2', 0, NULL, 'dev', 'auto',
                         '2026-08-18T00:00:00Z', '2026-08-18T00:00:00Z', 1)"#,
    )
    .execute(&pool)
    .await
    .expect("insert v2 workspace");
    sqlx::query(
        r#"INSERT INTO pro_workspace_sync_bindings (
                 account_id, local_workspace_id, cloud_workspace_id,
                 last_pulled_cursor, sync_enabled, state, initial_total,
                 initial_confirmed, generation, created_at, updated_at
               ) VALUES ('account-a', 'v2-workspace', 'v2-cloud', 7, 1,
                         'active', 1, 1, 3, '2026-08-18T00:00:00Z',
                         '2026-08-18T00:00:00Z')"#,
    )
    .execute(&pool)
    .await
    .expect("insert pre-bootstrap binding");

    sqlx::raw_sql(include_str!(
        "../../migrations/20260818010000_pro_ssh_task_v3_bootstrap_state.sql"
    ))
    .execute(&pool)
    .await
    .expect("apply SSH Task bootstrap migration");

    let state: String =
        sqlx::query_scalar("SELECT ssh_task_v3_bootstrap_state FROM pro_workspace_sync_bindings")
            .fetch_one(&pool)
            .await
            .expect("read upgraded binding bootstrap state");
    assert_eq!(state, "pending");
}

#[tokio::test]
async fn registry_migration_retires_versioned_bootstrap_columns() {
    let pool = test_pool().await;
    let db = unfour_local_storage::LocalDb::from_pool(pool.clone());
    db.migrate().await.expect("run core migrations");

    let v4_cutoff = 20260821055320_i64;
    for migration in cloud_sync_migrator()
        .iter()
        .filter(|migration| migration.version <= v4_cutoff)
    {
        sqlx::raw_sql(migration.sql.as_ref())
            .execute(&pool)
            .await
            .expect("apply pre-retry migrations");
        record_migration_with_checksum(
            &pool,
            migration.version,
            migration.description.as_ref(),
            migration.checksum.as_ref(),
        )
        .await;
    }

    sqlx::query(
        r#"INSERT INTO workspaces (
                 id, name, is_default, last_opened_at, environment_type, mcp_policy,
                 created_at, updated_at, revision
               ) VALUES ('completed-bootstrap-workspace', 'Completed bootstrap', 0, NULL,
                         'dev', 'auto', '2026-08-21T00:00:00Z',
                         '2026-08-21T00:00:00Z', 1)"#,
    )
    .execute(&pool)
    .await
    .expect("insert completed-bootstrap workspace");
    sqlx::query(
        r#"INSERT INTO pro_workspace_sync_bindings (
                 account_id, local_workspace_id, cloud_workspace_id, last_pulled_cursor,
                 sync_enabled, state, initial_cursor, initial_total, initial_confirmed,
                 ssh_task_v3_bootstrap_state, connection_v4_bootstrap_state, generation,
                 created_at, updated_at
               ) VALUES ('account-retry', 'completed-bootstrap-workspace',
                         'cloud-completed-bootstrap', 17, 1, 'active', 0, 1, 1,
                         'completed', 'completed', 0, '2026-08-21T00:00:00Z',
                         '2026-08-21T00:00:00Z')"#,
    )
    .execute(&pool)
    .await
    .expect("insert completed bootstrap binding");

    migrate(&pool).await.expect("run registry migration");
    let columns: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM pragma_table_info('cloud_sync_workspace_bindings')
               WHERE name IN ('api_v2_bootstrap_state', 'ssh_task_v3_bootstrap_state',
                              'connection_v4_bootstrap_state')"#,
    )
    .fetch_one(&pool)
    .await
    .expect("read retired bootstrap columns");
    assert_eq!(columns, 0);
    let workspace: (String, i64) = sqlx::query_as(
        "SELECT name, revision FROM workspaces WHERE id = 'completed-bootstrap-workspace'",
    )
    .fetch_one(&pool)
    .await
    .expect("existing business workspace survives registry migration");
    assert_eq!(workspace, ("Completed bootstrap".into(), 1));
    let binding: (String, i64, i64, String) = sqlx::query_as(
        r#"SELECT cloud_workspace_id, last_pulled_cursor, initial_confirmed, state
               FROM cloud_sync_workspace_bindings
               WHERE account_id = 'account-retry'
                 AND local_workspace_id = 'completed-bootstrap-workspace'"#,
    )
    .fetch_one(&pool)
    .await
    .expect("existing sync binding survives registry migration");
    assert_eq!(
        binding,
        ("cloud-completed-bootstrap".into(), 17, 1, "active".into())
    );

    migrate(&pool)
        .await
        .expect("rerun reconciliation retry migration");
    let columns_after_retry: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM pragma_table_info('cloud_sync_workspace_bindings')
               WHERE name IN ('api_v2_bootstrap_state', 'ssh_task_v3_bootstrap_state',
                              'connection_v4_bootstrap_state')"#,
    )
    .fetch_one(&pool)
    .await
    .expect("read idempotently retired bootstrap columns");
    assert_eq!(columns_after_retry, 0);
}
