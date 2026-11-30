use super::*;

#[tokio::test]
async fn api_collection_sort_order_upgrade_keeps_each_workspaces_visible_name_order() {
    let db = test_db().await;
    let mut legacy = core_migrator();
    legacy.migrations = std::borrow::Cow::Owned(
        legacy
            .iter()
            .filter(|migration| migration.version < 20261130000000)
            .cloned()
            .collect(),
    );
    legacy.run(db.pool()).await.unwrap();
    seed_workspace(&db, "w1").await;
    seed_workspace(&db, "w2").await;
    sqlx::raw_sql(
        r#"
        INSERT INTO api_collections (id, workspace_id, name, created_at, updated_at, deleted_at)
        VALUES ('z','w1','Zulu','t','t',NULL), ('b','w1','alpha','t','t',NULL),
               ('a','w1','ALPHA','t','t',NULL), ('d','w1','Deleted','t','t','t'),
               ('o','w2','Other','t','t',NULL)
    "#,
    )
    .execute(db.pool())
    .await
    .unwrap();

    db.migrate().await.unwrap();
    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT id, sort_order FROM api_collections WHERE deleted_at IS NULL AND sort_order_needs_sync = 1 ORDER BY workspace_id, sort_order"
    ).fetch_all(db.pool()).await.unwrap();
    assert_eq!(
        rows,
        [
            ("a".into(), 0),
            ("b".into(), 1),
            ("z".into(), 2),
            ("o".into(), 0)
        ]
    );
}

