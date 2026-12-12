use super::super::*;
use super::support::{service_with_workspace, sqlite_fixture, sqlite_input};
use unfour_core::models::{DatabaseCellValueMode, SqliteKeyType};

#[tokio::test]
#[ignore = "requires disposable loopback MySQL with the identifier fixture"]
async fn live_mysql_catalog_table_and_column_keep_leading_spaces() {
    let (service, workspace) = service_with_workspace().await;
    let mut input = super::support::mysql_input(&workspace, None);
    input.port = Some(
        std::env::var("UNFOUR_TEST_MYSQL_PORT")
            .unwrap()
            .parse()
            .unwrap(),
    );
    let connection = service.save_connection(input).await.unwrap();
    let catalog = Some(" app".to_owned());
    let table = " tasks";
    let column = " state";
    let browse = service
        .browse_table(DatabaseBrowseInput {
            workspace_id: workspace.clone(),
            connection_id: connection.id.clone(),
            catalog: catalog.clone(),
            schema: None,
            table_name: table.into(),
            limit: None,
            offset: None,
            include_total: None,
            order_by: Some(column.into()),
            order_descending: false,
            filter: None,
            timeout_ms: None,
        })
        .await
        .unwrap();
    assert_eq!(browse.result.columns[1].name, column);
    assert_eq!(browse.result.rows[0][1].as_deref(), Some("exact"));
    let output = std::env::temp_dir().join(format!("{}.sql", uuid::Uuid::new_v4()));
    let exported = service
        .export_table(DatabaseExportTableInput {
            workspace_id: workspace,
            connection_id: connection.id,
            catalog,
            schema: None,
            table_name: table.into(),
            content: DatabaseExportContent::Data,
            format: DatabaseExportFormat::Sql,
            destination_path: output.to_string_lossy().into_owned(),
            columns: Some(vec![column.into()]),
            filters: vec![DatabaseExportFilter {
                column: column.into(),
                op: DatabaseExportFilterOp::Eq,
                values: vec![Some("exact".into())],
            }],
            limit: None,
        })
        .await
        .unwrap();
    assert_eq!(exported.row_count, 1);
    let sql = std::fs::read_to_string(&output).unwrap();
    assert!(
        sql.contains("INSERT INTO ` app`.` tasks` (` state`)"),
        "{sql}"
    );
    std::fs::remove_file(output).unwrap();
}

#[tokio::test]
async fn sqlite_identifiers_match_across_confirmation_edit_structure_browse_and_export() {
    let (service, workspace) = service_with_workspace().await;
    let path = sqlite_fixture().await;
    let connection = service
        .save_connection(sqlite_input(&workspace, &path))
        .await
        .unwrap();
    let pool = sqlite_pool(&connection).await.unwrap();
    sqlx::raw_sql(
        r#"CREATE TABLE tasks (id INTEGER PRIMARY KEY, state TEXT, " state " TEXT);
           CREATE TABLE " tasks " (id INTEGER PRIMARY KEY, state TEXT, " state " TEXT);
           INSERT INTO tasks VALUES (1,'a','new');
           INSERT INTO " tasks " VALUES (1,'b','new'), (2,'a','last');"#,
    )
    .execute(&*pool)
    .await
    .unwrap();
    let table = " tasks ";
    let column = " state ";
    let cell = |name: &str, value: &str, sqlite_type| DatabaseCellValue {
        column: name.into(),
        mode: DatabaseCellValueMode::Value,
        value: Some(value.into()),
        sqlite_type: Some(sqlite_type),
    };
    let mut edit = DatabaseRowMutationInput {
        workspace_id: workspace.clone(),
        connection_id: connection.id.clone(),
        catalog: None,
        schema: None,
        table_name: table.into(),
        operation: "update".into(),
        values: vec![cell(column, "done", SqliteKeyType::Text)],
        primary_key: vec![cell("id", "1", SqliteKeyType::Integer)],
        original_values: vec![cell(column, "new", SqliteKeyType::Text)],
        confirm_mutation: false,
    };
    let confirmation = service.mutate_table_row(edit.clone()).await.unwrap_err();
    edit.confirm_mutation = true;
    service.mutate_table_row(edit).await.unwrap();
    let updated: (String, String) = sqlx::query_as(
        r#"SELECT tasks." state ", " tasks "." state " FROM tasks JOIN " tasks " USING(id)"#,
    )
    .fetch_one(&*pool)
    .await
    .unwrap();
    assert_eq!(updated, ("new".into(), "done".into()));
    assert!(
        matches!(confirmation, AppError::ConfirmationRequired { details, .. }
        if details["tableName"] == table)
    );
    let structure = service
        .table_structure(DatabaseTableStructureInput {
            workspace_id: workspace.clone(),
            connection_id: connection.id.clone(),
            catalog: None,
            schema: None,
            table_name: table.into(),
        })
        .await
        .unwrap();
    assert_eq!(structure.name, table);
    assert_eq!(structure.columns[2].name, column);
    let browse = service
        .browse_table(DatabaseBrowseInput {
            workspace_id: workspace.clone(),
            connection_id: connection.id.clone(),
            catalog: None,
            schema: None,
            table_name: table.into(),
            limit: None,
            offset: None,
            include_total: None,
            order_by: Some(column.into()),
            order_descending: false,
            filter: None,
            timeout_ms: None,
        })
        .await
        .unwrap();
    assert_eq!(browse.table_name, table);
    assert_eq!(browse.total_rows, 2);
    assert_eq!(browse.result.rows[0][2].as_deref(), Some("done"));
    let output = path.with_extension("sql");
    let exported = service
        .export_table(DatabaseExportTableInput {
            workspace_id: workspace,
            connection_id: connection.id.clone(),
            catalog: None,
            schema: None,
            table_name: table.into(),
            content: DatabaseExportContent::Data,
            format: DatabaseExportFormat::Sql,
            destination_path: output.to_string_lossy().into_owned(),
            columns: Some(vec![column.into()]),
            filters: vec![DatabaseExportFilter {
                column: column.into(),
                op: DatabaseExportFilterOp::Eq,
                values: vec![Some("done".into())],
            }],
            limit: None,
        })
        .await
        .unwrap();
    assert_eq!(exported.row_count, 1);
    let sql = std::fs::read_to_string(&output).unwrap();
    assert!(
        sql.contains(r#"INSERT INTO " tasks " (" state ")"#),
        "{sql}"
    );
    pool.close().await;
    let _ = std::fs::remove_file(output);
    let _ = std::fs::remove_file(path);
}
