use crate::AppState;
use tauri::State;
use unfour_core::{
    models::{
        DatabaseBrowseInput, DatabaseBrowseResult, DatabaseConnection, DatabaseConnectionInput,
        DatabaseConnectionVersion, DatabaseExportTableInput, DatabaseExportTableResult,
        DatabaseQueryInput, DatabaseQueryResult, DatabaseRowMutationInput,
        DatabaseRowMutationResult, DatabaseSchema, DatabaseTableStructure,
        DatabaseTableStructureInput, DatabaseTestResult, DbQueryHistoryEntry,
        DbQueryHistoryRecordInput, SavedSql, SavedSqlInput,
    },
    AppResult,
};

use super::trace_command;

// Legacy desktop calls may omit the displayed target on reads or preflight.
// A confirmation must carry the original target through to the engine.
fn require_confirmation_target(
    confirmed: bool,
    target: Option<&DatabaseConnectionVersion>,
) -> AppResult<()> {
    if confirmed && target.is_none() {
        return Err(unfour_core::AppError::Validation(
            "SSH_TUNNEL_ROUTE_CHANGED".into(),
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn database_script_execute(
    input: unfour_core::models::DatabaseScriptInput,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<unfour_core::models::DatabaseScriptResult> {
    require_confirmation_target(
        input.query.confirm_mutation == Some(true),
        expected_connection.as_ref(),
    )?;
    trace_command(
        "database_script_execute",
        state
            .command_bus
            .with_database_route(temporary_handle.as_deref(), expected_connection)
            .execute_database_script(input),
    )
    .await
}

#[tauri::command]
pub async fn database_script_stop(
    workspace_id: String,
    run_id: String,
    state: State<'_, AppState>,
) -> AppResult<bool> {
    state.command_bus.stop_database_script(workspace_id, run_id)
}

#[tauri::command]
pub async fn database_connections_list(
    workspace_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<DatabaseConnection>> {
    state
        .command_bus
        .list_database_connections(workspace_id)
        .await
}

#[tauri::command]
pub async fn database_connection_save(
    input: DatabaseConnectionInput,
    secret: Option<String>,
    expected_snapshot: Option<DatabaseConnection>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseConnection> {
    state
        .command_bus
        .save_database_connection_checked(input, secret, expected_snapshot)
        .await
}

#[tauri::command]
pub async fn database_connection_delete(
    workspace_id: String,
    connection_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<DatabaseConnection>> {
    state
        .command_bus
        .delete_database_connection(workspace_id, connection_id)
        .await
}

#[tauri::command]
pub async fn database_connection_test(
    workspace_id: String,
    connection_id: String,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseTestResult> {
    trace_command(
        "database_connection_test",
        state
            .command_bus
            .with_database_route(temporary_handle.as_deref(), expected_connection)
            .test_database_connection(workspace_id, connection_id),
    )
    .await
}

#[tauri::command]
pub async fn database_connection_test_input(
    input: DatabaseConnectionInput,
    secret: Option<String>,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseTestResult> {
    trace_command(
        "database_connection_test_input",
        state
            .command_bus
            .with_database_route(temporary_handle.as_deref(), expected_connection)
            .test_database_connection_input(input, secret),
    )
    .await
}

#[tauri::command]
pub async fn database_schema_get(
    workspace_id: String,
    connection_id: String,
    catalog: Option<String>,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseSchema> {
    state
        .command_bus
        .with_database_route(temporary_handle.as_deref(), expected_connection)
        .database_schema(workspace_id, connection_id, catalog)
        .await
}

#[tauri::command]
pub async fn database_catalogs_list(
    workspace_id: String,
    connection_id: String,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<Vec<String>> {
    state
        .command_bus
        .with_database_route(temporary_handle.as_deref(), expected_connection)
        .database_catalogs(workspace_id, connection_id)
        .await
}

#[tauri::command]
pub async fn database_query_execute(
    input: DatabaseQueryInput,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseQueryResult> {
    require_confirmation_target(
        input.confirm_mutation == Some(true),
        expected_connection.as_ref(),
    )?;
    trace_command(
        "database_query_execute",
        state
            .command_bus
            .with_database_route(temporary_handle.as_deref(), expected_connection)
            .execute_database_query(input),
    )
    .await
}

#[tauri::command]
pub async fn database_query_history_record(
    input: DbQueryHistoryRecordInput,
    state: State<'_, AppState>,
) -> AppResult<()> {
    state.command_bus.record_database_query_history(input).await
}

#[tauri::command]
pub async fn database_query_history_list(
    workspace_id: String,
    limit: Option<i64>,
    search: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<DbQueryHistoryEntry>> {
    state
        .command_bus
        .list_database_query_history(workspace_id, limit, search)
        .await
}

#[tauri::command]
pub async fn database_query_history_clear(
    workspace_id: String,
    state: State<'_, AppState>,
) -> AppResult<()> {
    state
        .command_bus
        .clear_database_query_history(workspace_id)
        .await
}

#[tauri::command]
pub async fn database_saved_sql_list(
    workspace_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<SavedSql>> {
    state.command_bus.list_saved_sql(workspace_id).await
}

#[tauri::command]
pub async fn database_saved_sql_save(
    input: SavedSqlInput,
    state: State<'_, AppState>,
) -> AppResult<SavedSql> {
    state.command_bus.save_saved_sql(input).await
}

#[tauri::command]
pub async fn database_saved_sql_delete(
    workspace_id: String,
    id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<SavedSql>> {
    state.command_bus.delete_saved_sql(workspace_id, id).await
}

#[tauri::command]
pub async fn database_table_browse(
    input: DatabaseBrowseInput,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseBrowseResult> {
    state
        .command_bus
        .with_database_route(temporary_handle.as_deref(), expected_connection)
        .browse_database_table(input)
        .await
}

#[tauri::command]
pub async fn database_table_structure(
    input: DatabaseTableStructureInput,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseTableStructure> {
    state
        .command_bus
        .with_database_route(temporary_handle.as_deref(), expected_connection)
        .database_table_structure(input)
        .await
}

#[tauri::command]
pub async fn database_export_table(
    input: DatabaseExportTableInput,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: tauri::State<'_, crate::AppState>,
) -> AppResult<DatabaseExportTableResult> {
    state
        .command_bus
        .with_database_route(temporary_handle.as_deref(), expected_connection)
        .database_export_table(input)
        .await
}

#[tauri::command]
pub async fn database_row_mutate(
    input: DatabaseRowMutationInput,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    state: State<'_, AppState>,
) -> AppResult<DatabaseRowMutationResult> {
    require_confirmation_target(input.confirm_mutation, expected_connection.as_ref())?;
    state
        .command_bus
        .with_database_route(temporary_handle.as_deref(), expected_connection)
        .mutate_database_row(input)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_confirmation_requires_a_displayed_target() {
        assert!(require_confirmation_target(false, None).is_ok());
        assert!(require_confirmation_target(true, None).is_err());
        let stamp = serde_json::from_value(serde_json::json!({ "revision": 1 })).unwrap();
        assert!(require_confirmation_target(true, Some(&stamp)).is_ok());
    }
}