#[tokio::test]
async fn ssh_task_recall_upgrade_preserves_legacy_history() {
    let db = test_db().await;
    let mut legacy = core_migrator();
    legacy.migrations = std::borrow::Cow::Owned(
        legacy
            .iter()
            .filter(|migration| migration.version < 20261021000000)
            .cloned()
            .collect(),
    );
    legacy.run(db.pool()).await.unwrap();
    seed_workspace(&db, "recall-workspace").await;
    sqlx::raw_sql(
        r#"
      INSERT INTO ssh_task (id, workspace_id, name, description, created_at, updated_at)
      VALUES ('task', 'recall-workspace', 'Task', '', 'created', 'updated');
      INSERT INTO ssh_task_run (id, workspace_id, task_id, status, started_at, log_path)
      VALUES ('legacy', 'recall-workspace', 'task', 'failed', 'started', 'original.log');
      INSERT INTO ssh_task_run (id, workspace_id, task_id, status, started_at, log_path)
      VALUES ('live-legacy', 'recall-workspace', 'task', 'running', 'started', 'running.log');
    "#,
    )
    .execute(db.pool())
    .await
    .unwrap();
    db.migrate().await.unwrap();
    db.migrate().await.unwrap();
    let row: (String, String, Option<String>) = sqlx::query_as(
        "SELECT status, log_path, context_json FROM ssh_task_run WHERE id = 'legacy'",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(row, ("failed".into(), "original.log".into(), None));
    let live: (String, i64) =
        sqlx::query_as("SELECT status, owner_lock FROM ssh_task_run WHERE id = 'live-legacy'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(live, ("running".into(), 0));
}

#[tokio::test]
async fn flow_tombstone_upgrade_preserves_live_data_and_repairs_deleted_workspaces() {
    let db = test_db().await;
    let mut legacy = core_migrator();
    legacy.migrations = std::borrow::Cow::Owned(
        legacy
            .iter()
            .filter(|migration| migration.version < 20261020000000)
            .cloned()
            .collect(),
    );
    legacy.run(db.pool()).await.unwrap();
    sqlx::raw_sql(
        r#"
        INSERT INTO workspaces (id,name,is_default,created_at,updated_at,deleted_at)
        VALUES ('live','Live',1,'created','updated',NULL),
               ('dead','Deleted',0,'created','deleted','deleted');
        INSERT INTO flow_definitions (id,workspace_id,revision,definition_json,updated_at)
        VALUES ('f-live','live',7,'{"id":"f-live","revision":7,"inputs":["legacy"]}','updated'),
               ('f-dead','dead',3,'{"id":"f-dead","revision":3}','updated');
        INSERT INTO flow_runs (id,workspace_id,flow_id,status,run_json,started_at,updated_at)
        VALUES ('r-live','live','f-live','succeeded','{"legacy":"history"}','now','now'),
               ('r-dead','dead','f-dead','running','{"legacy":"private-output"}','now','now');
    "#,
    )
    .execute(db.pool())
    .await
    .unwrap();
    db.migrate().await.unwrap();
    db.migrate().await.unwrap();
    let live: (i64, String, Option<String>, String) = sqlx::query_as(
        "SELECT revision,definition_json,deleted_at,updated_at FROM flow_definitions WHERE id='f-live'",
    ).fetch_one(db.pool()).await.unwrap();
    assert_eq!(
        live,
        (
            7,
            r#"{"id":"f-live","revision":7,"inputs":["legacy"]}"#.into(),
            None,
            "updated".into()
        )
    );
    let dead: (i64, i64, String, String) = sqlx::query_as(
        "SELECT revision,json_extract(definition_json,'$.revision'),deleted_at,updated_at FROM flow_definitions WHERE id='f-dead'",
    ).fetch_one(db.pool()).await.unwrap();
    assert_eq!(dead, (4, 4, "deleted".into(), "deleted".into()));
    let runs: Vec<(String, String)> = sqlx::query_as("SELECT id,run_json FROM flow_runs")
        .fetch_all(db.pool())
        .await
        .unwrap();
    assert_eq!(
        runs,
        vec![("r-live".into(), r#"{"legacy":"history"}"#.into())]
    );
}

#[tokio::test]
async fn migrate_creates_all_tables() {
    let db = test_db().await;
    db.migrate().await.expect("run migrations");

    let tables: Vec<(String,)> =
        sqlx::query_as("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
            .fetch_all(db.pool())
            .await
            .expect("list tables");
    let names: Vec<&str> = tables.iter().map(|(n,)| n.as_str()).collect();
    assert!(names.contains(&"workspaces"));
    assert!(names.contains(&"api_requests"));
    assert!(names.contains(&"api_history"));
    assert!(names.contains(&"db_query_history"));
    assert!(names.contains(&"saved_sql"));
    assert!(names.contains(&"connections"));
    assert!(names.contains(&"activity_events"));
    assert!(names.contains(&"app_settings"));
    assert!(names.contains(&"workspace_settings"));
    assert!(names.contains(&"ssh_terminal_history"));
    assert!(names.contains(&"api_collections"));
    assert!(names.contains(&"api_collection_folders"));
    assert!(names.contains(&"ssh_connections"));
    assert!(names.contains(&"database_connections"));
    assert!(names.contains(&"workspace_variables"));
    assert!(names.contains(&"workspace_environments"));
    assert!(names.contains(&"workspace_environment_variables"));
    assert!(names.contains(&"workspace_local_state"));
}

#[tokio::test]
async fn api_request_settings_migration_defaults_existing_requests_to_inherit() {
    let db = test_db().await;
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260708221117_core_initial_schema.sql"
    ))
    .execute(db.pool())
    .await
    .expect("apply initial schema");
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260728120000_core_api_request_scripts.sql"
    ))
    .execute(db.pool())
    .await
    .expect("apply request script schema");
    sqlx::raw_sql(
        r#"
        INSERT INTO workspaces (
          id, name, is_default, environment_type, mcp_policy,
          created_at, updated_at, revision, sync_status
        ) VALUES ('workspace-a', 'Workspace A', 1, 'dev', 'auto', 'now', 'now', 1, 'local');
        INSERT INTO api_collections (
          id, workspace_id, name, created_at, updated_at, revision, sync_status
        ) VALUES ('collection-a', 'workspace-a', 'Collection A', 'now', 'now', 1, 'local');
        INSERT INTO api_requests (
          id, workspace_id, name, collection_id, method, url,
          created_at, updated_at, revision, sync_status
        ) VALUES (
          'request-a', 'workspace-a', 'Legacy request', 'collection-a', 'GET',
          'https://example.test', 'now', 'now', 1, 'local'
        );
        "#,
    )
    .execute(db.pool())
    .await
    .expect("insert legacy request");

    sqlx::raw_sql(include_str!(
        "../../../migrations/20260902010000_core_api_request_settings.sql"
    ))
    .execute(db.pool())
    .await
    .expect("apply request settings migration");

    let settings_json: String =
        sqlx::query_scalar("SELECT settings_json FROM api_requests WHERE id = 'request-a'")
            .fetch_one(db.pool())
            .await
            .expect("read migrated request settings");
    assert_eq!(settings_json, r#"{"timeoutMs":null}"#);
}

#[tokio::test]
async fn workspace_variable_migration_preserves_legacy_api_environments() {
    let db = test_db().await;
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260708221117_core_initial_schema.sql"
    ))
    .execute(db.pool())
    .await
    .expect("apply legacy base schema");
    sqlx::query(
        r#"
        INSERT INTO workspaces (
          id, name, is_default, environment_type, mcp_policy,
          created_at, updated_at, revision, sync_status
        ) VALUES ('workspace-a', 'Workspace A', 1, 'dev', 'auto', 'now', 'now', 1, 'local')
        "#,
    )
    .execute(db.pool())
    .await
    .expect("insert workspace");
    sqlx::query(
        r#"
        INSERT INTO workspace_settings (
          workspace_id, layout_json, created_at, updated_at, revision, sync_status
        ) VALUES ('workspace-a', '{}', 'now', 'now', 1, 'local')
        "#,
    )
    .execute(db.pool())
    .await
    .expect("insert workspace settings");
    sqlx::query(
        r#"
        INSERT INTO api_environments (
          id, workspace_id, name, variables_json, is_active,
          created_at, updated_at, revision, sync_status
        ) VALUES (
          'environment-a', 'workspace-a', 'Development',
          '[{"key":"BASE_URL","value":"disabled duplicate","enabled":false},{"key":"BASE_URL","value":"https://legacy.example","enabled":true},{"key":"","value":"unfinished legacy value","enabled":true}]',
          1, 'created', 'updated', 3, 'pending'
        )
        "#,
    )
    .execute(db.pool())
    .await
    .expect("insert legacy environment");

    sqlx::raw_sql(include_str!(
        "../../../migrations/20260722120000_core_workspace_variables.sql"
    ))
    .execute(db.pool())
    .await
    .expect("apply workspace variable migration");
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260723091537_core_workspace_domain_cleanup.sql"
    ))
    .execute(db.pool())
    .await
    .expect("apply workspace domain cleanup migration");

    let environment: (String, String, String, i64) = sqlx::query_as(
        "SELECT id, workspace_id, name, revision FROM workspace_environments WHERE id = 'environment-a'",
    )
    .fetch_one(db.pool())
    .await
    .expect("migrated environment");
    assert_eq!(environment.0, "environment-a");
    assert_eq!(environment.1, "workspace-a");
    assert_eq!(environment.2, "Development");
    assert_eq!(environment.3, 3);

    let variable: (String, String, bool) = sqlx::query_as(
        "SELECT key, value, is_enabled FROM workspace_environment_variables WHERE environment_id = 'environment-a' AND key = 'BASE_URL'",
    )
    .fetch_one(db.pool())
    .await
    .expect("migrated variable");
    assert_eq!(variable.0, "BASE_URL");
    assert_eq!(variable.1, "https://legacy.example");
    assert!(variable.2);

    let migrated_values: Vec<(String, bool)> = sqlx::query_as(
        "SELECT value, is_enabled FROM workspace_environment_variables WHERE environment_id = 'environment-a' ORDER BY sort_order",
    )
    .fetch_all(db.pool())
    .await
    .expect("all legacy variable rows");
    assert_eq!(migrated_values.len(), 3);
    assert_eq!(
        migrated_values[0],
        ("disabled duplicate".to_string(), false)
    );
    assert_eq!(
        migrated_values[2],
        ("unfinished legacy value".to_string(), false)
    );

    let active: (Option<String>,) = sqlx::query_as(
        "SELECT active_environment_id FROM workspace_local_state WHERE workspace_id = 'workspace-a'",
    )
    .fetch_one(db.pool())
    .await
    .expect("migrated active environment");
    assert_eq!(active.0.as_deref(), Some("environment-a"));

    for table in [
        "workspace_variables",
        "workspace_environments",
        "workspace_environment_variables",
    ] {
        let columns: Vec<(i64, String, String, i64, Option<String>, i64)> =
            sqlx::query_as(&format!("PRAGMA table_info({table})"))
                .fetch_all(db.pool())
                .await
                .expect("read cleaned table columns");
        let names: Vec<&str> = columns.iter().map(|column| column.1.as_str()).collect();
        assert!(!names.contains(&"sync_status"));
        assert!(!names.contains(&"remote_id"));
    }
}

