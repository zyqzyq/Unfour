export type DatabaseConnectionStamp = {
  revision: number;
  sshConnectionId: string | null;
  sshRevision: number | null;
  sqlitePath?: string;
  credentialRef?: string;
};

export type DatabaseActionContext = { expectedConnection?: DatabaseConnectionStamp; routeVersion?: number };

export type DatabaseConnectionInput = {
  temporaryHandle?: string | null;
  sshConnectionId?: string | null;
  expectedSshRevision?: number | null;
  expectedSnapshot?: DatabaseConnection;
  id?: string;
  workspaceId: string;
  name: string;
  driver: "sqlite" | "postgres" | "mysql";
  host?: string | null;
  port?: number | null;
  database?: string | null;
  username?: string | null;
  sslMode?: "disable" | "prefer" | "require" | "verify-ca" | "verify-full" | null;
  sqlitePath?: string | null;
  credentialRef?: string | null;
  readOnly?: boolean;
};

export type DatabaseConnection = {
  sshConnectionId?: string | null;
  sshRevision?: number | null;
  id: string;
  workspaceId: string;
  name: string;
  driver: "sqlite" | "postgres" | "mysql";
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  sslMode: "disable" | "prefer" | "require" | "verify-ca" | "verify-full" | null;
  sqlitePath: string | null;
  credentialRef: string | null;
  readOnly: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  syncStatus: string;
  remoteId: string | null;
};

export type DatabaseTestResult = {
  ok: boolean;
  message: string;
  serverVersion: string | null;
  protocol?: DatabaseConnectionInput["driver"];
  detectedServer?: string;
};

export type DatabaseSchema = {
  connectionId: string;
  tables: DatabaseTable[];
};

export type DatabaseTable = {
  /** Top-level container: PostgreSQL/MySQL database, or null for SQLite. */
  catalog?: string | null;
  /** Nested namespace below the catalog. Only PostgreSQL populates this. */
  schema?: string | null;
  name: string;
  kind: string;
  columns: DatabaseTableColumn[];
};

export type DatabaseTableColumn = {
  name: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue?: string | null;
  generated?: boolean;
  autoIncrement?: boolean;
};

export type DatabaseIndex = {
  name: string;
  columns: string[];
  unique: boolean;
  primary: boolean;
};

export type DatabaseForeignKey = {
  name: string;
  columns: string[];
  referencedTable: string;
  referencedColumns: string[];
};

export type DatabaseTableStructureInput = DatabaseActionContext & {
  workspaceId: string;
  connectionId: string;
  catalog?: string | null;
  schema?: string | null;
  tableName: string;
};

export type DatabaseTableStructure = {
  catalog?: string | null;
  schema?: string | null;
  name: string;
  kind: string;
  columns: DatabaseTableColumn[];
  indexes: DatabaseIndex[];
  foreignKeys: DatabaseForeignKey[];
  ddl?: string | null;
  capabilities: { indexes: boolean; foreignKeys: boolean; ddl: boolean };
};

export type DatabaseCellValue = {
  column: string;
  mode: "value" | "null" | "default";
  sqliteType?: "integer" | "real" | "text";
  value?: string | null;
};

export type DatabaseRowMutationInput = DatabaseActionContext & {
  workspaceId: string;
  connectionId: string;
  catalog?: string | null;
  schema?: string | null;
  tableName: string;
  operation: "insert" | "update" | "delete";
  values?: DatabaseCellValue[];
  primaryKey?: DatabaseCellValue[];
  originalValues?: DatabaseCellValue[];
  confirmMutation?: boolean;
};

export type DatabaseRowMutationResult = {
  /** Non-fatal completion warnings; absent in older responses. */
  warnings?: string[];
  affectedRows: number;
  sql: string;
};

export type DatabaseQueryInput = DatabaseActionContext & {
  workspaceId: string;
  connectionId: string;
  sql: string;
  limit?: number;
  confirmMutation?: boolean;
  /** Query context: catalog (PostgreSQL/MySQL database) to run against. */
  catalog?: string | null;
  /** Query context: schema (PostgreSQL) for unqualified name resolution. */
  schema?: string | null;
  /** Optional per-statement timeout in milliseconds; clamped server-side. */
  timeoutMs?: number;
  /**
   * Ask the engine to run this one statement inside a database-enforced
   * read-only transaction. Desktop omits it. MCP sets it for read-only tools
   * and read-only workspace policy.
   */
  enforceReadOnly?: boolean;
};

