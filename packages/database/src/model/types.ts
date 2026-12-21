import type {
  DatabaseBrowseResult,
  DatabaseCellValue,
  DatabaseConnectionStamp,
  DatabaseConnection,
  DatabaseQueryResult,
  DatabaseScriptInput,
  DatabaseStatementResult,
  DatabaseSchema,
  DatabaseTable,
  SavedSqlInput,
} from "@unfour/command-client";

export type TableEditing = {
  canInsert: boolean;
  canUpdateDelete: boolean;
  canEditRow?: (row: Array<string | null>) => boolean;
  pending: boolean;
  pendingChanges: PendingTableChange[];
  previewSql: string;
  primaryKeyColumns: string[];
  rowKey: (row: Array<string | null>) => string;
  onApply: () => void;
  onDeleteRow: (row: Array<string | null>, rowKey?: string) => void;
  trackDraft?: () => () => void;
  onInsertRow: (values: DatabaseCellValue[]) => void;
  onRevert: () => void;
  onUpdateCell: (
    row: Array<string | null>,
    columnName: string,
    value: DatabaseCellValue,
    rowKey?: string,
  ) => void;
};

export type PendingTableChange = {
  id: string;
  operation: "insert" | "update" | "delete";
  originalValues: DatabaseCellValue[];
  primaryKey: DatabaseCellValue[];
  rowKey: string;
  values: DatabaseCellValue[];
};

export type DatabaseTableViewState = {
  browseSql?: string;
  sqlitePrimaryKeys?: (DatabaseCellValue[] | null)[];
  sqliteCellTypes?: DatabaseBrowseResult["sqliteCellTypes"];
  totalRowsExact?: boolean;
  hasMore?: boolean;
  pageIndex: number;
  pageSize: number;
  readOnly: boolean;
  tableName: string;
  totalRows: number;
};

export type DatabaseConnectionStatus = "disconnected" | "connecting" | "connected" | "failed";

export type DatabaseConnectionSessionState = {
  message?: string | null;
  serverVersion?: string | null;
  status: DatabaseConnectionStatus;
  updatedAt?: string;
};

export type SqlHistoryEntry = {
  catalog?: string | null;
  schema?: string | null;
  affectedRows?: number;
  classification?: string;
  connectionId: string | null;
  connectionName: string;
  durationMs?: number;
  error?: string;
  executedAt: string;
  id: string;
  rowCount?: number;
  sql: string;
  status: "success" | "failed";
};

// Explicit execution context for a query window. `connectionId` identifies the
// datasource; `catalog`/`schema` define the initial default namespace applied
// server-side. SQL can still use qualified references or change session state.
export type QueryContext = {
  connectionId: string | null;
  catalog: string | null;
  schema: string | null;
};

export type DatabaseResultTab = "results" | "messages" | "logs" | "history";

/** Options for Run All / Run Selected / Explain from the SQL editor. */
export type RunSqlOptions = {
  explain?: boolean;
  cancelConfirmation?: boolean;
  /** Used by Explain (current statement). Ignored for Run All and Run Selected. */
  cursorOffset?: number;
  /** `all` always executes the full editor script. `current` is Explain-only. */
  mode?: "current" | "all";
  /** Continue a paused batch after CONFIRMATION_REQUIRED. */
  resume?: boolean;
  /** Run Selected payload. Ignored when `mode` is `all`. */
  sql?: string;
};

export type DatabaseStructureTab = "ddl" | "indexes" | "constraints" | "properties";

export type TableQueryState = {
  orderBy: string | null;
  orderDescending: boolean;
  filter: string;
};

export const emptyTableQuery: TableQueryState = {
  orderBy: null,
  orderDescending: false,
  filter: "",
};

// Object-level workspace tab ids are dynamic so multiple query/table objects
// can stay open at once.
export type DatabaseWorkspaceTabId = string;

export type TableSegment = "data" | "structure";

export type DatabaseWorkspaceTabKind = "query" | "table" | "redis";

export type SqlBatchState = {
  routeVersion?: number;
  tabId: string;
  source: string;
  input: DatabaseScriptInput;
};

export type DatabaseQueryWorkspaceTab = {
  activeResultIndex: number;
  catalog: string | null;
  connectionId: string | null;
  error: unknown;
  id: DatabaseWorkspaceTabId;
  kind: "query";
  loading?: boolean;
  pendingConfirmation: boolean;
  /** Original confirmed batch; survives editor remounts and keep-alive. */
  pendingSqlBatch?: SqlBatchState | null;
  /** Active result set; mirrors `results[activeResultIndex]` when present. */
  result: DatabaseQueryResult | null;
  /** All result sets from the latest Run All / Run Selected (SELECT and non-SELECT). */
  results: DatabaseQueryResult[];
  statements?: DatabaseStatementResult[];
  executionNotice?: string | null;
  resultConnection?: DatabaseConnectionStamp;
  executionRunId?: string | null;
  stopRequested?: boolean;
  confirmationSql?: string | null;
  resultTab: DatabaseResultTab;
  /** Client retention cap sent as `limit`. Distinct from any LIMIT in `sql`. */
  resultRowLimit?: number;
  schema: string | null;
  sql: string;
  /** SQL present when the tab was created or given an explicit initial script. */
  sqlBaseline?: string;
  /** In-memory only. Review can suspend several naming dialogs at once. */
  saveDraft?: { input: SavedSqlInput; initialName: string; pending?: boolean; error?: string };
  title: string;
};

export type DatabaseTableWorkspaceTab = {
  sourceDriver?: DatabaseConnection["driver"];
  detachedDriver?: DatabaseConnection["driver"];
  expectedConnection?: DatabaseConnectionStamp;
  routeVersion?: number;
  connectionId: string;
  error: unknown;
  id: DatabaseWorkspaceTabId;
  kind: "table";
  loading?: boolean;
  pendingChanges: PendingTableChange[];
  queryResult: DatabaseQueryResult | null;
  segment: TableSegment;
  structureTab: DatabaseStructureTab;
  table: DatabaseTable;
  tableQuery: TableQueryState;
  tableView: DatabaseTableViewState | null;
  title: string;
};

export type RedisWorkspaceTab = {
  connectionId: string;
  id: DatabaseWorkspaceTabId;
  kind: "redis";
  title: string;
};

export type DatabaseWorkspaceTab = DatabaseQueryWorkspaceTab | DatabaseTableWorkspaceTab | RedisWorkspaceTab;

export type DatabasePanelState = {
  connections: DatabaseConnection[];
  queryResult: DatabaseQueryResult | null;
  schema?: DatabaseSchema;
  selectedConnection: DatabaseConnection | null;
  selectedTable: DatabaseTable | null;
  tableView: DatabaseTableViewState | null;
};