#[tokio::test]
async fn mainline_database_upgrades_ssh_task_domain_sync_columns() {
    let db = test_db().await;
    for sql in [
        include_str!("../../../migrations/20260708221117_core_initial_schema.sql"),
        include_str!("../../../migrations/20260721090000_core_ssh_tasks.sql"),
        include_str!("../../../migrations/20260722120000_core_workspace_variables.sql"),
        include_str!("../../../migrations/20260723091537_core_workspace_domain_cleanup.sql"),
        include_str!("../../../migrations/20260728120000_core_api_request_scripts.sql"),
        include_str!("../../../migrations/20260809000000_core_ssh_task_sort_order.sql"),
        include_str!("../../../migrations/20260813000000_core_ssh_command_history.sql"),
    ] {
        sqlx::raw_sql(sql)
            .execute(db.pool())
            .await
            .expect("apply current main schema");
    }

    sqlx::query(
        r#"
        INSERT INTO workspaces (
          id, name, is_default, environment_type, mcp_policy,
          created_at, updated_at, revision
        ) VALUES (
          'workspace-main', 'Main Workspace', 1, 'dev', 'auto',
          '2026-08-19T00:00:00Z', '2026-08-19T00:00:00Z', 1
        )
        "#,
    )
    .execute(db.pool())
    .await
    .expect("insert main-era workspace");
    sqlx::query(
        r#"
        INSERT INTO ssh_task (
          id, workspace_id, name, description, created_at, updated_at, sort_order
        ) VALUES (
          'task-main', 'workspace-main', 'Legacy task', '',
          '2026-08-19T00:00:00Z', '2026-08-19T00:00:00Z', 0
        )
        "#,
    )
    .execute(db.pool())
    .await
    .expect("insert main-era SSH task without revision");
    sqlx::query(
        r#"
        INSERT INTO ssh_task_step (
          id, workspace_id, task_id, name, step_type, position, enabled,
          config_version, config_json, created_at, updated_at
        ) VALUES (
          'step-main', 'workspace-main', 'task-main', 'Command 1', 'command',
          0, 1, 1, '{"command":"echo main"}',
          '2026-08-19T00:00:00Z', '2026-08-19T00:00:00Z'
        )
        "#,
    )
    .execute(db.pool())
    .await
    .expect("insert main-era SSH task step without revision");

    sqlx::raw_sql(include_str!(
        "../../../migrations/20260817000000_core_ssh_task_domain_sync.sql"
    ))
    .execute(db.pool())
    .await
    .expect("upgrade SSH task revision columns from current main");
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260817000001_core_ssh_task_step_position_paging.sql"
    ))
    .execute(db.pool())
    .await
    .expect("drop SSH task step unique position index");

    let task_revision: i64 =
        sqlx::query_scalar("SELECT revision FROM ssh_task WHERE id = 'task-main'")
            .fetch_one(db.pool())
            .await
            .expect("read upgraded task revision");
    let step_revision: i64 =
        sqlx::query_scalar("SELECT revision FROM ssh_task_step WHERE id = 'step-main'")
            .fetch_one(db.pool())
            .await
            .expect("read upgraded step revision");
    assert_eq!(task_revision, 1);
    assert_eq!(step_revision, 1);
    let active_position_index_exists: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'uq_ssh_task_step_active_position')",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert!(!active_position_index_exists);
}