export type DbQueryHistoryEntry = {
  id: string;
  workspaceId: string;
  connectionId: string | null;
  catalog?: string | null;
  schema?: string | null;
  connectionName: string;
  sql: string;
  status: "success" | "failed";
  classification: string | null;
  rowCount: number | null;
  affectedRows: number | null;
  durationMs: number | null;
  error: string | null;
  executedAt: string;
};

export type SavedSql = {
  id: string;
  workspaceId: string;
  connectionId: string | null;
  catalog?: string | null;
  schema?: string | null;
  name: string;
  sql: string;
  createdAt: string;
  updatedAt: string;
};

export type SavedSqlInput = {
  id?: string | null;
  workspaceId: string;
  connectionId?: string | null;
  catalog?: string | null;
  schema?: string | null;
  name: string;
  sql: string;
};

export type DatabaseBrowseInput = DatabaseActionContext & {
  includeTotal?: boolean;
  workspaceId: string;
  connectionId: string;
  catalog?: string | null;
  schema?: string | null;
  tableName: string;
  limit?: number;
  offset?: number;
  orderBy?: string | null;
  orderDescending?: boolean;
  filter?: string | null;
  timeoutMs?: number;
};

export type DatabaseBrowseResult = {
  sqlitePrimaryKeys?: (DatabaseCellValue[] | null)[];
  /** Per-cell storage classes on editable SQLite pages. NULL and lossy cells have no type. */
  sqliteCellTypes?: (NonNullable<DatabaseCellValue["sqliteType"]> | null)[][];
  totalRowsExact?: boolean;
  hasMore?: boolean;
  tableName: string;
  sql: string;
  limit: number;
  offset: number;
  totalRows: number;
  readOnly: boolean;
  result: DatabaseQueryResult;
};

export type DatabaseQueryResult = {
  /** Non-fatal completion warnings; absent in older responses. */
  warnings?: string[];
  columns: DatabaseResultColumn[];
  rows: Array<Array<string | null>>;
  affectedRows: number;
  durationMs: number;
  safety: DatabaseQuerySafety;
  /**
   * True only when the driver returned another row after `rowLimit` rows were
   * kept. A result whose length equals the limit is not truncated by itself.
   * This is the client display cap, not a LIMIT clause in the SQL.
   */
  truncated?: boolean;
  /** Client retention cap applied to this result. */
  rowLimit?: number;
};

export type DatabaseExportFilter = {
  column: string;
  op: "eq" | "in";
  values: Array<string | null>;
};

export type DatabaseExportTableInput = DatabaseTableStructureInput & {
  content: "structure" | "data" | "structure-and-data";
  format: "sql" | "csv" | "json";
  destinationPath: string;
  columns?: string[] | null;
  filters?: DatabaseExportFilter[];
  limit?: number | null;
};

export type DatabaseExportTableResult = {
  path: string;
  rowCount: number;
  bytesWritten: number;
  format: "sql" | "csv" | "json";
};

export type DatabaseScriptInput = DatabaseQueryInput & {
  runId: string;
  cursorOffset?: number;
  explain?: boolean;
};

export type DatabaseStatementResult = {
  /** Default database before this statement, including prior successful USE. */
  catalog?: string | null;
  index: number;
  start: number;
  end: number;
  sql: string;
  status: "success" | "failed" | "skipped";
  result: DatabaseQueryResult | null;
  error: { code: string; message: string } | null;
};

export type DatabaseScriptResult = {
  statements: DatabaseStatementResult[];
  stopped: boolean;
  warnings?: string[];
};

export type DatabaseResultColumn = {
  name: string;
  dataType: string;
};

export type DatabaseQuerySafety = {
  classification: string;
  requiresConfirmation: boolean;
  confirmed: boolean;
  message: string | null;
};
