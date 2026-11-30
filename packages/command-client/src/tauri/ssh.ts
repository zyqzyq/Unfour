import { Channel, invoke } from "@tauri-apps/api/core";
import { bindTemporaryHandle, temporaryRouteArgs } from "./session-routes";
import { call, isTauriRuntime } from "./invoke";
import type {
  SshCloseInput,
  SshCommandHistoryEntry,
  SshCommandHistoryQuery,
  SshConnectInput,
  SshConnection,
  SshConnectionInput,
  SshHostFingerprintInfo,
  SshHostKeyInput,
  SshHostKeyResetResult,
  SshKnownHostsExportInput,
  SshKnownHostsExportResult,
  SshKnownHostsImportInput,
  SshKnownHostsImportResult,
  SshLogExport,
  SshLogExportInput,
  SshReconnectCancelInput,
  SshResizeInput,
  SshSessionEvent,
  SshSessionInput,
  SshSessionSummary,
  SshTestResult,
  SshZmodemCancelInput,
  SshZmodemSessionInput,
  SshZmodemStartInput,
  SshZmodemTransfer,
  SshTask,
  SshTaskCancelInput,
  SshTaskCleanupInput,
  SshTaskCleanupResult,
  SshTaskDetail,
  SshTaskRun,
  SshTaskRunEvent,
  SshTaskRunInput,
  SshTaskSaveInput,
  SshTasksReorderInput,
  SftpCancelTransferInput,
  SftpDeleteInput,
  SftpDirectoryListing,
  SftpFileEntry,
  SftpMutationResult,
  SftpOpenResult,
  SftpPathInput,
  SftpTextPreview,
  SftpRenameInput,
  SftpSessionInput,
  SftpTransferInput,
  SftpTransferState,
} from "../types";

export function listSshTasks(workspaceId: string) {
  return call<SshTask[]>("ssh_tasks_list", { workspaceId });
}

export function reorderSshTasks(input: SshTasksReorderInput) {
  return call<SshTask[]>("ssh_tasks_reorder", { input });
}

export function getSshTask(workspaceId: string, taskId: string) {
  return call<SshTaskDetail>("ssh_task_get", { workspaceId, taskId });
}

export function saveSshTask(input: SshTaskSaveInput) {
  const { expectedSnapshot, ...payload } = input;
  return call<SshTaskDetail>("ssh_task_save", { input: payload, expectedSnapshot });
}

export function duplicateSshTask(workspaceId: string, taskId: string) {
  return call<SshTaskDetail>("ssh_task_duplicate", { workspaceId, taskId });
}

export function deleteSshTask(workspaceId: string, taskId: string) {
  return call<void>("ssh_task_delete", { workspaceId, taskId });
}

export function runSshTask(input: SshTaskRunInput) {
  return call<SshTaskRun>("ssh_task_run", { input, ...(input.connectionId && temporaryRouteArgs("ssh", input.workspaceId, input.connectionId)) });
}

/** The handle is a one-run target, never a saved connection or task binding. */
export type TemporaryTaskExecutionMode = "exec" | "terminal";
export function runTemporarySshTask(input: SshTaskRunInput, handle: string, executionMode?: TemporaryTaskExecutionMode) {
  return call<SshTaskRun>("ssh_temporary_task_run", { input: { ...input, connectionId: null }, handle, ...(executionMode && { executionMode }) });
}

export function isTemporarySshTaskRun(run: SshTaskRun) {
  return run.warnings?.includes("SSH_TASK_TEMPORARY_RUN") ?? false;
}

export function cancelSshTaskRun(input: SshTaskCancelInput) {
  return call<SshTaskRun>("ssh_task_run_cancel", { input });
}

export function interruptLegacySshTaskRun(workspaceId: string, runId: string) {
  return call<SshTaskRun>("ssh_task_run_interrupt_legacy", { workspaceId, runId });
}

