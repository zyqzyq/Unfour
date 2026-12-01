use super::*;

const HISTORICAL_PRO_MIGRATION_CUTOFF: i64 = 20260821120000;
const CLOUD_SYNC_RENAME_MIGRATION_VERSION: i64 = 20260827010000;
const HISTORICAL_PRO_MIGRATION_VERSIONS: [i64; 8] = [
    20260727120000,
    20260728100000,
    20260729120000,
    20260813010000,
    20260817020000,
    20260818010000,
    20260821055320,
    20260821120000,
];
const PRO_TABLES: [&str; 8] = [
    "pro_workspace_sync_bindings",
    "pro_sync_runtime_context",
    "pro_sync_outbox",
    "pro_sync_entity_state",
    "pro_sync_attempts",
    "pro_sync_snapshot_staging",
    "pro_sync_diagnostics",
    "pro_sync_account_settings",
];
const CLOUD_SYNC_TABLES: [&str; 11] = [
    "cloud_sync_workspace_bindings",
    "cloud_sync_workspace_ownership",
    "cloud_sync_runtime_context",
    "cloud_sync_outbox",
    "cloud_sync_entity_state",
    "cloud_sync_attempts",
    "cloud_sync_snapshot_staging",
    "cloud_sync_diagnostics",
    "cloud_sync_account_settings",
    "cloud_sync_account_binding_pause_reasons",
    "cloud_sync_remote_entity",
];

#[tokio::test]
async fn empty_database_migrates_to_cloud_sync_schema() {
    let pool = test_pool().await;
    migrate(&pool).await.expect("run merged migrations");

    assert!(table_exists(&pool, "workspaces").await);
    for table in CLOUD_SYNC_TABLES {
        assert!(table_exists(&pool, table).await, "missing {table}");
    }
    for table in PRO_TABLES {
        assert!(!table_exists(&pool, table).await, "stale {table}");
    }
    sqlx::query(
        "INSERT INTO cloud_sync_account_settings (account_id, updated_at) VALUES ('new-account', '2026-07-29T00:00:00Z')",
    )
    .execute(&pool)
    .await
    .expect("insert account setting with defaults");
    let enabled: bool = sqlx::query_scalar(
        "SELECT sync_enabled FROM cloud_sync_account_settings WHERE account_id = 'new-account'",
    )
    .fetch_one(&pool)
    .await
    .expect("read global sync default");
    assert!(!enabled, "global sync must default to off");

    for table in ["cloud_sync_outbox", "cloud_sync_entity_state"] {
        let schema: String =
            sqlx::query_scalar("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?1")
                .bind(table)
                .fetch_one(&pool)
                .await
                .expect("read Cloud Sync schema");
        assert!(
            schema.contains("'connection'"),
            "{table} rejects connection"
        );
        assert!(schema.contains("'sshTask'"), "{table} rejects sshTask");
        assert!(
            schema.contains("'sshTaskStep'"),
            "{table} rejects sshTaskStep"
        );
    }
    let reader_revision_column: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM pragma_table_info('cloud_sync_entity_state')
               WHERE name = 'applied_reader_revision'"#,
    )
    .fetch_one(&pool)
    .await
    .expect("inspect applied_reader_revision");
    assert_eq!(reader_revision_column, 1);
    for retired in [
        "api_v2_bootstrap_state",
        "ssh_task_v3_bootstrap_state",
        "connection_v4_bootstrap_state",
    ] {
        let count: i64 = sqlx::query_scalar(
            r#"SELECT COUNT(*) FROM pragma_table_info('cloud_sync_workspace_bindings')
                   WHERE name = ?1"#,
        )
        .bind(retired)
        .fetch_one(&pool)
        .await
        .expect("inspect retired bootstrap column");
        assert_eq!(count, 0, "{retired} must be retired");
    }
}

#[tokio::test]
async fn old_community_database_adds_cloud_sync_schema() {
    let pool = test_pool().await;
    let db = unfour_local_storage::LocalDb::from_pool(pool.clone());
    db.migrate().await.expect("create old Community database");
    assert!(table_exists(&pool, "workspaces").await);
    for table in PRO_TABLES.into_iter().chain(CLOUD_SYNC_TABLES) {
        assert!(!table_exists(&pool, table).await, "unexpected {table}");
    }

    migrate(&pool).await.expect("upgrade Community database");

    let versions = migration_versions(&pool).await;
    for version in HISTORICAL_PRO_MIGRATION_VERSIONS {
        assert!(versions.contains(&version), "missing migration {version}");
    }
    assert!(versions.contains(&CLOUD_SYNC_RENAME_MIGRATION_VERSION));
    for table in CLOUD_SYNC_TABLES {
        assert!(table_exists(&pool, table).await, "missing {table}");
    }
}

