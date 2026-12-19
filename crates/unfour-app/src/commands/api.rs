use crate::AppState;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use unfour_core::network::{ApiRoute, ApiRouteEdit, ApiRoutes, ApiRoutingInput};
use unfour_core::{
    models::{
        ApiClientPreferences, ApiCollection, ApiCollectionExportFormat, ApiCollectionExportResult,
        ApiCollectionFolder, ApiCollectionImportResult, ApiEnvironment, ApiHistoryDetail,
        ApiHistoryItem, ApiHistoryPage, ApiHistoryPageQuery, ApiRequestInput, ApiResponse,
        ApiSavedRequest, KeyValue, RequestExecutionResult,
    },
    AppError, AppResult,
};

use super::trace_command;

#[tauri::command]
pub async fn api_environments_list(
    workspace_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiEnvironment>> {
    state.command_bus.api_environments_list(workspace_id).await
}

#[tauri::command]
pub async fn api_environment_create(
    workspace_id: String,
    name: String,
    state: State<'_, AppState>,
) -> AppResult<ApiEnvironment> {
    state
        .command_bus
        .api_environment_create(workspace_id, name)
        .await
}

#[tauri::command]
pub async fn api_environment_update(
    workspace_id: String,
    environment_id: String,
    name: String,
    variables: Vec<KeyValue>,
    state: State<'_, AppState>,
) -> AppResult<ApiEnvironment> {
    state
        .command_bus
        .api_environment_update(workspace_id, environment_id, name, variables)
        .await
}

#[tauri::command]
pub async fn api_environment_delete(
    workspace_id: String,
    environment_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiEnvironment>> {
    state
        .command_bus
        .api_environment_delete(workspace_id, environment_id)
        .await
}

#[tauri::command]
pub async fn api_environment_activate(
    workspace_id: String,
    environment_id: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiEnvironment>> {
    state
        .command_bus
        .api_environment_activate(workspace_id, environment_id)
        .await
}

#[tauri::command]
pub async fn api_collection_list(
    workspace_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiCollection>> {
    state.command_bus.api_collection_list(workspace_id).await
}

#[tauri::command]
pub async fn api_collections_reorder(
    workspace_id: String,
    collection_ids: Vec<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiCollection>> {
    state
        .command_bus
        .api_collections_reorder(workspace_id, collection_ids)
        .await
}

#[tauri::command]
pub async fn api_collection_export(
    workspace_id: String,
    collection_id: String,
    format: ApiCollectionExportFormat,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<ApiCollectionExportResult> {
    let artifact = state
        .command_bus
        .api_collection_export(workspace_id, collection_id, format)
        .await?;
    let extension = match format {
        ApiCollectionExportFormat::Json
        | ApiCollectionExportFormat::Unfour
        | ApiCollectionExportFormat::Postman => "json",
        ApiCollectionExportFormat::Yaml => "yaml",
    };
    let Some(file_path) = app
        .dialog()
        .file()
        .set_file_name(&artifact.suggested_file_name)
        .add_filter("Collection", &[extension])
        .blocking_save_file()
    else {
        return Ok(ApiCollectionExportResult { saved: false });
    };
    let path = file_path.into_path().map_err(|error| {
        AppError::Config(format!("selected export path is not writable: {error}"))
    })?;
    std::fs::write(path, artifact.content)?;
    Ok(ApiCollectionExportResult { saved: true })
}

#[tauri::command]
pub async fn api_collection_import(
    workspace_id: String,
    content: String,
    state: State<'_, AppState>,
) -> AppResult<ApiCollectionImportResult> {
    state
        .command_bus
        .api_collection_import(workspace_id, content)
        .await
}

#[tauri::command]
pub async fn api_collection_import_preview(
    workspace_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Option<serde_json::Value>> {
    let Some(file_path) = app
        .dialog()
        .file()
        .add_filter("Collection", &["json", "yaml", "yml"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = file_path.into_path().map_err(|error| {
        AppError::Config(format!("selected import path is not readable: {error}"))
    })?;
    if std::fs::metadata(&path)?.len() > 10 * 1024 * 1024 {
        return Err(AppError::Validation(
            "collection import file is too large".into(),
        ));
    }
    let content = std::fs::read_to_string(path)?;
    let preview = state
        .command_bus
        .api_collection_import_preview(workspace_id, &content)
        .await?;
    Ok(Some(
        serde_json::json!({"content": content, "preview": preview}),
    ))
}

#[tauri::command]
pub async fn api_collection_create(
    workspace_id: String,
    name: String,
    state: State<'_, AppState>,
) -> AppResult<ApiCollection> {
    state
        .command_bus
        .api_collection_create(workspace_id, name)
        .await
}

#[tauri::command]
pub async fn api_collection_rename(
    workspace_id: String,
    collection_id: String,
    name: String,
    expected_updated_at: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<ApiCollection> {
    state
        .command_bus
        .api_collection_rename_if_current(workspace_id, collection_id, name, expected_updated_at)
        .await
}

#[tauri::command]
pub async fn api_collection_delete(
    workspace_id: String,
    collection_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiCollection>> {
    state
        .command_bus
        .api_collection_delete(workspace_id, collection_id)
        .await
}

#[tauri::command]
pub async fn api_collection_folders_list(
    workspace_id: String,
    collection_id: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiCollectionFolder>> {
    state
        .command_bus
        .api_collection_folders_list(workspace_id, collection_id)
        .await
}

#[tauri::command]
pub async fn api_collection_folder_create(
    workspace_id: String,
    collection_id: String,
    parent_folder_id: Option<String>,
    name: String,
    state: State<'_, AppState>,
) -> AppResult<ApiCollectionFolder> {
    state
        .command_bus
        .api_collection_folder_create(workspace_id, collection_id, parent_folder_id, name)
        .await
}

#[tauri::command]
pub async fn api_collection_folder_rename(
    workspace_id: String,
    folder_id: String,
    name: String,
    expected_updated_at: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<ApiCollectionFolder> {
    state
        .command_bus
        .api_collection_folder_rename_if_current(workspace_id, folder_id, name, expected_updated_at)
        .await
}

#[tauri::command]
pub async fn api_collection_folder_delete(
    workspace_id: String,
    folder_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiCollectionFolder>> {
    state
        .command_bus
        .api_collection_folder_delete(workspace_id, folder_id)
        .await
}

#[tauri::command]
pub async fn api_collection_folder_move(
    workspace_id: String,
    folder_id: String,
    target_parent_folder_id: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<ApiCollectionFolder> {
    state
        .command_bus
        .api_collection_folder_move(workspace_id, folder_id, target_parent_folder_id)
        .await
}

#[tauri::command]
pub async fn api_collection_folders_reorder(
    workspace_id: String,
    collection_id: String,
    parent_folder_id: Option<String>,
    folder_ids: Vec<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiCollectionFolder>> {
    state
        .command_bus
        .api_collection_folders_reorder(workspace_id, collection_id, parent_folder_id, folder_ids)
        .await
}

#[tauri::command]
pub async fn api_request_move(
    workspace_id: String,
    request_id: String,
    collection_id: Option<String>,
    parent_folder_id: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<ApiSavedRequest> {
    state
        .command_bus
        .api_request_move(workspace_id, request_id, collection_id, parent_folder_id)
        .await
}

#[tauri::command]
pub async fn api_requests_reorder(
    workspace_id: String,
    collection_id: String,
    parent_folder_id: Option<String>,
    request_ids: Vec<String>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiSavedRequest>> {
    state
        .command_bus
        .api_requests_reorder(workspace_id, collection_id, parent_folder_id, request_ids)
        .await
}

#[tauri::command]
pub async fn api_send_request(
    input: ApiRequestInput,
    state: State<'_, AppState>,
) -> AppResult<ApiResponse> {
    trace_command(
        "api_send_request",
        state.command_bus.send_api_request(input),
    )
    .await
}

#[tauri::command]
pub async fn api_send_request_v2(
    execution_id: String,
    input: ApiRequestInput,
    routing: Option<ApiRoutingInput>,
    temporary_handle: Option<String>,
    temporary_execution_mode: Option<String>,
    terminal_confirmed: Option<bool>,
    state: State<'_, AppState>,
) -> AppResult<RequestExecutionResult> {
    trace_command(
        "api_send_request_v2",
        state.command_bus.send_api_request_via_with_mode(
            &execution_id,
            input,
            None,
            None,
            routing.as_ref(),
            temporary_handle.as_deref(),
            temporary_execution_mode.as_deref().unwrap_or("tcp"),
            terminal_confirmed.unwrap_or(false),
        ),
    )
    .await
}

#[tauri::command]
pub async fn api_cancel_request(
    execution_id: String,
    state: State<'_, AppState>,
) -> AppResult<bool> {
    Ok(state.command_bus.cancel_api_request(&execution_id))
}

#[tauri::command]
pub async fn api_client_preferences_get(
    state: State<'_, AppState>,
) -> AppResult<ApiClientPreferences> {
    state.command_bus.api_client_preferences().await
}

#[tauri::command]
pub async fn api_client_preferences_update(
    preferences: ApiClientPreferences,
    state: State<'_, AppState>,
) -> AppResult<ApiClientPreferences> {
    state
        .command_bus
        .update_api_client_preferences(preferences)
        .await
}

#[tauri::command]
pub async fn api_history_list(
    workspace_id: String,
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiHistoryItem>> {
    state
        .command_bus
        .list_api_history(workspace_id, limit)
        .await
}

#[tauri::command]
pub async fn api_history_page(
    workspace_id: String,
    query: ApiHistoryPageQuery,
    state: State<'_, AppState>,
) -> AppResult<ApiHistoryPage> {
    state
        .command_bus
        .list_api_history_page(workspace_id, query)
        .await
}

#[tauri::command]
pub async fn api_history_detail(
    workspace_id: String,
    history_id: String,
    state: State<'_, AppState>,
) -> AppResult<ApiHistoryDetail> {
    state
        .command_bus
        .api_history_detail(workspace_id, history_id)
        .await
}

#[tauri::command]
pub async fn api_routes_get(
    workspace_id: String,
    request_id: Option<String>,
    environment_id: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<ApiRoutes> {
    state
        .command_bus
        .api_routes(
            &workspace_id,
            request_id.as_deref(),
            environment_id.as_deref(),
        )
        .await
}

#[tauri::command]
pub async fn api_environment_route_set(
    workspace_id: String,
    environment_id: String,
    edit: ApiRouteEdit,
    state: State<'_, AppState>,
) -> AppResult<()> {
    state
        .command_bus
        .set_api_environment_route(&workspace_id, &environment_id, edit)
        .await
}

#[tauri::command]
pub async fn api_request_save(
    input: ApiRequestInput,
    route: Option<ApiRoute>,
    state: State<'_, AppState>,
) -> AppResult<ApiSavedRequest> {
    state
        .command_bus
        .save_api_request_routed(input, route)
        .await
}

#[tauri::command]
pub async fn api_request_update(
    workspace_id: String,
    request_id: String,
    input: ApiRequestInput,
    expected_revision: Option<i64>,
    route: Option<ApiRouteEdit>,
    state: State<'_, AppState>,
) -> AppResult<ApiSavedRequest> {
    state
        .command_bus
        .update_api_request_routed(workspace_id, request_id, input, expected_revision, route)
        .await
}

#[tauri::command]
pub async fn api_saved_requests(
    workspace_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiSavedRequest>> {
    state
        .command_bus
        .list_saved_api_requests(workspace_id)
        .await
}

#[tauri::command]
pub async fn api_request_duplicate(
    workspace_id: String,
    request_id: String,
    state: State<'_, AppState>,
) -> AppResult<ApiSavedRequest> {
    state
        .command_bus
        .duplicate_api_request(workspace_id, request_id)
        .await
}

#[tauri::command]
pub async fn api_request_delete(
    workspace_id: String,
    request_id: String,
    state: State<'_, AppState>,
) -> AppResult<Vec<ApiSavedRequest>> {
    state
        .command_bus
        .delete_api_request(workspace_id, request_id)
        .await
}

/// The selected path is returned only to this desktop runtime, without logging.
#[tauri::command]
pub async fn api_request_file_pick(
    app: AppHandle,
) -> AppResult<Option<unfour_core::models::ApiPickedFile>> {
    let Some(selected) = app.dialog().file().blocking_pick_file() else {
        return Ok(None);
    };
    let path = selected
        .into_path()
        .map_err(|_| AppError::Validation("Invalid selected file".into()))?;
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| AppError::Validation("Invalid selected filename".into()))?
        .to_string();
    let path = path
        .to_str()
        .ok_or_else(|| AppError::Validation("Invalid selected file".into()))?
        .to_string();
    Ok(Some(unfour_core::models::ApiPickedFile { path, name }))
}