export function listSshTaskRuns(workspaceId: string, taskId: string) {
  return call<SshTaskRun[]>("ssh_task_runs_list", { workspaceId, taskId });
}

export function readSshTaskRunLog(workspaceId: string, runId: string, stepNavigation = false) {
  return call<string>("ssh_task_run_log_read", { workspaceId, runId, stepNavigation });
}

export function clearSshTaskRuns(input: SshTaskCleanupInput) {
  return call<SshTaskCleanupResult>("ssh_task_runs_clear", { input });
}

export function listSshConnections(workspaceId: string) {
  return call<SshConnection[]>("ssh_connections_list", { workspaceId });
}

export async function saveSshConnection(input: SshConnectionInput) {
  const { expectedSnapshot, temporaryHandle, ...payload } = input;
  const saved = await call<SshConnection>("ssh_connection_save", { input: payload, expectedSnapshot });
  if (temporaryHandle !== undefined) bindTemporaryHandle("ssh", input.workspaceId, saved.id, temporaryHandle);
  return saved;
}

export function testSshConnection(input: SshConnectionInput) {
  const { temporaryHandle, ...payload } = input;
  return call<SshTestResult>("ssh_connection_test", { input: payload, ...(temporaryHandle && { temporaryHandle }) });
}

export async function deleteSshConnection(workspaceId: string, connectionId: string) {
  const remaining = await call<SshConnection[]>("ssh_connection_delete", {
    workspaceId,
    connectionId,
  });
  bindTemporaryHandle("ssh", workspaceId, connectionId, null);
  return remaining;
}

export function connectSshSession(input: SshConnectInput, sourceSessionId?: string) {
  return call<SshSessionSummary>("ssh_session_connect", { input,
    ...(sourceSessionId ? { sourceSessionId } : temporaryRouteArgs("ssh", input.workspaceId, input.connectionId)) });
}

export function listSshSessions(workspaceId: string) {
  return call<SshSessionSummary[]>("ssh_sessions_list", { workspaceId });
}

export function getSshSessionHistory(input: SshCloseInput) {
  return call<SshSessionEvent[]>("ssh_session_history", { input });
}

export function listSshCommandHistory(query: SshCommandHistoryQuery) {
  return call<SshCommandHistoryEntry[]>("ssh_command_history_list", { query });
}

export function sendSshInput(input: SshSessionInput) {
  return call<SshSessionEvent>("ssh_session_input", { input });
}

export function resizeSshSession(input: SshResizeInput) {
  return call<SshSessionEvent>("ssh_session_resize", { input });
}

export function closeSshSession(input: SshCloseInput) {
  return call<SshSessionSummary>("ssh_session_close", { input });
}

export function cancelSshReconnect(input: SshReconnectCancelInput) {
  return call<SshSessionSummary>("ssh_session_reconnect_cancel", { input });
}

export function exportSshLog(input: SshLogExportInput) {
  return call<SshLogExport>("ssh_session_log_export", { input });
}

export function getSshHostFingerprint(input: SshHostKeyInput) {
  return call<SshHostFingerprintInfo | null>("ssh_host_key_get", { input });
}

export function resetSshHostFingerprint(input: SshHostKeyInput) {
  return call<SshHostKeyResetResult>("ssh_host_key_reset", { input });
}

export function listSshHostFingerprints(workspaceId: string) {
  return call<SshHostFingerprintInfo[]>("ssh_host_key_list", { workspaceId });
}

export function importSshKnownHosts(input: SshKnownHostsImportInput) {
  return call<SshKnownHostsImportResult>("ssh_known_hosts_import", { input });
}

export function exportSshKnownHosts(input: SshKnownHostsExportInput) {
  return call<SshKnownHostsExportResult>("ssh_known_hosts_export", { input });
}

export function openSftp(input: SftpSessionInput) {
  return call<SftpOpenResult>("ssh_sftp_open", { input });
}