#[tokio::test]
async fn old_pro_database_renames_all_local_tables() {
    let pool = test_pool().await;
    let db = unfour_local_storage::LocalDb::from_pool(pool.clone());
    db.migrate().await.expect("run core migrations");
    apply_historical_pro_migrations(&pool).await;

    for table in PRO_TABLES {
        assert!(
            table_exists(&pool, table).await,
            "missing historical {table}"
        );
    }
    for table in CLOUD_SYNC_TABLES {
        assert!(!table_exists(&pool, table).await, "premature {table}");
    }

    migrate(&pool).await.expect("upgrade old Pro database");

    for table in PRO_TABLES {
        assert!(!table_exists(&pool, table).await, "stale {table}");
    }
    for table in CLOUD_SYNC_TABLES {
        assert!(table_exists(&pool, table).await, "missing renamed {table}");
    }
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .expect("check renamed foreign keys")
        .is_empty());
}

#[tokio::test]
async fn old_pro_mock_data_survives_table_rename_exactly() {
    let pool = test_pool().await;
    let db = unfour_local_storage::LocalDb::from_pool(pool.clone());
    db.migrate().await.expect("run core migrations");
    apply_historical_pro_migrations(&pool).await;

    sqlx::query(
        r#"INSERT INTO workspaces (
                 id, name, is_default, last_opened_at, environment_type, mcp_policy,
                 created_at, updated_at, revision
               ) VALUES ('workspace-preserved', 'Preserved', 0, NULL, 'dev', 'auto',
                         '2026-08-26T00:00:00Z', '2026-08-26T00:00:00Z', 23)"#,
    )
    .execute(&pool)
    .await
    .expect("insert workspace");
    sqlx::query(
        r#"INSERT INTO pro_sync_account_settings (account_id, sync_enabled, updated_at)
               VALUES ('account-preserved', 1, '2026-08-26T00:00:01Z')"#,
    )
    .execute(&pool)
    .await
    .expect("insert account setting");
    sqlx::query(
        r#"INSERT INTO pro_workspace_sync_bindings (
                 account_id, local_workspace_id, cloud_workspace_id, last_pulled_cursor,
                 sync_enabled, state, initial_cursor, initial_total, initial_confirmed,
                 initialization_checkpoint, ssh_task_v3_bootstrap_state,
                 connection_v4_bootstrap_state, generation, last_success_at, last_error,
                 consecutive_failure_count, created_at, updated_at
               ) VALUES (
                 'account-preserved', 'workspace-preserved', 'cloud-preserved', 987654321,
                 1, 'active', 987654000, 4, 4, 'checkpoint-preserved', 'completed',
                 'pending', 7, '2026-08-26T00:00:02Z', NULL, 0,
                 '2026-08-26T00:00:00Z', '2026-08-26T00:00:02Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert workspace sync binding");
    sqlx::query(
        r#"INSERT INTO pro_sync_outbox (
                 account_id, local_workspace_id, cloud_workspace_id, entity_type, entity_id,
                 operation_id, parent_entity_id, operation, base_version,
                 payload_schema_version, canonical_payload_json, deleted_at, content_revision,
                 status, attempt_count, next_attempt_at, lease_owner, lease_started_at,
                 lease_expires_at, last_error, created_at, updated_at
               ) VALUES (
                 'account-preserved', 'workspace-preserved', 'cloud-preserved',
                 'workspaceVariable', 'entity-preserved', 'operation-preserved',
                 'workspace-preserved', 'upsert', 17, 1, '{"key":"PRESERVED"}', NULL, 18,
                 'pending', 2, '2026-08-26T00:00:04Z', NULL, NULL, NULL, 'retryable_transport',
                 '2026-08-26T00:00:03Z', '2026-08-26T00:00:03Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert outbox operation");
    sqlx::query(
        r#"INSERT INTO pro_sync_entity_state (
                 account_id, cloud_workspace_id, entity_type, entity_id, server_version,
                 last_operation_id, sync_status, conflict_remote_payload_json,
                 conflict_remote_operation, conflict_parent_entity_id, conflict_deleted_at,
                 conflict_operation_id, updated_at
               ) VALUES (
                 'account-preserved', 'cloud-preserved', 'workspaceVariable',
                 'entity-state-preserved', 19, 'operation-state-preserved', 'synced',
                 NULL, NULL, NULL, NULL, NULL, '2026-08-26T00:00:05Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert entity state");

    let before_counts = [
        table_row_count(&pool, "pro_workspace_sync_bindings").await,
        table_row_count(&pool, "pro_sync_outbox").await,
        table_row_count(&pool, "pro_sync_entity_state").await,
        table_row_count(&pool, "pro_sync_account_settings").await,
    ];

    migrate(&pool).await.expect("rename populated Pro tables");

    let after_counts = [
        table_row_count(&pool, "cloud_sync_workspace_bindings").await,
        table_row_count(&pool, "cloud_sync_outbox").await,
        table_row_count(&pool, "cloud_sync_entity_state").await,
        table_row_count(&pool, "cloud_sync_account_settings").await,
    ];
    assert_eq!(after_counts, before_counts);
    assert_eq!(after_counts, [1, 1, 1, 1]);

    let binding: (String, String, String, i64, String, i64) = sqlx::query_as(
        r#"SELECT account_id, local_workspace_id, cloud_workspace_id,
                      last_pulled_cursor, state, generation
               FROM cloud_sync_workspace_bindings"#,
    )
    .fetch_one(&pool)
    .await
    .expect("read renamed binding");
    assert_eq!(
        binding,
        (
            "account-preserved".into(),
            "workspace-preserved".into(),
            "cloud-preserved".into(),
            987654321,
            "active".into(),
            7,
        )
    );
    let outbox: (String, String, i64, i64, i64, String, i64) = sqlx::query_as(
        r#"SELECT operation_id, entity_id, base_version, payload_schema_version,
                      content_revision, status, attempt_count
               FROM cloud_sync_outbox"#,
    )
    .fetch_one(&pool)
    .await
    .expect("read renamed outbox operation");
    assert_eq!(
        outbox,
        (
            "operation-preserved".into(),
            "entity-preserved".into(),
            17,
            1,
            18,
            "pending".into(),
            2,
        )
    );
    let state: (String, i64, Option<String>, String) = sqlx::query_as(
        r#"SELECT entity_id, server_version, last_operation_id, sync_status
               FROM cloud_sync_entity_state"#,
    )
    .fetch_one(&pool)
    .await
    .expect("read renamed entity state");
    assert_eq!(
        state,
        (
            "entity-state-preserved".into(),
            19,
            Some("operation-state-preserved".into()),
            "synced".into(),
        )
    );
    let account: (String, bool) =
        sqlx::query_as("SELECT account_id, sync_enabled FROM cloud_sync_account_settings")
            .fetch_one(&pool)
            .await
            .expect("read renamed account setting");
    assert_eq!(account, ("account-preserved".into(), true));
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .expect("check preserved foreign keys")
        .is_empty());
}

#[tokio::test]
async fn repeated_merged_migrate_is_idempotent() {
    let pool = test_pool().await;
    migrate(&pool).await.expect("first migrate");
    let versions_before = migration_versions(&pool).await;

    migrate(&pool).await.expect("second migrate");
    migrate(&pool).await.expect("third migrate");

    assert_eq!(migration_versions(&pool).await, versions_before);
    for table in CLOUD_SYNC_TABLES {
        assert!(table_exists(&pool, table).await, "missing {table}");
    }
}

async fn apply_historical_pro_migrations(pool: &SqlitePool) {
    apply_cloud_sync_migrations_through(pool, HISTORICAL_PRO_MIGRATION_CUTOFF).await;
}

async fn migration_versions(pool: &SqlitePool) -> Vec<i64> {
    sqlx::query_as::<_, (i64,)>("SELECT version FROM _sqlx_migrations ORDER BY version")
        .fetch_all(pool)
        .await
        .expect("list migrations")
        .into_iter()
        .map(|(version,)| version)
        .collect()
}

async fn table_exists(pool: &SqlitePool, table_name: &str) -> bool {
    let exists: Option<(i64,)> =
        sqlx::query_as("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1")
            .bind(table_name)
            .fetch_optional(pool)
            .await
            .expect("check table");
    exists.is_some()
}

async fn table_row_count(pool: &SqlitePool, table_name: &str) -> i64 {
    let sql = format!("SELECT COUNT(*) FROM {table_name}");
    sqlx::query_scalar(&sql)
        .fetch_one(pool)
        .await
        .unwrap_or_else(|error| panic!("count {table_name}: {error}"))
}