#[tokio::test]
async fn migrate_ignores_foreign_pro_migration_records() {
    const PRO_MIGRATION_VERSION: i64 = 20260707130000;

    let db = test_db().await;
    db.migrate().await.expect("run core migrations");
    sqlx::query(
        r#"
        CREATE TABLE pro_sync_mappings (
          id TEXT PRIMARY KEY,
          local_entity_type TEXT NOT NULL,
          local_entity_id TEXT NOT NULL,
          remote_entity_id TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
        "#,
    )
    .execute(db.pool())
    .await
    .expect("create pro table");
    record_migration(db.pool(), PRO_MIGRATION_VERSION, "pro initial schema").await;

    db.migrate()
        .await
        .expect("base should ignore foreign pro migration records");

    assert!(table_exists(db.pool(), "workspaces").await);
    assert!(
        table_exists(db.pool(), "pro_sync_mappings").await,
        "base migration must not delete pro-owned tables"
    );
}

async fn create_migration_table(pool: &sqlx::SqlitePool) {
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS _sqlx_migrations (
          version BIGINT PRIMARY KEY,
          description TEXT NOT NULL,
          installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          success BOOLEAN NOT NULL,
          checksum BLOB NOT NULL,
          execution_time BIGINT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .expect("create sqlx migrations table");
}

async fn record_migration(pool: &sqlx::SqlitePool, version: i64, description: &str) {
    create_migration_table(pool).await;
    sqlx::query(
        r#"
        INSERT INTO _sqlx_migrations (
          version, description, success, checksum, execution_time
        )
        VALUES (?1, ?2, TRUE, ?3, 0)
        "#,
    )
    .bind(version)
    .bind(description)
    .bind(vec![0_u8])
    .execute(pool)
    .await
    .expect("record migration");
}

async fn table_exists(pool: &sqlx::SqlitePool, table_name: &str) -> bool {
    let exists: Option<(i64,)> =
        sqlx::query_as("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1")
            .bind(table_name)
            .fetch_optional(pool)
            .await
            .expect("check table");
    exists.is_some()
}

#[tokio::test]
async fn multipart_history_migration_preserves_existing_rows() {
    let db = test_db().await;
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260708221117_core_initial_schema.sql"
    ))
    .execute(db.pool())
    .await
    .unwrap();
    sqlx::raw_sql("INSERT INTO workspaces (id,name,is_default,created_at,updated_at) VALUES ('w','w',1,'now','now'); INSERT INTO api_history (id,workspace_id,method,url,request_body,created_at,updated_at) VALUES ('h','w','POST','http://example.test','legacy-body','now','now');")
        .execute(db.pool()).await.unwrap();
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260906020000_core_api_history_body_kind.sql"
    ))
    .execute(db.pool())
    .await
    .unwrap();
    let row: (String, String) =
        sqlx::query_as("SELECT request_body_kind, request_body FROM api_history WHERE id='h'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(row, ("json".into(), "legacy-body".into()));
}

