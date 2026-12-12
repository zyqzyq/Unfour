use serde::{Deserialize, Serialize};
use sqlx::FromRow;

fn deserialize_ssh_route<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseConnectionInput {
    pub id: Option<String>,
    pub workspace_id: String,
    pub name: String,
    pub driver: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub username: Option<String>,
    #[serde(default)]
    pub ssl_mode: Option<String>,
    /// Omission preserves the device's saved jump. Explicit null selects direct TCP.
    #[serde(
        default,
        deserialize_with = "deserialize_ssh_route",
        skip_serializing_if = "Option::is_none"
    )]
    pub ssh_connection_id: Option<Option<String>>,
    pub expected_ssh_revision: Option<i64>,
    pub sqlite_path: Option<String>,
    pub credential_ref: Option<String>,
    /// When true, the connection rejects any data- or schema-modifying SQL and
    /// row edits. Defaults to false so existing callers and stored rows are
    /// unaffected.
    #[serde(default)]
    pub read_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseConnection {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub driver: String,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub database: Option<String>,
    pub username: Option<String>,
    #[serde(default)]
    pub ssl_mode: Option<String>,
    #[serde(default)]
    pub ssh_connection_id: Option<String>,
    #[serde(default)]
    pub ssh_revision: Option<i64>,
    pub sqlite_path: Option<String>,
    pub credential_ref: Option<String>,
    #[serde(default)]
    pub read_only: bool,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub revision: i64,
    pub sync_status: String,
    pub remote_id: Option<String>,
}

/// The saved connection and device-local jump displayed when the desktop
/// obtained the data or requested confirmation for an operation.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseConnectionVersion {
    pub revision: i64,
    pub ssh_connection_id: Option<String>,
    pub ssh_revision: Option<i64>,
    // Device-only configuration does not advance the shared revision. These
    // preconditions travel only with the local command, never in sync state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sqlite_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential_ref: Option<String>,
}

