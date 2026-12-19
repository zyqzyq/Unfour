export type KeyValue = {
  key: string;
  value: string;
  enabled: boolean;
};

export type ApiEnvironment = {
  id: string;
  workspaceId: string;
  name: string;
  variables: KeyValue[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ApiCollection = {
  id: string;
  workspaceId: string;
  name: string;
  sortOrder: number;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ApiCollectionExportFormat = "json" | "yaml" | "unfour" | "postman";

export type OpenApiImportTarget = {
  method: string;
  path: string;
  source: "original" | "operation" | "path" | "root" | "none";
  origin: string | null;
  serverCount: number;
  pathParameters: string[];
  reviewScripts: boolean;
  reviewAuth: boolean;
};

export type CollectionImportPreview = {
  conflict: boolean;
  targetName: string;
  format: "unfour" | "postman" | "openapi";
  name: string;
  folderCount: number;
  requestCount: number;
  scriptCount: number;
  variables: string[];
  warnings: string[];
  targets?: OpenApiImportTarget[];
};

export type ApiCollectionExportResult = {
  saved: boolean;
};

export type ApiCollectionImportResult = {
  imported: boolean;
  collection: ApiCollection | null;
  folderCount: number;
  requestCount: number;
};

export type ApiCollectionFolder = {
  id: string;
  workspaceId: string;
  collectionId: string;
  parentFolderId: string | null;
  name: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

/** Transient desktop binding, joined to the safe body definition by id. */
export type ApiMultipartRuntimePart = { id: string; filePath: string };
export type ApiPickedFile = { path: string; name: string };

export type ApiRequestInput = {
  multipartParts?: ApiMultipartRuntimePart[];
  workspaceId: string;
  name?: string;
  parentFolderId?: string | null;
  collectionId?: string | null;
  authJson?: string;
  method: string;
  url: string;
  headers: KeyValue[];
  query: KeyValue[];
  body?: string;
  bodyKind: string;
  timeoutMs?: number | null;
  preRequestScript?: string | null;
  postResponseScript?: string | null;
  scriptSchemaVersion?: number;
  temporaryVariables?: KeyValue[];
};

export type ApiClientPreferences = {
  requestTimeoutMs: number;
};

export type TerminalCurlTiming = {
  prepareMs: number;
  inputMs: number;
  inputWireBytes?: number;
  inputBurst?: boolean;
  inputAckCount: number;
  inputAckWaitMs: number;
  executionAndOutputMs: number;
  curlStartTransferMs: number | null;
  curlTotalMs: number | null;
  restoreMs: number;
};

export type ApiResponse = {
  terminalTiming?: TerminalCurlTiming;
  /** Non-fatal completion warnings; absent in older responses. */
  warnings?: string[];
  requestSnapshot?: ApiExecutedRequestSnapshot | null;
  /** Empty when the complete HTTP response could not be recorded in history. */
  historyId: string;
  status: number;
  statusText: string;
  headers: KeyValue[];
  body: string;
  durationMs: number;
};

/** Backend-sanitized initial HTTP request; never a replayable template. */
export type ApiExecutedRequestSnapshot = Pick<ApiRequestInput, "method" | "url" | "headers" | "query" | "bodyKind"> & { body?: string | null };

export type ApiHistorySummary = {
  id: string;
  workspaceId: string;
  name: string | null;
  method: string;
  url: string;
  status: number | null;
  durationMs: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ApiHistoryCursor = Pick<ApiHistorySummary, "createdAt" | "id">;

export type ApiHistoryPageQuery = {
  search?: string;
  cursor?: ApiHistoryCursor | null;
  limit?: number;
};

export type ApiHistoryPage = {
  items: ApiHistorySummary[];
  nextCursor: ApiHistoryCursor | null;
};

export type ApiHistoryItem = ApiHistorySummary & {
  deletedAt: string | null;
  revision: number;
  syncStatus: string;
  remoteId: string | null;
};

export type ApiHistoryDetail = {
  id: string;
  workspaceId: string;
  name: string | null;
  method: string;
  url: string;
  requestHeadersJson: string;
  requestQueryJson: string;
  requestBody: string | null;
  requestBodyKind: string;
  status: number | null;
  durationMs: number | null;
  responseHeadersJson: string;
  responseBodyPreview: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  syncStatus: string;
  remoteId: string | null;
};

export type ApiSavedRequest = {
  id: string;
  workspaceId: string;
  name: string;
  collectionId: string;
  parentFolderId: string | null;
  sortOrder: number;
  authJson?: string;
  method: string;
  url: string;
  headersJson: string;
  queryJson: string;
  body: string | null;
  bodyKind: string;
  settingsJson: string;
  preRequestScript: string | null;
  postResponseScript: string | null;
  scriptSchemaVersion: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  syncStatus: string;
  remoteId: string | null;
};

export type ScriptExecutionStatus = "skipped" | "success" | "failed" | "timeout";
export type ScriptConsoleLevel = "log" | "warn" | "error";
export type ScriptErrorKind = "runtime" | "timeout" | "validation" | "limit";

export type ScriptConsoleEntry = {
  level: ScriptConsoleLevel;
  message: string;
  sequence: number;
};

export type ScriptTestResult = {
  name: string;
  passed: boolean;
  errorMessage: string | null;
  durationMs: number;
};

export type ScriptError = {
  kind: ScriptErrorKind;
  code: string;
  message: string;
};

export type ScriptExecutionResult = {
  status: ScriptExecutionStatus;
  durationMs: number;
  console: ScriptConsoleEntry[];
  tests: ScriptTestResult[];
  error: ScriptError | null;
};

export type RequestExecutionResult = {
  response: ApiResponse | null;
  httpError: string | null;
  httpErrorCode: string | null;
  httpRequestMayHaveBeenSent?: boolean;
  preRequest: ScriptExecutionResult;
  postResponse: ScriptExecutionResult;
  /** Non-fatal completion warnings; absent in older responses. */
  warnings?: string[];
};
export type ApiRoute = { mode: "inherit" } | { mode: "direct" } | { mode: "ssh"; sshConnectionId: string };
export type ApiRouteEdit = { expected: ApiRoute; route: ApiRoute };

export interface ApiRoutes {
  request: ApiRoute;
  environment: ApiRoute;
  effective: ApiRoute;
  environmentId: string | null;
}

export interface ApiRoutingInput {
  requestId?: string | null;
  route?: ApiRoute;
  expectedEnvironmentId: string | null;
  expectedEffective: ApiRoute;
  expectedSshRevision?: number;
  expectedVariables?: {
    workspace: Record<string, number>;
    environment: Record<string, number>;
  };
}
