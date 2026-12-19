import { call } from "./invoke";
import type {
  ApiCollection,
  CollectionImportPreview,
  ApiClientPreferences,
  ApiRoute, ApiRouteEdit, ApiRoutes, ApiRoutingInput,
  ApiCollectionExportFormat,
  ApiCollectionExportResult,
  ApiCollectionFolder,
  ApiCollectionImportResult,
  ApiEnvironment,
  ApiHistoryDetail,
  ApiHistoryItem,
  ApiHistoryPage,
  ApiHistoryPageQuery,
  ApiRequestInput,
  ApiSavedRequest,
  KeyValue,
  RequestExecutionResult,
} from "../types";

export function listApiEnvironments(workspaceId: string) {
  return call<ApiEnvironment[]>("api_environments_list", { workspaceId });
}

export function createApiEnvironment(workspaceId: string, name: string) {
  return call<ApiEnvironment>("api_environment_create", { workspaceId, name });
}

export function updateApiEnvironment(
  workspaceId: string,
  environmentId: string,
  name: string,
  variables: KeyValue[],
) {
  return call<ApiEnvironment>("api_environment_update", {
    workspaceId,
    environmentId,
    name,
    variables,
  });
}

export function deleteApiEnvironment(workspaceId: string, environmentId: string) {
  return call<ApiEnvironment[]>("api_environment_delete", {
    workspaceId,
    environmentId,
  });
}

export function activateApiEnvironment(
  workspaceId: string,
  environmentId: string | null,
) {
  return call<ApiEnvironment[]>("api_environment_activate", {
    workspaceId,
    environmentId,
  });
}

export function listApiCollections(workspaceId: string) {
  return call<ApiCollection[]>("api_collection_list", { workspaceId });
}

export function reorderApiCollections(workspaceId: string, collectionIds: string[]) {
  return call<ApiCollection[]>("api_collections_reorder", { workspaceId, collectionIds });
}

export function exportApiCollection(
  workspaceId: string,
  collectionId: string,
  format: ApiCollectionExportFormat,
) {
  return call<ApiCollectionExportResult>("api_collection_export", {
    workspaceId,
    collectionId,
    format,
  });
}

export function previewApiCollectionImport(workspaceId: string) {
  return call<{ content: string; preview: CollectionImportPreview } | null>("api_collection_import_preview", { workspaceId });
}

export function importApiCollection(workspaceId: string, content: string) {
  return call<ApiCollectionImportResult>("api_collection_import", { workspaceId, content });
}

export function createApiCollection(workspaceId: string, name: string) {
  return call<ApiCollection>("api_collection_create", { workspaceId, name });
}

export function renameApiCollection(
  workspaceId: string,
  collectionId: string,
  name: string,
  expectedUpdatedAt?: string,
) {
  return call<ApiCollection>("api_collection_rename", {
    workspaceId,
    collectionId,
    name,
    expectedUpdatedAt,
  });
}

export function deleteApiCollection(workspaceId: string, collectionId: string) {
  return call<ApiCollection[]>("api_collection_delete", {
    workspaceId,
    collectionId,
  });
}

export function listApiCollectionFolders(
  workspaceId: string,
  collectionId?: string | null,
) {
  return call<ApiCollectionFolder[]>("api_collection_folders_list", {
    workspaceId,
    collectionId: collectionId ?? null,
  });
}

export function createApiCollectionFolder(
  workspaceId: string,
  collectionId: string,
  parentFolderId: string | null,
  name: string,
) {
  return call<ApiCollectionFolder>("api_collection_folder_create", {
    workspaceId,
    collectionId,
    parentFolderId,
    name,
  });
}

export function renameApiCollectionFolder(
  workspaceId: string,
  folderId: string,
  name: string,
  expectedUpdatedAt?: string,
) {
  return call<ApiCollectionFolder>("api_collection_folder_rename", {
    workspaceId,
    folderId,
    name,
    expectedUpdatedAt,
  });
}

export function deleteApiCollectionFolder(workspaceId: string, folderId: string) {
  return call<void>("api_collection_folder_delete", {
    workspaceId,
    folderId,
  });
}

