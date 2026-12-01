use super::*;

#[tokio::test]
async fn protocol_v3_to_v4_migration_preserves_real_sync_state() {
    let pool = test_pool().await;
    let db = unfour_local_storage::LocalDb::from_pool(pool.clone());
    db.migrate().await.expect("run core migrations");

    let v3_cutoff = 20260818010000_i64;
    for migration in cloud_sync_migrator()
        .iter()
        .filter(|migration| migration.version <= v3_cutoff)
    {
        sqlx::raw_sql(migration.sql.as_ref())
            .execute(&pool)
            .await
            .expect("apply v3 migration");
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
               ) VALUES ('v3-retained-workspace', 'V3 retained', 0, NULL, 'dev', 'auto',
                         '2026-08-20T00:00:00Z', '2026-08-20T00:00:00Z', 3)"#,
    )
    .execute(&pool)
    .await
    .expect("insert v3 workspace");
    sqlx::query(
        r#"INSERT INTO pro_sync_account_settings (account_id, sync_enabled, updated_at)
               VALUES ('account-v3', 1, '2026-08-20T00:00:00Z')"#,
    )
    .execute(&pool)
    .await
    .expect("insert v3 account setting");
    sqlx::query(
        r#"INSERT INTO pro_workspace_sync_bindings (
                 account_id, local_workspace_id, cloud_workspace_id, last_pulled_cursor,
                 sync_enabled, state, initial_cursor, initial_total, initial_confirmed,
                 initialization_checkpoint, ssh_task_v3_bootstrap_state, generation,
                 last_success_at, last_error, consecutive_failure_count, created_at, updated_at
               ) VALUES (
                 'account-v3', 'v3-retained-workspace', 'cloud-v3-retained', 102,
                 1, 'active', 11, 23, 23, 'v3-checkpoint', 'completed', 7,
                 '2026-08-20T01:00:00Z', NULL, 0,
                 '2026-08-20T00:00:00Z', '2026-08-20T01:00:00Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert v3 binding");

    sqlx::query(
        r#"INSERT INTO pro_sync_outbox (
                 account_id, local_workspace_id, cloud_workspace_id, entity_type, entity_id,
                 operation_id, parent_entity_id, operation, base_version,
                 payload_schema_version, canonical_payload_json, deleted_at, content_revision,
                 status, attempt_count, next_attempt_at, lease_owner, lease_started_at,
                 lease_expires_at, last_error, created_at, updated_at
               ) VALUES (
                 'account-v3', 'v3-retained-workspace', 'cloud-v3-retained',
                 'workspaceVariable', 'pending-variable', 'op-pending',
                 'v3-retained-workspace', 'upsert', 3, 1, '{"key":"pending"}', NULL, 8,
                 'pending', 1, NULL, NULL, NULL, NULL, NULL,
                 '2026-08-20T02:00:00Z', '2026-08-20T02:00:00Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert pending v3 outbox row");
    sqlx::query(
        r#"INSERT INTO pro_sync_outbox (
                 account_id, local_workspace_id, cloud_workspace_id, entity_type, entity_id,
                 operation_id, parent_entity_id, operation, base_version,
                 payload_schema_version, canonical_payload_json, deleted_at, content_revision,
                 status, attempt_count, next_attempt_at, lease_owner, lease_started_at,
                 lease_expires_at, last_error, created_at, updated_at
               ) VALUES (
                 'account-v3', 'v3-retained-workspace', 'cloud-v3-retained',
                 'apiCollection', 'uncertain-collection', 'op-uncertain',
                 'v3-retained-workspace', 'upsert', 4, 1, '{"name":"uncertain"}', NULL, 9,
                 'uncertain', 2, '2026-08-20T02:30:00Z', 'worker-v3',
                 '2026-08-20T02:00:00Z', '2026-08-20T02:45:00Z', 'retryable_transport',
                 '2026-08-20T02:00:00Z', '2026-08-20T02:30:00Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert uncertain v3 outbox row");
    sqlx::query(
        r#"INSERT INTO pro_sync_outbox (
                 account_id, local_workspace_id, cloud_workspace_id, entity_type, entity_id,
                 operation_id, parent_entity_id, operation, base_version,
                 payload_schema_version, canonical_payload_json, deleted_at, content_revision,
                 status, attempt_count, next_attempt_at, lease_owner, lease_started_at,
                 lease_expires_at, last_error, created_at, updated_at
               ) VALUES (
                 'account-v3', 'v3-retained-workspace', 'cloud-v3-retained',
                 'apiRequest', 'dead-request', 'op-dead', 'folder-v3', 'delete', 5, 1, NULL,
                 '2026-08-20T03:00:00Z', 10, 'dead', 4, NULL, NULL, NULL, NULL,
                 'invalid_sync_entity', '2026-08-20T02:00:00Z', '2026-08-20T03:00:00Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert dead v3 outbox row");
    sqlx::query(
        r#"INSERT INTO pro_sync_outbox (
                 account_id, local_workspace_id, cloud_workspace_id, entity_type, entity_id,
                 operation_id, parent_entity_id, operation, base_version,
                 payload_schema_version, canonical_payload_json, deleted_at, content_revision,
                 status, attempt_count, next_attempt_at, lease_owner, lease_started_at,
                 lease_expires_at, last_error, created_at, updated_at
               ) VALUES (
                 'account-v3', 'v3-retained-workspace', 'cloud-v3-retained',
                 'sshTask', 'unsupported-task', 'op-unsupported', NULL, 'upsert', 6, 1,
                 '{"name":"unsupported"}', NULL, 11, 'dead', 5, NULL, NULL, NULL, NULL,
                 'protocol_version_unsupported', '2026-08-20T02:00:00Z',
                 '2026-08-20T03:00:00Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert protocol dead v3 outbox row");

    sqlx::query(
        r#"INSERT INTO pro_sync_entity_state (
                 account_id, cloud_workspace_id, entity_type, entity_id, server_version,
                 last_operation_id, sync_status, conflict_remote_payload_json,
                 conflict_remote_operation, conflict_parent_entity_id, conflict_deleted_at,
                 conflict_operation_id, updated_at
               ) VALUES (
                 'account-v3', 'cloud-v3-retained', 'workspaceVariable', 'synced-variable',
                 12, 'remote-synced', 'synced', NULL, NULL, NULL, NULL, NULL,
                 '2026-08-20T04:00:00Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert synced v3 entity state");
    sqlx::query(
        r#"INSERT INTO pro_sync_entity_state (
                 account_id, cloud_workspace_id, entity_type, entity_id, server_version,
                 last_operation_id, sync_status, conflict_remote_payload_json,
                 conflict_remote_operation, conflict_parent_entity_id, conflict_deleted_at,
                 conflict_operation_id, updated_at
               ) VALUES (
                 'account-v3', 'cloud-v3-retained', 'apiRequest', 'conflict-request',
                 13, 'remote-conflict', 'conflict', '{"name":"remote"}', 'upsert',
                 'folder-v3', NULL, 'remote-conflict', '2026-08-20T04:00:00Z'
               )"#,
    )
    .execute(&pool)
    .await
    .expect("insert conflict v3 entity state");

    migrate(&pool).await.expect("run v4 migration");
    migrate(&pool).await.expect("rerun v4 migration");

    let outbox: Vec<(
        String,
        String,
        String,
        String,
        String,
        String,
        Option<String>,
        String,
        i64,
        i64,
        Option<String>,
        Option<String>,
        i64,
        String,
        i64,
        Option<String>,
    )> = sqlx::query_as(
        r#"SELECT account_id, local_workspace_id, cloud_workspace_id, entity_type,
                      entity_id, operation_id, parent_entity_id, operation, base_version,
                      payload_schema_version, canonical_payload_json, deleted_at,
                      content_revision, status, attempt_count, last_error
               FROM cloud_sync_outbox ORDER BY operation_id"#,
    )
    .fetch_all(&pool)
    .await
    .expect("read retained outbox rows");
    assert_eq!(outbox.len(), 4);
    for row in &outbox {
        assert_eq!(row.0, "account-v3");
        assert_eq!(row.1, "v3-retained-workspace");
        assert_eq!(row.2, "cloud-v3-retained");
        assert_eq!(row.9, 1);
    }
    let dead = outbox
        .iter()
        .find(|row| row.5 == "op-dead")
        .expect("retained dead row");
    assert_eq!(dead.3, "apiRequest");
    assert_eq!(dead.4, "dead-request");
    assert_eq!(dead.6.as_deref(), Some("folder-v3"));
    assert_eq!(dead.7, "delete");
    assert_eq!(dead.8, 5);
    assert_eq!(dead.10, None);
    assert_eq!(dead.11.as_deref(), Some("2026-08-20T03:00:00Z"));
    assert_eq!(dead.12, 10);
    assert_eq!(dead.13, "dead");
    assert_eq!(dead.14, 4);
    assert_eq!(dead.15.as_deref(), Some("invalid_sync_entity"));
    let pending = outbox
        .iter()
        .find(|row| row.5 == "op-pending")
        .expect("retained pending row");
    assert_eq!(pending.3, "workspaceVariable");
    assert_eq!(pending.4, "pending-variable");
    assert_eq!(pending.6.as_deref(), Some("v3-retained-workspace"));
    assert_eq!(pending.7, "upsert");
    assert_eq!(pending.8, 3);
    assert_eq!(pending.10.as_deref(), Some(r#"{"key":"pending"}"#));
    assert_eq!(pending.11, None);
    assert_eq!(pending.12, 8);
    assert_eq!(pending.13, "pending");
    assert_eq!(pending.14, 1);
    assert_eq!(pending.15, None);
    let uncertain = outbox
        .iter()
        .find(|row| row.5 == "op-uncertain")
        .expect("retained uncertain row");
    assert_eq!(uncertain.3, "apiCollection");
    assert_eq!(uncertain.4, "uncertain-collection");
    assert_eq!(uncertain.7, "upsert");
    assert_eq!(uncertain.8, 4);
    assert_eq!(uncertain.10.as_deref(), Some(r#"{"name":"uncertain"}"#));
    assert_eq!(uncertain.12, 9);
    assert_eq!(uncertain.13, "uncertain");
    assert_eq!(uncertain.14, 2);
    assert_eq!(uncertain.15.as_deref(), Some("retryable_transport"));
    let unsupported = outbox
        .iter()
        .find(|row| row.5 == "op-unsupported")
        .expect("retained protocol dead row");
    assert_eq!(unsupported.3, "sshTask");
    assert_eq!(unsupported.4, "unsupported-task");
    assert_eq!(unsupported.7, "upsert");
    assert_eq!(unsupported.8, 6);
    assert_eq!(unsupported.10.as_deref(), Some(r#"{"name":"unsupported"}"#));
    assert_eq!(unsupported.12, 11);
    assert_eq!(unsupported.13, "dead");
    assert_eq!(unsupported.14, 5);
    assert_eq!(
        unsupported.15.as_deref(),
        Some("protocol_version_unsupported")
    );

    let entity_state: Vec<(
        String,
        String,
        String,
        String,
        i64,
        Option<String>,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    )> = sqlx::query_as(
        r#"SELECT account_id, cloud_workspace_id, entity_type, entity_id,
                      server_version, last_operation_id, sync_status,
                      conflict_remote_payload_json, conflict_remote_operation,
                      conflict_parent_entity_id, conflict_deleted_at, conflict_operation_id
               FROM cloud_sync_entity_state ORDER BY entity_id"#,
    )
    .fetch_all(&pool)
    .await
    .expect("read retained entity state rows");
    assert_eq!(entity_state.len(), 2);
    let synced = entity_state
        .iter()
        .find(|row| row.3 == "synced-variable")
        .expect("retained synced state");
    assert_eq!(synced.0, "account-v3");
    assert_eq!(synced.1, "cloud-v3-retained");
    assert_eq!(synced.2, "workspaceVariable");
    assert_eq!(synced.4, 12);
    assert_eq!(synced.5.as_deref(), Some("remote-synced"));
    assert_eq!(synced.6, "synced");
    assert_eq!(synced.7, None);
    assert_eq!(synced.8, None);
    assert_eq!(synced.9, None);
    assert_eq!(synced.10, None);
    assert_eq!(synced.11, None);
    let conflict = entity_state
        .iter()
        .find(|row| row.3 == "conflict-request")
        .expect("retained conflict state");
    assert_eq!(conflict.4, 13);
    assert_eq!(conflict.5.as_deref(), Some("remote-conflict"));
    assert_eq!(conflict.6, "conflict");
    assert_eq!(conflict.7.as_deref(), Some(r#"{"name":"remote"}"#));
    assert_eq!(conflict.8.as_deref(), Some("upsert"));
    assert_eq!(conflict.9.as_deref(), Some("folder-v3"));
    assert_eq!(conflict.11.as_deref(), Some("remote-conflict"));

    let binding: (i64, i64, i64) = sqlx::query_as(
        r#"SELECT last_pulled_cursor, initial_total, initial_confirmed
               FROM cloud_sync_workspace_bindings
               WHERE local_workspace_id = 'v3-retained-workspace'"#,
    )
    .fetch_one(&pool)
    .await
    .expect("read retained binding");
    assert_eq!(binding, (102, 23, 23));

    let foreign_key_rows = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .expect("check migrated foreign keys");
    assert!(foreign_key_rows.is_empty());
    for index in [
        "idx_pro_sync_outbox_due",
        "idx_pro_sync_entity_state_conflicts",
    ] {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?1)",
        )
        .bind(index)
        .fetch_one(&pool)
        .await
        .expect("check migrated index");
        assert!(exists, "missing migrated index {index}");
    }
}

#[tokio::test]
async fn protocol_five_storage_accepts_future_remote_envelopes_without_weakening_invariants() {
    let pool = test_pool().await;
    migrate(&pool).await.expect("run merged migrations");
    let workspace_id = "future-local-workspace";
    sqlx::query(
        r#"INSERT INTO workspaces (
                 id, name, is_default, last_opened_at, environment_type, mcp_policy,
                 created_at, updated_at, revision
               ) VALUES (?1, 'Future local', 0, NULL, 'dev', 'auto',
                         '2026-09-06T00:00:00Z', '2026-09-06T00:00:00Z', 1)"#,
    )
    .bind(workspace_id)
    .execute(&pool)
    .await
    .expect("insert local workspace");
    sqlx::query(
        r#"INSERT INTO cloud_sync_workspace_bindings (
                 account_id, local_workspace_id, cloud_workspace_id, state,
                 created_at, updated_at
               ) VALUES ('future-account', ?1, 'future-cloud', 'active',
                         '2026-09-06T00:00:00Z', '2026-09-06T00:00:00Z')"#,
    )
    .bind(workspace_id)
    .execute(&pool)
    .await
    .expect("insert binding");
    sqlx::query(
        r#"INSERT INTO cloud_sync_remote_entity (
                 account_id, cloud_workspace_id, entity_type, entity_id,
                 parent_entity_id, server_version, payload_schema_version,
                 operation, canonical_payload_json, deleted_at, operation_id,
                 compatibility_state, created_at, updated_at
               ) VALUES ('future-account', 'future-cloud', 'futureEntity', 'future-1',
                         ?1, 3, 9, 'upsert', '{"future":true}', NULL, NULL,
                         'deferred_compatibility', '2026-09-06T00:00:00Z',
                         '2026-09-06T00:00:00Z')"#,
    )
    .bind(workspace_id)
    .execute(&pool)
    .await
    .expect("retain unknown entity and future schema");
    let stored: (String, i64, Option<String>) = sqlx::query_as(
        r#"SELECT entity_type, payload_schema_version, operation_id
               FROM cloud_sync_remote_entity WHERE entity_id = 'future-1'"#,
    )
    .fetch_one(&pool)
    .await
    .expect("read retained envelope");
    assert_eq!(stored, ("futureEntity".into(), 9, None));

    assert!(sqlx::query(
        r#"UPDATE cloud_sync_remote_entity SET compatibility_state = 'ignored'
               WHERE entity_id = 'future-1'"#,
    )
    .execute(&pool)
    .await
    .is_err());
    assert!(sqlx::query(
        r#"UPDATE cloud_sync_remote_entity
               SET operation = 'delete', canonical_payload_json = NULL, deleted_at = NULL
               WHERE entity_id = 'future-1'"#,
    )
    .execute(&pool)
    .await
    .is_err());
    sqlx::query(
        r#"INSERT INTO cloud_sync_snapshot_staging (
                 stage_id, account_id, cloud_workspace_id, at_cursor,
                 entity_type, entity_id, parent_entity_id, server_version,
                 payload_schema_version, payload_json, topology_rank, created_at
               ) VALUES ('future-stage', 'future-account', 'future-cloud', 4,
                         'futureEntity', 'future-snapshot', ?1, 2, 12,
                         '{"future":true}', 100, '2026-09-06T00:00:00Z')"#,
    )
    .bind(workspace_id)
    .execute(&pool)
    .await
    .expect("stage future snapshot item");
}