#[tokio::test]
async fn migrate_rewrites_crlf_checksums_to_the_embedded_line_ending() {
    let db = test_db().await;
    db.migrate().await.expect("initial migrate");
    let original: Vec<u8> =
        sqlx::query_scalar("SELECT checksum FROM _sqlx_migrations WHERE version = 20260906020000")
            .fetch_one(db.pool())
            .await
            .expect("read checksum");
    let sql = include_str!("../../../migrations/20260906020000_core_api_history_body_kind.sql");
    let alternate = crate::line_ending_checksums::alternate_line_ending_checksum(sql)
        .expect("migration has a newline");
    assert_ne!(
        alternate, original,
        "LF and CRLF checksums must differ so the repair path is exercised"
    );
    sqlx::query("UPDATE _sqlx_migrations SET checksum = ?1 WHERE version = 20260906020000")
        .bind(&alternate)
        .execute(db.pool())
        .await
        .expect("plant opposite line-ending checksum");

    db.migrate()
        .await
        .expect("migrate after line-ending checksum drift");
    let restored: Vec<u8> =
        sqlx::query_scalar("SELECT checksum FROM _sqlx_migrations WHERE version = 20260906020000")
            .fetch_one(db.pool())
            .await
            .expect("read restored checksum");
    assert_eq!(restored, original);
}