export function moveApiCollectionFolder(
  workspaceId: string,
  folderId: string,
  targetParentFolderId: string | null,
) {
  return call<ApiCollectionFolder>("api_collection_folder_move", {
    workspaceId,
    folderId,
    targetParentFolderId,
  });
}

export function reorderApiCollectionFolders(
  workspaceId: string,
  collectionId: string,
  parentFolderId: string | null,
  folderIds: string[],
) {
  return call<ApiCollectionFolder[]>("api_collection_folders_reorder", {
    workspaceId,
    collectionId,
    parentFolderId,
    folderIds,
  });
}

export function moveApiRequest(
  workspaceId: string,
  requestId: string,
  collectionId: string,
  parentFolderId: string | null,
) {
  return call<ApiSavedRequest>("api_request_move", {
    workspaceId,
    requestId,
    collectionId,
    parentFolderId,
  });
}

export function reorderApiRequests(
  workspaceId: string,
  collectionId: string,
  parentFolderId: string | null,
  requestIds: string[],
) {
  return call<ApiSavedRequest[]>("api_requests_reorder", {
    workspaceId,
    collectionId,
    parentFolderId,
    requestIds,
  });
}

export function getApiRoutes(workspaceId: string, requestId?: string | null, environmentId?: string | null) {
  return call<ApiRoutes>("api_routes_get", { workspaceId, requestId, environmentId });
}

export function setApiEnvironmentRoute(workspaceId: string, environmentId: string, edit: ApiRouteEdit) {
  return call<void>("api_environment_route_set", { workspaceId, environmentId, edit });
}

export type TemporaryApiExecutionMode = "tcp" | "terminalCurl";
export type TemporaryApiExecution = { temporaryExecutionMode: TemporaryApiExecutionMode; terminalConfirmed?: boolean };
export function sendApiRequest(executionId: string, input: ApiRequestInput, routing?: ApiRoutingInput, temporaryHandle?: string, temporaryExecution?: TemporaryApiExecution) {
  return call<RequestExecutionResult>("api_send_request_v2", { executionId, input, routing, ...(temporaryHandle && { temporaryHandle }),
    ...(temporaryExecution && { temporaryExecutionMode: temporaryExecution.temporaryExecutionMode, ...(temporaryExecution.terminalConfirmed !== undefined && { terminalConfirmed: temporaryExecution.terminalConfirmed }) }) });
}

export function cancelApiRequest(executionId: string) {
  return call<boolean>("api_cancel_request", { executionId });
}

export function getApiClientPreferences() {
  return call<ApiClientPreferences>("api_client_preferences_get");
}

export function updateApiClientPreferences(preferences: ApiClientPreferences) {
  return call<ApiClientPreferences>("api_client_preferences_update", { preferences });
}

export function saveApiRequest(input: ApiRequestInput, route?: ApiRoute) {
  return call<ApiSavedRequest>("api_request_save", { input, route });
}

export function updateApiRequest(
  workspaceId: string,
  requestId: string,
  input: ApiRequestInput,
  expectedRevision?: number,
  route?: ApiRouteEdit,
) {
  return call<ApiSavedRequest>("api_request_update", {
    workspaceId,
    requestId,
    input,
    expectedRevision,
    route,
  });
}

export function duplicateApiRequest(workspaceId: string, requestId: string) {
  return call<ApiSavedRequest>("api_request_duplicate", { workspaceId, requestId });
}

export function deleteApiRequest(workspaceId: string, requestId: string) {
  return call<ApiSavedRequest[]>("api_request_delete", { workspaceId, requestId });
}

export function listApiHistory(workspaceId: string) {
  return call<ApiHistoryItem[]>("api_history_list", { workspaceId, limit: 50 });
}

export function listApiHistoryPage(workspaceId: string, query: ApiHistoryPageQuery = {}) {
  return call<ApiHistoryPage>("api_history_page", { workspaceId, query });
}

export function getApiHistoryDetail(workspaceId: string, historyId: string) {
  return call<ApiHistoryDetail>("api_history_detail", { workspaceId, historyId });
}

export function listSavedApiRequests(workspaceId: string) {
  return call<ApiSavedRequest[]>("api_saved_requests", { workspaceId });
}

export function pickApiRequestFile() {
  return call<import("../types").ApiPickedFile | null>("api_request_file_pick");
}
