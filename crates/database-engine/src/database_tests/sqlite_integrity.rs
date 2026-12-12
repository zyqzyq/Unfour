use super::super::*;
use super::support::{service_with_workspace, sqlite_fixture, sqlite_input};
use unfour_core::models::{DatabaseCellValueMode, DatabaseScriptInput, SqliteKeyType};

fn cell(column: &str, value: &str) -> DatabaseCellValue {
    DatabaseCellValue {
        column: column.to_owned(),
        mode: DatabaseCellValueMode::Value,
        sqlite_type: None,
        value: Some(value.to_owned()),
    }
}

fn update(
    connection: &DatabaseConnection,
    keys: Vec<DatabaseCellValue>,
) -> DatabaseRowMutationInput {
    DatabaseRowMutationInput {
        workspace_id: connection.workspace_id.clone(),
        connection_id: connection.id.clone(),
        catalog: None,
        schema: None,
        table_name: "tasks".into(),
        operation: "update".into(),
        values: vec![cell("state", "done")],
        primary_key: keys,
        original_values: vec![DatabaseCellValue {
            sqlite_type: Some(SqliteKeyType::Text),
            ..cell("state", "new")
        }],
        confirm_mutation: true,
    }
}

async fn page(
    service: &DatabaseService,
    connection: &DatabaseConnection,
    offset: u32,
) -> DatabaseBrowseResult {
    service
        .browse_table(DatabaseBrowseInput {
            workspace_id: connection.workspace_id.clone(),
            connection_id: connection.id.clone(),
            catalog: None,
            schema: None,
            table_name: "tasks".into(),
            limit: Some(2),
            offset: Some(offset),
            include_total: Some(false),
            order_by: Some("note".into()),
            order_descending: false,
            filter: None,
            timeout_ms: None,
        })
        .await
        .unwrap()
}

