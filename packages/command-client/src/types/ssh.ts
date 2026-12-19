export type SshAuthKind = "password" | "private-key" | "none";

export type SshConnectionInput = {
  /** Runtime-only editor choice. Never included in the saved definition. */
  temporaryHandle?: string | null;
  expectedSnapshot?: SshConnection;
  id?: string;
  workspaceId: string;
  name: string;
  host: string;
  port?: number | null;
  username: string;
  authKind: SshAuthKind;
  keyPath?: string | null;
  credentialRef?: string | null;
  /** Plaintext password / key passphrase; stored in the OS keychain on save,
   * never persisted to SQLite. Leave null when editing to keep the saved one. */
  secret?: string | null;
};

export type CredentialCreateInput = {
  workspaceId: string;
  kind: string;
  label: string;
  secret: string;
};

export type CredentialDeleteInput = {
  workspaceId: string;
  credentialRef: string;
};

export type CredentialInspectInput = {
  workspaceId: string;
  credentialRef: string;
};

export type CredentialRotateInput = {
  workspaceId: string;
  credentialRef: string;
  secret: string;
};

export type CredentialMetadata = {
  workspaceId: string;
  kind: string;
  label: string;
  credentialRef: string;
};

export type SshConnection = {
  id: string;
  workspaceId: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authKind: SshAuthKind;
  keyPath: string | null;
  credentialRef: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  syncStatus: string;
  remoteId: string | null;
};

export type SshTestResult = {
  ok: boolean;
  message: string;
};

export type SshConnectInput = {
  workspaceId: string;
  connectionId: string;
  cols?: number | null;
  rows?: number | null;
  /**
   * Transient credential override for validating a not-yet-saved secret (e.g.
   * the "test connection" action). When omitted, the saved keychain credential
   * is used. Never persisted.
   */
  secret?: string | null;
};

export type SshSessionInput = {
  workspaceId: string;
  sessionId: string;
  data: string;
};

export type SshResizeInput = {
  workspaceId: string;
  sessionId: string;
  cols: number;
  rows: number;
};

export type SshCloseInput = {
  workspaceId: string;
  sessionId: string;
};

export type SshReconnectCancelInput = {
  workspaceId: string;
  sessionId: string;
};

export type SshLogExportInput = {
  workspaceId: string;
  sessionId: string;
};

export type SshSessionSummary = {
  zmodemOffered?: boolean;
  /** Response-only. Absent when activity recording succeeded or the field is from an older client. */
  warnings?: string[];
  sessionId: string;
  workspaceId: string;
  connectionId: string;
  status: "connected" | "degraded" | "reconnecting" | "disconnected" | "failed";
  reconnectAttempt: number;
  authKind: SshAuthKind;
  host: string;
  username: string;
  cols: number;
  rows: number;
  createdAt: string;
  updatedAt: string;
};

export type SshSessionEvent = {
  sessionId: string;
  kind: "input" | "output" | "resize" | "close";
  data: string;
  createdAt: string;
};

export type SshCommandHistoryEntry = {
  id: string;
  workspaceId: string;
  connectionId: string;
  sessionId: string | null;
  command: string;
  cwd: string | null;
  exitCode: number | null;
  durationMs: number | null;
  redacted: boolean;
  executedAt: string;
};

export type SshCommandHistoryQuery = {
  workspaceId: string;
  connectionId?: string | null;
  search?: string | null;
  limit?: number | null;
  includeRedacted?: boolean;
  since?: string | null;
  until?: string | null;
};

export type SshLogExport = {
  sessionId: string;
  filename: string;
  content: string;
  lineCount: number;
  redacted: boolean;
};

export type SshHostKeyInput = {
  workspaceId: string;
  host: string;
  port: number;
};

export type SshHostKeyResetResult = {
  deleted: boolean;
  warnings?: string[];
};

export type SshHostFingerprintInfo = {
  workspaceId: string;
  host: string;
  port: number;
  fingerprint: string;
  createdAt: string;
};

export type SshKnownHostsImportInput = {
  workspaceId: string;
  content: string;
};

export type SshKnownHostsExportInput = {
  workspaceId: string;
};

export type SshKnownHostsImportResult = {
  warnings?: string[];
  imported: number;
  skipped: number;
  errors: string[];
};

export type SshKnownHostsExportResult = {
  content: string;
  entryCount: number;
};

export type SftpSessionInput = {
  workspaceId: string;
  sessionId: string;
};

export type SshZmodemSessionInput = SshCloseInput;

export type SshZmodemStartInput = SshZmodemSessionInput & {
  generation: string;
  transferId: string | null;
  localPaths: string[];
};

export type SshZmodemCancelInput = SshZmodemSessionInput & { transferId: string };

export type SshZmodemTransfer = SshZmodemSessionInput & {
  generation: string;
  transferId: string;
  status: "idle" | "offered" | "starting" | "transferring" | "completed" | "cancelled" | "failed" | "recovery_required";
  canDrop: boolean;
  fileName: string | null;
  transferredBytes: number;
  totalBytes: number;
  fileIndex: number;
  fileCount: number;
  skippedFiles: number;
  errorCode: string | null;
};

export type SftpOpenResult = SftpSessionInput & {
  connectionId: string;
  homePath: string;
};

/** Ephemeral remote content; never persist or log this response. */
export type SftpTextPreview = { content: string; size: number };

export type SftpPathInput = SftpSessionInput & {
  path: string;
};

export type SftpRenameInput = SftpSessionInput & {
  oldPath: string;
  newPath: string;
};

