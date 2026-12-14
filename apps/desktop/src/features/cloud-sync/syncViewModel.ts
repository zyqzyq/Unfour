import type { CloudSyncStatus, CloudSyncViewState } from "./syncTypes";

const OFFLINE_ERRORS = new Set([
  "cloud_sync_transport_failed",
  "cloud_sync_server_unavailable",
  "cloud_sync_temporarily_unavailable",
  "cloud_sync_timeout",
]);

const PROTOCOL_ERRORS = new Set([
  "cloud_sync_protocol_incompatible",
  "invalid_api_response",
  "method_not_allowed",
  "not_found",
]);

const COMPATIBILITY_ERRORS = new Set([
  "cloud_sync_compatibility_waiting",
  "protocol_version_unsupported",
  "feature_unsupported",
  "entity_type_unsupported",
  "payload_schema_version_unsupported",
  "field_unsupported",
]);

const INVALID_DATA_ERRORS = new Set([
  "cloud_sync_invalid_data",
  "invalid_sync_entity",
  "invalid_parent_entity",
]);

const REQUEST_REJECTED_ERRORS = new Set([
  "cloud_sync_permanent_failure",
  "cloud_sync_request_rejected",
  "invalid_request",
  "request_error",
]);

const TOO_LARGE_ERRORS = new Set(["request_too_large", "payload_too_large"]);
export const DELETE_GROUP_TOO_LARGE = "cloud_sync_delete_group_too_large";

const OWNERSHIP_ERRORS = new Set([
  "cloud_sync_workspace_owned_by_another_account",
  "cloud_sync_workspace_ownership_ambiguous",
  "cloud_sync_workspace_ownership_invariant",
]);

const AUTH_ERRORS = new Set([
  "unauthorized",
  "cloud_sync_unauthorized",
  "cloud_sync_not_authenticated",
]);

const CAPABILITY_ERRORS = new Set([
  "cloud_sync_entitlement_required",
]);

export function getCloudSyncViewState(
  status: CloudSyncStatus,
  globalEnabled: boolean | null,
): CloudSyncViewState {
  const binding = status.binding;
  if (!binding) return "local_only";
  if (!binding.syncEnabled || binding.state === "paused") return "paused";
  if (globalEnabled === false) return "globally_paused";
  if (status.conflictCount > 0 || binding.state === "conflict") return "attention";
  if (status.deadCount > 0) return "attention";
  const errorState = getErrorViewState(binding.lastError);
  if (errorState) return errorState;
  if (binding.state === "error") return "attention";
  if (binding.lastError) return "attention";
  return syncInProgress(status, binding) ? "syncing" : "synced";
}

function getErrorViewState(error: string | null): CloudSyncViewState | null {
  if (!error) return null;
  if (AUTH_ERRORS.has(error)) return "auth_required";
  if (CAPABILITY_ERRORS.has(error)) return "capability_required";
  if (OFFLINE_ERRORS.has(error)) return "offline";
  return null;
}

function syncInProgress(status: CloudSyncStatus, binding: NonNullable<CloudSyncStatus["binding"]>) {
  return status.running
    || binding.initialConfirmed < binding.initialTotal
    || ["preparing", "uploading", "downloading", "reconciling"].includes(binding.state)
    || status.pendingCount + status.uncertainCount + status.inFlightCount > 0;
}

export function canRetryWorkspace(state: CloudSyncViewState, status?: CloudSyncStatus): boolean {
  if (["offline", "auth_required", "capability_required"].includes(state)) return true;
  if (status?.deadCount || status?.conflictCount) return false;
  if (state === "syncing") {
    // Accepting the last cloud deletion leaves the remaining tree queued
    // for reconciliation, with no worker running until the next tick.
    return status?.binding?.state === "reconciling" && status.pendingCount > 0 && !status.running;
  }
  return state === "attention";
}

export function viewStateTone(state: CloudSyncViewState): "neutral" | "success" | "warning" | "danger" {
  if (state === "synced") return "success";
  if (state === "attention") return "danger";
  if (state === "auth_required") return "danger";
  if (state === "capability_required") return "warning";
  if (["syncing", "offline"].includes(state)) return "warning";
  return "neutral";
}

export function syncErrorMessageKey(code: string): string {
  if (code === "cloud_sync_flow_payload_too_large") return "flow.syncPayloadTooLarge";
  if (code === "cloud_sync_flow_unsafe_definition") return "flow.syncUnsafeDefinition";
  if (["cloud_sync_transport_failed", "cloud_sync_temporarily_unavailable", "cloud_sync_timeout"].includes(code)) {
    return "cloudSync.errors.network";
  }
  if (code === "cloud_sync_server_unavailable") return "cloudSync.errors.server";
  if (PROTOCOL_ERRORS.has(code)) return "cloudSync.errors.protocol";
  if (COMPATIBILITY_ERRORS.has(code)) return "cloudSync.errors.compatibilityWaiting";
  if (INVALID_DATA_ERRORS.has(code)) return "cloudSync.errors.invalidData";
  if (REQUEST_REJECTED_ERRORS.has(code)) return "cloudSync.errors.requestRejected";
  if (TOO_LARGE_ERRORS.has(code)) return "cloudSync.errors.tooLarge";
  if (code === DELETE_GROUP_TOO_LARGE) return "cloudSync.errors.deleteGroupTooLarge";
  if (code === "operation_id_reuse") return "cloudSync.errors.operationIdReuse";
  if (code === "secret_value_not_allowed") return "cloudSync.errors.secretRejected";
  if (code === "cloud_sync_context_unavailable") return "cloudSync.errors.context";
  if (code === "cloud_sync_entitlement_required") return "cloudSync.errors.capability";
  if (["cloud_sync_unauthorized", "cloud_sync_not_authenticated"].includes(code)) return "cloudSync.errors.relogin";
  if (code === "account_not_signed_in") return "cloudSync.errors.signedOut";
  if (code === "cloud_sync_workspace_name_conflict") return "cloudSync.errors.workspaceNameConflict";
  if (code === "cloud_sync_safe_replace_unavailable") return "cloudSync.errors.safeReplaceUnavailable";
  if (code === "cloud_sync_not_found") return "cloudSync.errors.workspaceNotFound";
  if (code === "cloud_sync_workspace_deleted") return "cloudSync.errors.workspaceDeleted";
  if (code === "cloud_sync_snapshot_required") return "cloudSync.errors.snapshotRequired";
  if (code === "cloud_sync_storage_failed") return "cloudSync.errors.storage";
  if (code === "cloud_sync_core_apply_failed") return "cloudSync.errors.localApply";
  if (code === "cloud_sync_account_changed") return "cloudSync.errors.accountChanged";
  if (code === "cloud_sync_conflict_changed") return "cloudSync.errors.conflictChanged";
  if (code === "cloud_sync_conflict") return "cloudSync.errors.conflict";
  if (code === "cloud_sync_local_workspace_not_empty") return "cloudSync.errors.localWorkspaceNotEmpty";
  if (code === "cloud_sync_cloud_workspace_not_empty") return "cloudSync.errors.cloudWorkspaceNotEmpty";
  if (code === "cloud_sync_dead_letter_blocked") return "cloudSync.errors.deadLetterBlocked";
  if (OWNERSHIP_ERRORS.has(code)) return "cloudSync.errors.ownership";
  return "cloudSync.errors.generic";
}