impl DatabaseConnectionVersion {
    pub fn matches(&self, connection: &DatabaseConnection) -> bool {
        self.revision == connection.revision
            && self.ssh_connection_id == connection.ssh_connection_id
            && self.ssh_revision == connection.ssh_revision
            && self.sqlite_path == connection.sqlite_path
            && self.credential_ref == connection.credential_ref
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct StoredConnection {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    /// Legacy joined-row shape for storage paths that only need parent
    /// metadata plus advanced JSON. New connection engines should prefer
    /// subtype-specific row structs for structured subtype columns.
    pub config_json: String,
    pub credential_ref: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub revision: i64,
    pub sync_status: String,
    pub remote_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseConnectionConfig {
    /// SQLite is driver-specific enough to remain in advanced JSON while the
    /// subtype row carries common database metadata as columns.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sqlite_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connect_timeout_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub statement_timeout_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_schema: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTestResult {
    pub ok: bool,
    pub message: String,
    pub server_version: Option<String>,
    /// Transient runtime facts; never part of connection configuration or sync.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detected_server: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseSchema {
    pub connection_id: String,
    pub tables: Vec<DatabaseTable>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTableList {
    pub tables: Vec<DatabaseTableSummary>,
    pub total_tables: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTableSummary {
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub name: String,
    pub kind: String,
    pub column_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTable {
    /// Top-level container the object lives in: PostgreSQL/MySQL database, or
    /// `None` for SQLite (single-file). Distinct from `schema`, which only
    /// PostgreSQL nests below the catalog.
    #[serde(default)]
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub name: String,
    pub kind: String,
    pub columns: Vec<DatabaseTableColumn>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTableColumn {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub primary_key: bool,
    #[serde(default)]
    pub default_value: Option<String>,
    #[serde(default)]
    pub generated: bool,
    #[serde(default)]
    pub auto_increment: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseIndex {
    pub name: String,
    pub columns: Vec<String>,
    pub unique: bool,
    pub primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseForeignKey {
    pub name: String,
    pub columns: Vec<String>,
    pub referenced_table: String,
    pub referenced_columns: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTableStructureInput {
    pub workspace_id: String,
    pub connection_id: String,
    #[serde(default)]
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub table_name: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseCellValueMode {
    #[default]
    Value,
    Null,
    Default,
}

/// Storage class of a SQLite key or comparable original value, independent of affinity.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SqliteKeyType {
    Integer,
    Real,
    Text,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseCellValue {
    pub column: String,
    #[serde(default)]
    pub mode: DatabaseCellValueMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sqlite_type: Option<SqliteKeyType>,
    #[serde(default)]
    pub value: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRowMutationInput {
    pub workspace_id: String,
    pub connection_id: String,
    #[serde(default)]
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub table_name: String,
    /// One of: "insert", "update", "delete".
    pub operation: String,
    /// Column values to write for insert/update operations.
    #[serde(default)]
    pub values: Vec<DatabaseCellValue>,
    /// Primary-key columns identifying the row for update/delete operations.
    #[serde(default)]
    pub primary_key: Vec<DatabaseCellValue>,
    /// Original values used for optimistic concurrency checks. When present,
    /// an update/delete fails if another client changed the row after loading.
    #[serde(default)]
    pub original_values: Vec<DatabaseCellValue>,
    /// Row writes are destructive and require an explicit user confirmation.
    #[serde(default)]
    pub confirm_mutation: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseRowMutationResult {
    /// Non-fatal completion warnings; absent in older responses.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
    pub affected_rows: u64,
    pub sql: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseMetadataCapabilities {
    pub indexes: bool,
    pub foreign_keys: bool,
    pub ddl: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseTableStructure {
    #[serde(default)]
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub name: String,
    pub kind: String,
    pub columns: Vec<DatabaseTableColumn>,
    pub indexes: Vec<DatabaseIndex>,
    pub foreign_keys: Vec<DatabaseForeignKey>,
    pub ddl: Option<String>,
    pub capabilities: DatabaseMetadataCapabilities,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseQueryInput {
    pub workspace_id: String,
    pub connection_id: String,
    pub sql: String,
    pub limit: Option<u32>,
    pub confirm_mutation: Option<bool>,
    /// Default execution database (PostgreSQL/openGauss/MySQL), applied before
    /// execution. Does not restrict qualified references or SQL session changes.
    #[serde(default)]
    pub catalog: Option<String>,
    /// Optional query context: the schema (PostgreSQL) the statement should
    /// resolve unqualified names against. Applied before execution.
    #[serde(default)]
    pub schema: Option<String>,
    /// Optional per-statement timeout in milliseconds. Clamped server-side; when
    /// absent a default timeout protects against runaway queries.
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    /// Run this single statement under a database-enforced read-only constraint
    /// on the checked-out connection. Independent of the saved connection's
    /// `read_only` flag. Desktop and Flow omit it. Does not change script
    /// execution.
    #[serde(default)]
    pub enforce_read_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DatabaseExportContent {
    Structure,
    Data,
    StructureAndData,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseExportFormat {
    Sql,
    Csv,
    Json,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DatabaseExportFilterOp {
    Eq,
    In,
}

/// One column predicate for a table export. Values are bound parameters.
/// `None` is SQL NULL and is valid only for `eq`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseExportFilter {
    pub column: String,
    pub op: DatabaseExportFilterOp,
    pub values: Vec<Option<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseExportTableInput {
    pub workspace_id: String,
    pub connection_id: String,
    #[serde(default)]
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub table_name: String,
    pub content: DatabaseExportContent,
    pub format: DatabaseExportFormat,
    pub destination_path: String,
    /// Columns to include in the data portion. `None` exports every column.
    #[serde(default)]
    pub columns: Option<Vec<String>>,
    /// Structured row predicates combined with AND. Empty exports every row.
    #[serde(default)]
    pub filters: Vec<DatabaseExportFilter>,
    /// Maximum data rows. `None` exports the matching rows without a limit.
    #[serde(default)]
    pub limit: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseExportTableResult {
    pub path: String,
    pub row_count: u64,
    pub bytes_written: u64,
    pub format: DatabaseExportFormat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseScriptInput {
    #[serde(flatten)]
    pub query: DatabaseQueryInput,
    pub run_id: String,
    /// UTF-16 editor offset. None executes the entire supplied script/selection.
    pub cursor_offset: Option<usize>,
    #[serde(default)]
    pub explain: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseStatementResult {
    /// Default database before this statement, including prior successful USE.
    #[serde(default)]
    pub catalog: Option<String>,
    pub index: usize,
    pub start: usize,
    pub end: usize,
    pub sql: String,
    /// success, failed, or skipped; success does not imply a transaction committed.
    pub status: String,
    pub result: Option<DatabaseQueryResult>,
    pub error: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseScriptResult {
    pub statements: Vec<DatabaseStatementResult>,
    pub stopped: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DbQueryHistoryEntry {
    pub id: String,
    pub workspace_id: String,
    pub connection_id: Option<String>,
    /// Default execution namespace; does not restrict qualified SQL references.
    #[serde(default)]
    pub catalog: Option<String>,
    #[serde(default)]
    pub schema: Option<String>,
    pub connection_name: String,
    pub sql: String,
    pub status: String,
    pub classification: Option<String>,
    pub row_count: Option<i64>,
    pub affected_rows: Option<i64>,
    pub duration_ms: Option<i64>,
    pub error: Option<String>,
    pub executed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbQueryHistoryRecordInput {
    pub id: String,
    pub workspace_id: String,
    pub connection_id: Option<String>,
    /// Default execution namespace; does not restrict qualified SQL references.
    #[serde(default)]
    pub catalog: Option<String>,
    #[serde(default)]
    pub schema: Option<String>,
    pub connection_name: String,
    pub sql: String,
    pub status: String,
    pub classification: Option<String>,
    pub row_count: Option<i64>,
    pub affected_rows: Option<i64>,
    pub duration_ms: Option<i64>,
    pub error: Option<String>,
    pub executed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SavedSql {
    pub id: String,
    pub workspace_id: String,
    pub connection_id: Option<String>,
    /// Default execution namespace; does not restrict qualified SQL references.
    #[serde(default)]
    pub catalog: Option<String>,
    #[serde(default)]
    pub schema: Option<String>,
    pub name: String,
    pub sql: String,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub revision: i64,
    pub sync_status: String,
    pub remote_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSqlInput {
    /// Present when updating an existing snippet; absent to create a new one.
    pub id: Option<String>,
    pub workspace_id: String,
    pub connection_id: Option<String>,
    /// Default execution namespace; does not restrict qualified SQL references.
    #[serde(default)]
    pub catalog: Option<String>,
    #[serde(default)]
    pub schema: Option<String>,
    pub name: String,
    pub sql: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseBrowseInput {
    /// Omit for compatibility. Interactive paging can skip the full-table count.
    #[serde(default)]
    pub include_total: Option<bool>,
    pub workspace_id: String,
    pub connection_id: String,
    #[serde(default)]
    pub catalog: Option<String>,
    pub schema: Option<String>,
    pub table_name: String,
    pub limit: Option<u32>,
    pub offset: Option<u32>,
    /// Optional column to sort by, pushed into the browse query so it orders the
    /// whole table rather than only the loaded page.
    #[serde(default)]
    pub order_by: Option<String>,
    #[serde(default)]
    pub order_descending: bool,
    /// Optional case-insensitive text matched across every column, pushed into
    /// the browse query (and the total-row count) so it filters the whole table.
    #[serde(default)]
    pub filter: Option<String>,
    /// Optional per-statement timeout in milliseconds. Clamped server-side.
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseBrowseResult {
    /// Indexed like result.rows. None within the list marks an uneditable row.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sqlite_primary_keys: Option<Vec<Option<Vec<DatabaseCellValue>>>>,
    /// Aligned with result.rows and columns. NULL and lossy cells have no type.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sqlite_cell_types: Option<Vec<Vec<Option<SqliteKeyType>>>>,
    pub total_rows_exact: bool,
    pub has_more: bool,
    pub table_name: String,
    pub sql: String,
    pub limit: u32,
    pub offset: u32,
    pub total_rows: u64,
    pub read_only: bool,
    pub result: DatabaseQueryResult,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseQueryResult {
    /// Non-fatal completion warnings; execution outcome remains authoritative.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
    pub columns: Vec<DatabaseResultColumn>,
    pub rows: Vec<Vec<Option<String>>>,
    pub affected_rows: u64,
    pub duration_ms: u128,
    pub safety: DatabaseQuerySafety,
    /// True only when the retained result set yielded another row after
    /// `row_limit` rows were kept. Reaching exactly `row_limit` rows is not
    /// truncation, and this flag is independent of any `LIMIT` in the SQL.
    #[serde(default)]
    pub truncated: bool,
    /// Client retention cap applied to this execution. `0` means this result
    /// did not come from that cap (for example a table-browse page).
    #[serde(default)]
    pub row_limit: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseQuerySafety {
    pub classification: String,
    pub requires_confirmation: bool,
    pub confirmed: bool,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseResultColumn {
    pub name: String,
    pub data_type: String,
}