export function getSshZmodemState(input: SshZmodemSessionInput) {
  if (!isTauriRuntime()) return Promise.resolve(null);
  return call<SshZmodemTransfer | null>("ssh_zmodem_state", { input });
}

export function startSshZmodem(input: SshZmodemStartInput) {
  return call<SshZmodemTransfer>("ssh_zmodem_start", { input });
}

export function cancelSshZmodem(input: SshZmodemCancelInput) {
  return call<SshZmodemTransfer>("ssh_zmodem_cancel", { input });
}

export function listSftpDirectory(input: SftpPathInput) {
  return call<SftpDirectoryListing>("ssh_sftp_list_directory", { input });
}

export function previewSftpText(input: SftpPathInput) {
  return call<SftpTextPreview>("ssh_sftp_preview_text", { input });
}

export function statSftpPath(input: SftpPathInput) {
  return call<SftpFileEntry>("ssh_sftp_stat", { input });
}

export function createSftpDirectory(input: SftpPathInput) {
  return call<SftpMutationResult>("ssh_sftp_create_directory", { input });
}

export function renameSftpPath(input: SftpRenameInput) {
  return call<SftpMutationResult>("ssh_sftp_rename", { input });
}

export function deleteSftpPath(input: SftpDeleteInput) {
  return call<SftpMutationResult>("ssh_sftp_delete", { input });
}

export function downloadSftpFile(input: SftpTransferInput) {
  return call<SftpTransferState>("ssh_sftp_download", { input });
}

export function uploadSftpFile(input: SftpTransferInput) {
  return call<SftpTransferState>("ssh_sftp_upload", { input });
}

export function cancelSftpTransfer(input: SftpCancelTransferInput) {
  return call<SftpTransferState>("ssh_sftp_cancel_transfer", { input });
}

export function listSftpTransfers(input: SftpSessionInput) {
  return call<SftpTransferState[]>("ssh_sftp_transfers_list", { input });
}

export type SshTerminalDataPayload = {
  sessionId: string;
  data: string;
  status?: SshSessionSummary["status"] | null;
  reconnectAttempt?: number;
};

/**
 * Subscribe to live SSH terminal output over a Tauri IPC `Channel` (the same
 * reliable transport used by commands) rather than the event system. High-rate
 * Tauri events stall WebView2 event delivery on Windows under a full-screen
 * redraw burst (vim/less/top), which silently freezes the terminal; channels
 * do not have that failure mode. Returns a disposer that detaches the handler.
 * A no-op outside the Tauri runtime (browser mock mode polls history instead).
 */
export function registerSshTerminalChannel(
  onMessage: (payload: SshTerminalDataPayload) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return Promise.resolve(() => {});
  }
  const channel = new Channel<SshTerminalDataPayload>();
  channel.onmessage = onMessage;
  return invoke<void>("ssh_register_terminal_channel", { channel })
    .then(() => () => {
      channel.onmessage = () => {};
    })
    .catch(() => () => {
      channel.onmessage = () => {};
    });
}

export function registerSftpTransferChannel(
  onMessage: (payload: SftpTransferState) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return Promise.resolve(() => {});
  }
  const channel = new Channel<SftpTransferState>();
  channel.onmessage = onMessage;
  return invoke<void>("ssh_register_sftp_transfer_channel", { channel })
    .then(() => () => {
      channel.onmessage = () => {};
    })
    .catch(() => () => {
      channel.onmessage = () => {};
    });
}

export function registerSshTaskRunChannel(
  onMessage: (payload: SshTaskRunEvent) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return Promise.resolve(() => {});
  }
  const channel = new Channel<SshTaskRunEvent>();
  channel.onmessage = onMessage;
  return invoke<void>("ssh_register_task_run_channel", { channel })
    .then(() => () => {
      channel.onmessage = () => {};
    })
    .catch(() => () => {
      channel.onmessage = () => {};
    });
}