#[tokio::test]
async fn sqlite_row_keys_preserve_storage_class_across_pages_and_reject_lossy_keys() {
    let (service, workspace) = service_with_workspace().await;
    let path = sqlite_fixture().await;
    let connection = service
        .save_connection(sqlite_input(&workspace, &path))
        .await
        .unwrap();
    let pool = sqlite_pool(&connection).await.unwrap();
    sqlx::raw_sql(
        "CREATE TABLE tasks (id PRIMARY KEY, state TEXT, note INTEGER);
         INSERT INTO tasks VALUES (1,'new',1),(9223372036854775807,'new',2),
           ('1','new',3),(1.25,'new',4),(NULL,'new',5),(NULL,'new',6),(X'FF','new',7);",
    )
    .execute(&*pool)
    .await
    .unwrap();
    let first = page(&service, &connection, 0).await;
    let second = page(&service, &connection, 2).await;
    assert_eq!(first.result.rows[0][0], second.result.rows[0][0]);
    let a = first.sqlite_primary_keys.unwrap();
    let b = second.sqlite_primary_keys.unwrap();
    assert_eq!(a.len(), 2, "exclude the extra look-ahead row");
    for (key, expected) in [
        (&a[0], SqliteKeyType::Integer),
        (&a[1], SqliteKeyType::Integer),
        (&b[1], SqliteKeyType::Real),
    ] {
        let key = key.clone().unwrap();
        assert_eq!(key[0].sqlite_type, Some(expected));
        service
            .mutate_table_row(update(&connection, key))
            .await
            .unwrap();
    }
    let text = b[0].clone().unwrap();
    assert_eq!(text[0].sqlite_type, Some(SqliteKeyType::Text));
    let changed: Vec<i64> =
        sqlx::query_scalar("SELECT note FROM tasks WHERE state='done' ORDER BY note")
            .fetch_all(&*pool)
            .await
            .unwrap();
    assert_eq!(changed, [1, 2, 4]);
    let mut deletion = update(&connection, text);
    deletion.operation = "delete".into();
    deletion.values.clear();
    service.mutate_table_row(deletion).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM tasks WHERE note=3")
            .fetch_one(&*pool)
            .await
            .unwrap(),
        0
    );
    for offset in [3, 5] {
        let page = page(&service, &connection, offset).await;
        let keys = page.sqlite_primary_keys.unwrap();
        assert!(!keys.is_empty() && keys.iter().all(Option::is_none));
    }
    for key in [
        DatabaseCellValue {
            mode: DatabaseCellValueMode::Null,
            value: None,
            ..cell("id", "")
        },
        cell("id", "1"),
        cell("id", "<binary 1 bytes>"),
        DatabaseCellValue {
            sqlite_type: Some(SqliteKeyType::Integer),
            ..cell("id", "not-a-number")
        },
    ] {
        let outcome = service
            .mutate_table_row(update(&connection, vec![key]))
            .await;
        assert!(
            matches!(outcome, Err(AppError::Validation(_))),
            "{outcome:?}"
        );
    }
    pool.close().await;
    let reopened = sqlite_pool(&connection).await.unwrap();
    let unchanged: Vec<i64> =
        sqlx::query_scalar("SELECT note FROM tasks WHERE state='new' ORDER BY note")
            .fetch_all(&*reopened)
            .await
            .unwrap();
    assert_eq!(unchanged, [5, 6, 7]);
    reopened.close().await;
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn sqlite_originals_distinguish_identical_display_values_on_update_and_delete() {
    let (service, workspace) = service_with_workspace().await;
    let path = sqlite_fixture().await;
    let connection = service
        .save_connection(sqlite_input(&workspace, &path))
        .await
        .unwrap();
    let pool = sqlite_pool(&connection).await.unwrap();
    sqlx::raw_sql(
        "CREATE TABLE tasks(id INTEGER PRIMARY KEY, state COLLATE NOCASE, note INTEGER);
         INSERT INTO tasks VALUES (1,1,1),(2,1.0,2),(3,'1',3),(4,'case',4),(5,NULL,5);",
    )
    .execute(&*pool)
    .await
    .unwrap();
    let first = page(&service, &connection, 0).await;
    let next = page(&service, &connection, 2).await;
    let last = page(&service, &connection, 4).await;
    assert_eq!(first.sqlite_cell_types.as_ref().unwrap().len(), 2);
    assert_eq!(last.sqlite_cell_types.as_ref().unwrap().len(), 1);
    let edit = |page: &DatabaseBrowseResult, index: usize, kind, delete: bool| {
        let key = page.sqlite_primary_keys.as_ref().unwrap()[index]
            .clone()
            .unwrap();
        let mut edit = update(&connection, key);
        let value = page.result.rows[index][1].clone();
        let sqlite_type = page.sqlite_cell_types.as_ref().unwrap()[index][1];
        assert_eq!(sqlite_type, kind);
        edit.original_values = vec![DatabaseCellValue {
            column: "state".into(),
            mode: if value.is_none() {
                DatabaseCellValueMode::Null
            } else {
                DatabaseCellValueMode::Value
            },
            value,
            sqlite_type,
        }];
        if delete {
            edit.operation = "delete".into();
            edit.values.clear();
        }
        edit
    };
    use SqliteKeyType::*;
    let integer = edit(&first, 0, Some(Integer), false);
    let real = edit(&first, 1, Some(Real), true);
    let text = edit(&next, 0, Some(Text), true);
    let case = edit(&next, 1, Some(Text), false);
    let null = edit(&last, 0, None, false);
    let mut untyped = text.clone();
    untyped.original_values[0].sqlite_type = None;
    assert!(matches!(
        service.mutate_table_row(untyped).await,
        Err(AppError::Validation(_))
    ));
    // A second connection changes only the storage class, case, or NULL.
    sqlx::raw_sql(
        "UPDATE tasks SET state='1' WHERE id=1;
         UPDATE tasks SET state=1 WHERE id IN (2,3);
         UPDATE tasks SET state='CASE' WHERE id=4;
         UPDATE tasks SET state='' WHERE id=5;",
    )
    .execute(&*pool)
    .await
    .unwrap();
    for change in [&integer, &real, &text, &case, &null] {
        let result = service.mutate_table_row(change.clone()).await;
        assert!(
            matches!(result, Err(AppError::RowConflict(_))),
            "{change:?}: {result:?}"
        );
    }
    sqlx::raw_sql(
        "UPDATE tasks SET state=1 WHERE id=1;
         UPDATE tasks SET state=1.0 WHERE id=2;
         UPDATE tasks SET state='1' WHERE id=3;
         UPDATE tasks SET state='case' WHERE id=4;
         UPDATE tasks SET state=NULL WHERE id=5;",
    )
    .execute(&*pool)
    .await
    .unwrap();
    for change in [integer, real, text, case, null] {
        service.mutate_table_row(change).await.unwrap();
    }
    let updated: Vec<i64> =
        sqlx::query_scalar("SELECT id FROM tasks WHERE state='done' ORDER BY id")
            .fetch_all(&*pool)
            .await
            .unwrap();
    assert_eq!(updated, [1, 4, 5]);
    pool.close().await;
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn sqlite_row_conflict_rolls_back_trigger_side_effects() {
    let (service, workspace) = service_with_workspace().await;
    let path = sqlite_fixture().await;
    let connection = service
        .save_connection(sqlite_input(&workspace, &path))
        .await
        .unwrap();
    let pool = sqlite_pool(&connection).await.unwrap();
    sqlx::raw_sql(
        "CREATE TABLE tasks (id INTEGER PRIMARY KEY, state TEXT);
         INSERT INTO tasks VALUES (1, 'new');
         CREATE TABLE writes (task INTEGER);
         CREATE TRIGGER log_and_ignore BEFORE UPDATE ON tasks BEGIN
           INSERT INTO writes VALUES (old.id); SELECT RAISE(IGNORE);
         END;",
    )
    .execute(&*pool)
    .await
    .unwrap();
    let key = DatabaseCellValue {
        sqlite_type: Some(SqliteKeyType::Integer),
        ..cell("id", "1")
    };
    let result = service
        .mutate_table_row(update(&connection, vec![key]))
        .await;
    assert!(
        matches!(result, Err(AppError::RowConflict(_))),
        "{result:?}"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM writes")
            .fetch_one(&*pool)
            .await
            .unwrap(),
        0
    );
    pool.close().await;
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn sqlite_path_change_keeps_sync_revision_but_invalidates_confirmations_and_edits() {
    let (service, workspace) = service_with_workspace().await;
    let paths = [sqlite_fixture().await, sqlite_fixture().await];
    let saved = service
        .save_connection(sqlite_input(&workspace, &paths[0]))
        .await
        .unwrap();
    let stamp = DatabaseConnectionVersion {
        revision: saved.revision,
        ssh_connection_id: None,
        ssh_revision: None,
        sqlite_path: saved.sqlite_path.clone(),
        credential_ref: saved.credential_ref.clone(),
    };
    let displayed = service.with_connection_route(None, Some(stamp.clone()));
    let legacy: DatabaseConnectionVersion = serde_json::from_value(serde_json::json!({
        "revision": saved.revision, "sshConnectionId": null, "sshRevision": null,
    }))
    .unwrap();
    assert!(
        !legacy.matches(&saved),
        "an old desktop stamp cannot pin a local path"
    );
    let unstamped = service.with_connection_route(None, Some(legacy));
    let mut query = DatabaseScriptInput {
        query: DatabaseQueryInput {
            workspace_id: workspace.clone(),
            connection_id: saved.id.clone(),
            sql: "UPDATE deploys SET version='confirmed' WHERE id=2".into(),
            limit: None,
            confirm_mutation: None,
            catalog: None,
            schema: None,
            timeout_ms: None,
            enforce_read_only: false,
        },
        run_id: uuid::Uuid::new_v4().to_string(),
        cursor_offset: None,
        explain: false,
    };
    assert!(matches!(
        displayed.execute_script(query.clone()).await,
        Err(AppError::ConfirmationRequired { .. })
    ));
    let replacement = service
        .save_connection(DatabaseConnectionInput {
            id: Some(saved.id.clone()),
            ..sqlite_input(&workspace, &paths[1])
        })
        .await
        .unwrap();
    assert_eq!(replacement.revision, saved.revision);
    assert!(!stamp.matches(&replacement));
    let key = DatabaseCellValue {
        sqlite_type: Some(SqliteKeyType::Integer),
        ..cell("id", "1")
    };
    let mut row = update(&saved, vec![key]);
    row.table_name = "deploys".into();
    row.values = vec![cell("version", "pending")];
    row.original_values = vec![cell("version", "1.0.0")];
    query.query.confirm_mutation = Some(true);
    for error in [
        unstamped.execute_script(query.clone()).await.unwrap_err(),
        displayed.mutate_table_row(row).await.unwrap_err(),
        displayed.execute_script(query).await.unwrap_err(),
    ] {
        assert!(
            matches!(error, AppError::Validation(ref reason) if reason == "SSH_TUNNEL_ROUTE_CHANGED")
        );
    }
    for path in paths {
        let pool = sqlx::SqlitePool::connect(path.to_string_lossy().as_ref())
            .await
            .unwrap();
        let versions: Vec<String> = sqlx::query_scalar("SELECT version FROM deploys ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
        assert_eq!(versions, ["1.0.0", "1.0.1"]);
        pool.close().await;
        let _ = std::fs::remove_file(path);
    }
}

#[tokio::test]
async fn sqlite_complete_export_preserves_autoincrement_even_for_an_empty_table() {
    let (service, workspace) = service_with_workspace().await;
    let path = sqlite_fixture().await;
    let connection = service
        .save_connection(sqlite_input(&workspace, &path))
        .await
        .unwrap();
    let pool = sqlite_pool(&connection).await.unwrap();
    sqlx::raw_sql(
        "CREATE TABLE \"user's tickets\" (id INTEGER PRIMARY KEY AUTOINCREMENT, msg TEXT);
         INSERT INTO \"user's tickets\"(msg) VALUES ('first'),('second'),('third');
         DELETE FROM \"user's tickets\" WHERE id > 1;",
    )
    .execute(&*pool)
    .await
    .unwrap();
    let output = path.with_extension("sql");
    let input = DatabaseExportTableInput {
        workspace_id: workspace,
        connection_id: connection.id.clone(),
        catalog: None,
        schema: None,
        table_name: "user's tickets".into(),
        content: DatabaseExportContent::StructureAndData,
        format: DatabaseExportFormat::Sql,
        destination_path: output.to_string_lossy().into_owned(),
        columns: None,
        filters: Vec::new(),
        limit: None,
    };
    for expected_count in [1, 0] {
        let result = service.export_table(input.clone()).await.unwrap();
        assert_eq!(result.row_count, expected_count);
        let restored = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::raw_sql(&std::fs::read_to_string(&output).unwrap())
            .execute(&restored)
            .await
            .unwrap();
        let id: i64 = sqlx::query_scalar(
            "INSERT INTO \"user's tickets\"(msg) VALUES ('fourth') RETURNING id",
        )
        .fetch_one(&restored)
        .await
        .unwrap();
        assert_eq!(id, 4);
        restored.close().await;
        sqlx::query("DELETE FROM \"user's tickets\"")
            .execute(&*pool)
            .await
            .unwrap();
    }
    for partial in [
        DatabaseExportTableInput {
            limit: Some(1),
            ..input.clone()
        },
        DatabaseExportTableInput {
            columns: Some(vec!["msg".into()]),
            ..input.clone()
        },
        DatabaseExportTableInput {
            filters: vec![DatabaseExportFilter {
                column: "msg".into(),
                op: DatabaseExportFilterOp::Eq,
                values: vec![Some("first".into())],
            }],
            ..input.clone()
        },
        DatabaseExportTableInput {
            content: DatabaseExportContent::Structure,
            ..input.clone()
        },
        DatabaseExportTableInput {
            content: DatabaseExportContent::Data,
            ..input
        },
    ] {
        service.export_table(partial).await.unwrap();
        assert!(!std::fs::read_to_string(&output)
            .unwrap()
            .contains("sqlite_sequence"));
    }
    pool.close().await;
    let _ = std::fs::remove_file(output);
    let _ = std::fs::remove_file(path);
}