#[tokio::test]
async fn sql_context_migration_preserves_legacy_records_and_only_infers_owned_defaults() {
    let db = test_db().await;
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260708221117_core_initial_schema.sql"
    ))
    .execute(db.pool())
    .await
    .unwrap();
    sqlx::raw_sql(r#"
        INSERT INTO workspaces (id, name, is_default, created_at, updated_at)
        VALUES ('a', 'A', 1, 'now', 'now'), ('b', 'B', 0, 'now', 'now');
        INSERT INTO connections (id, workspace_id, connection_type, name, created_at, updated_at)
        VALUES ('pg', 'a', 'database', 'PG', 'now', 'now'),
               ('mysql', 'a', 'database', 'MySQL', 'now', 'now'),
               ('blank', 'a', 'database', 'Blank', 'now', 'now'),
               ('sqlite', 'a', 'database', 'SQLite', 'now', 'now');
        INSERT INTO database_connections (connection_id, driver, database_name)
        VALUES ('pg', 'postgres', ' app '), ('mysql', 'mysql', 'analytics'),
               ('blank', 'mysql', '  '), ('sqlite', 'sqlite', 'file.db');
        INSERT INTO saved_sql (id, workspace_id, connection_id, name, sql, created_at, updated_at)
        VALUES ('pg', 'a', 'pg', 'PG', 'select 1', 'now', 'now'),
               ('mysql', 'a', 'mysql', 'MySQL', 'select 2', 'now', 'now'),
               ('blank', 'a', 'blank', 'Blank', 'select 3', 'now', 'now'),
               ('sqlite', 'a', 'sqlite', 'SQLite', 'select 4', 'now', 'now'),
               ('unbound', 'a', NULL, 'Unbound', 'select 5', 'now', 'now'),
               ('foreign', 'b', NULL, 'Foreign', 'select 6', 'now', 'now');
        INSERT INTO db_query_history (id, workspace_id, connection_id, connection_name, sql, status, created_at)
        SELECT id, workspace_id, connection_id, name, sql, 'success', created_at FROM saved_sql;
    "#).execute(db.pool()).await.unwrap();
    sqlx::raw_sql(include_str!(
        "../../../migrations/20260927000000_core_sql_execution_context.sql"
    ))
    .execute(db.pool())
    .await
    .unwrap();
    for table in ["saved_sql", "db_query_history"] {
        let rows: Vec<(String, Option<String>, Option<String>, String)> = sqlx::query_as(&format!(
            "SELECT id, catalog, schema, sql FROM {table} ORDER BY id"
        ))
        .fetch_all(db.pool())
        .await
        .unwrap();
        assert_eq!(rows.len(), 6);
        for (id, catalog, schema, sql) in rows {
            let expected = match id.as_str() {
                "pg" => Some("app"),
                "mysql" => Some("analytics"),
                _ => None,
            };
            assert_eq!(catalog.as_deref(), expected, "{table}/{id}");
            assert!(schema.is_none());
            assert!(sql.starts_with("select "));
        }
    }
}