export type SftpDeleteInput = SftpPathInput & {
  isDirectory: boolean;
};

/** Successful mkdir, rename, or delete. Absent warnings mean recording succeeded. */
export type SftpMutationResult = {
  warnings?: string[];
};

export type SftpFileKind = "directory" | "file" | "symlink" | "other";

export type SftpFileEntry = {
  name: string;
  path: string;
  kind: SftpFileKind;
  size: number;
  modifiedAt: string | null;
  permissions: string | null;
  linkTarget: string | null;
};

export type SftpDirectoryListing = SftpSessionInput & {
  connectionId: string;
  path: string;
  entries: SftpFileEntry[];
};

export type SftpTransferInput = SftpSessionInput & {
  localPath: string;
  remotePath: string;
  overwrite?: boolean;
};

export type SftpCancelTransferInput = {
  workspaceId: string;
  transferId: string;
};

export type SftpTransferStatus =
  | "uncertain"
  | "pending"
  | "running"
  | "success"
  | "failed"
  | "cancelled";

export type SftpTransferState = SftpSessionInput & {
  /** Non-fatal completion warnings; absent on progress events and older responses. */
  warnings?: string[];
  transferId: string;
  connectionId: string;
  direction: "upload" | "download";
  localPath: string;
  remotePath: string;
  transferredBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
  status: SftpTransferStatus;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
};

export type SshTask = {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type SshTaskStepType = "command" | "upload" | "download";

export type SshTaskCommandConfig = {
  command: string;
  terminalOutput?: boolean;
  workingDirectory: string;
  timeoutSeconds: number;
  continueOnError: boolean;
};

export type SshTaskUploadConfig = {
  localPath: string;
  remotePath: string;
  overwrite: boolean;
};

export type SshTaskDownloadConfig = {
  remotePath: string;
  localPath: string;
  overwrite: boolean;
};

export type SshTaskStepConfig =
  | SshTaskCommandConfig
  | SshTaskUploadConfig
  | SshTaskDownloadConfig;

export type SshTaskStep = {
  id: string;
  workspaceId: string;
  taskId: string;
  name: string;
  stepType: SshTaskStepType;
  position: number;
  enabled: boolean;
  configVersion: number;
  configJson: SshTaskStepConfig;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type SshTaskLocalBinding = {
  taskId: string;
  workspaceId: string;
  defaultConnectionId: string | null;
  lastUsedConnectionId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SshTaskDetail = {
  task: SshTask;
  steps: SshTaskStep[];
  localBinding: SshTaskLocalBinding | null;
  /** Enabled template inputs from the task engine scanner. */
  detectedInputs: string[];
};

export type SshTaskStepInput = {
  id?: string;
  name: string;
  stepType: SshTaskStepType;
  position: number;
  enabled: boolean;
  configVersion?: number;
  configJson: SshTaskStepConfig;
};

export type SshTaskSaveInput = {
  expectedSnapshot?: SshTaskDetail;
  id?: string;
  workspaceId: string;
  name: string;
  description: string;
  defaultConnectionId: string | null;
  steps: SshTaskStepInput[];
};

export type SshTasksReorderInput = {
  workspaceId: string;
  taskIds: string[];
};

export type SshTaskInputSource = "manual" | "workspace" | "environment";

export type SshTaskRunContextInput = {
  environmentId: string | null;
  taskVersion: string;
  environmentUpdatedAt: string | null;
  inputSources: Record<string, SshTaskInputSource>;
  inputVersions?: Record<string, { id: string; revision: number }>;
};

export type SshTaskRunContext = {
  version: 1;
  environmentId: string | null;
  taskVersion: string;
  environmentUpdatedAt: string | null;
  inputs: Record<string, { source: SshTaskInputSource; secret?: boolean; value?: string }>;
};

export type SshTaskRunInput = {
  context?: SshTaskRunContextInput;
  workspaceId: string;
  taskId: string;
  connectionId: string | null;
  inputs: Record<string, string>;
  secretInputNames: string[];
};

export type SshTaskCancelInput = {
  workspaceId: string;
  runId: string;
};

export type SshTaskRunStatus = "running" | "success" | "failed" | "cancelled";

export type SshTaskRun = {
  legacyRecoveryAvailable?: boolean;
  context?: SshTaskRunContext | null;
  /** Non-fatal completion warnings; absent in older responses. */
  warnings?: string[];
  id: string;
  workspaceId: string;
  taskId: string;
  connectionId: string | null;
  status: SshTaskRunStatus;
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
  logPath: string;
};

export type SshTaskRunEvent = {
  workspaceId: string;
  temporary?: boolean;
  runId: string;
  taskId: string;
  kind: "run" | "step" | "output" | "transfer" | "terminal";
  stepId: string | null;
  stepName: string | null;
  stepType: SshTaskStepType | null;
  position: number | null;
  status: SshTaskRunStatus | "success" | "failed" | "cancelled" | null;
  stream: "stdout" | "stderr" | "command" | "diagnostic" | null;
  data: string | null;
  exitCode: number | null;
  durationMs: number | null;
  direction: "upload" | "download" | null;
  transferredBytes: number | null;
  totalBytes: number | null;
  bytesPerSecond: number | null;
  error: string | null;
  createdAt: string;
};

export type SshTaskCleanupInput = {
  workspaceId: string;
  taskId: string | null;
};

export type SshTaskCleanupResult = {
  warnings?: string[];
  deletedRuns: number;
  deletedLogs: number;
};
