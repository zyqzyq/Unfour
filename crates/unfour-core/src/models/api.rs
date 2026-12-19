use serde::{Deserialize, Serialize};
use sqlx::FromRow;

/// Largest timeout that can cross the JavaScript boundary without losing
/// integer precision. This is an input-safety bound, not a practical timeout
/// policy or duration cap.
pub const MAX_API_TIMEOUT_MS: u64 = 9_007_199_254_740_991;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiEnvironment {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub variables: Vec<KeyValue>,
    pub is_active: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ApiCollection {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub description: Option<String>,
    #[serde(default)]
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ApiCollectionFolder {
    pub id: String,
    pub workspace_id: String,
    pub collection_id: String,
    pub parent_folder_id: Option<String>,
    pub name: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub revision: i64,
    pub sync_status: String,
    pub remote_id: Option<String>,
}

/// Stable, content-free revision set for a recursive folder deletion.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiFolderDeleteSnapshot {
    pub folders: Vec<(String, i64)>,
    pub requests: Vec<(String, i64)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyValue {
    pub key: String,
    pub value: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiRequestInput {
    pub workspace_id: String,
    pub name: Option<String>,
    pub parent_folder_id: Option<String>,
    pub collection_id: Option<String>,
    #[serde(default)]
    pub auth_json: Option<String>,
    pub method: String,
    pub url: String,
    pub headers: Vec<KeyValue>,
    pub query: Vec<KeyValue>,
    pub body: Option<String>,
    pub body_kind: String,
    pub timeout_ms: Option<u64>,
    #[serde(default)]
    pub pre_request_script: Option<String>,
    #[serde(default)]
    pub post_response_script: Option<String>,
    #[serde(default = "default_script_schema_version")]
    pub script_schema_version: i64,
    #[serde(default)]
    pub temporary_variables: Vec<KeyValue>,
    #[serde(default, skip_serializing)]
    pub multipart_parts: Vec<super::ApiMultipartRuntimePart>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiRequestSettings {
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiClientPreferences {
    #[serde(default)]
    pub request_timeout_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiResponse {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal_timing: Option<TerminalCurlTiming>,
    /// Safe response view captured with the exact execution's secret provenance.
    /// Kept in-process only: post scripts and Desktop still consume the raw body.
    #[serde(skip)]
    pub diagnostic_projection: Option<ApiResponseDiagnosticProjection>,
    /// Non-fatal completion warnings. The HTTP response stays authoritative.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
    /// Sanitized initial HTTP request, after resolution, scripts and auth.
    /// Optional for older adapters; never reconstruct it from a frontend draft.
    #[serde(default)]
    pub request_snapshot: Option<ApiExecutedRequestSnapshot>,
    /// Empty when the complete HTTP response could not be recorded in history.
    pub history_id: String,
    pub status: u16,
    pub status_text: String,
    pub headers: Vec<KeyValue>,
    pub body: String,
    pub duration_ms: u128,
}

/// Monotonic driver observations. ACK wait is a subset of input time.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalOperationTiming {
    pub prepare_ms: u128,
    pub input_ms: u128,
    #[serde(default)]
    pub input_wire_bytes: usize,
    #[serde(default)]
    pub input_burst: bool,
    pub input_ack_count: usize,
    pub input_ack_wait_ms: u128,
    pub execution_and_output_ms: u128,
    pub restore_ms: u128,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCurlTiming {
    #[serde(flatten)]
    pub transport: TerminalOperationTiming,
    pub curl_total_ms: Option<u64>,
    pub curl_start_transfer_ms: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct ApiResponseDiagnosticProjection {
    pub headers: Vec<KeyValue>,
    pub body: String,
}

impl ApiResponse {
    /// Cross an untrusted diagnostic boundary without re-reading mutable variables.
    pub fn into_diagnostic_projection(mut self) -> Self {
        if let Some(safe) = self.diagnostic_projection.take() {
            self.headers = safe.headers;
            self.body = safe.body;
        }
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiExecutedRequestSnapshot {
    pub method: String,
    pub url: String,
    pub headers: Vec<KeyValue>,
    pub query: Vec<KeyValue>,
    pub body: Option<String>,
    pub body_kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryItem {
    pub id: String,
    pub workspace_id: String,
    pub name: Option<String>,
    pub method: String,
    pub url: String,
    pub status: Option<i64>,
    pub duration_ms: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryCursor {
    pub created_at: String,
    pub id: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryPageQuery {
    pub search: Option<String>,
    pub cursor: Option<ApiHistoryCursor>,
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryPage {
    pub items: Vec<ApiHistoryItem>,
    pub next_cursor: Option<ApiHistoryCursor>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ApiHistoryDetail {
    pub id: String,
    pub workspace_id: String,
    pub name: Option<String>,
    pub method: String,
    pub url: String,
    pub request_headers_json: String,
    pub request_query_json: String,
    pub request_body: Option<String>,
    pub request_body_kind: String,
    pub status: Option<i64>,
    pub duration_ms: Option<i64>,
    pub response_headers_json: String,
    pub response_body_preview: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ApiSavedRequest {
    pub id: String,
    pub workspace_id: String,
    pub name: String,
    pub collection_id: String,
    pub parent_folder_id: Option<String>,
    pub sort_order: i64,
    pub auth_json: String,
    pub method: String,
    pub url: String,
    pub headers_json: String,
    pub query_json: String,
    pub body: Option<String>,
    pub body_kind: String,
    #[serde(default = "default_request_settings_json")]
    pub settings_json: String,
    #[serde(default)]
    pub pre_request_script: Option<String>,
    #[serde(default)]
    pub post_response_script: Option<String>,
    #[serde(default = "default_script_schema_version")]
    pub script_schema_version: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
    pub revision: i64,
    pub sync_status: String,
    pub remote_id: Option<String>,
}

fn default_script_schema_version() -> i64 {
    1
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScriptExecutionStatus {
    Skipped,
    Success,
    Failed,
    Timeout,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScriptConsoleLevel {
    Log,
    Warn,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptConsoleEntry {
    pub level: ScriptConsoleLevel,
    pub message: String,
    pub sequence: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptTestResult {
    pub name: String,
    pub passed: bool,
    pub error_message: Option<String>,
    pub duration_ms: u128,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScriptErrorKind {
    Runtime,
    Timeout,
    Validation,
    Limit,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptError {
    pub kind: ScriptErrorKind,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptExecutionResult {
    pub status: ScriptExecutionStatus,
    pub duration_ms: u128,
    pub console: Vec<ScriptConsoleEntry>,
    pub tests: Vec<ScriptTestResult>,
    pub error: Option<ScriptError>,
}

impl ScriptExecutionResult {
    pub fn skipped() -> Self {
        Self {
            status: ScriptExecutionStatus::Skipped,
            duration_ms: 0,
            console: Vec::new(),
            tests: Vec::new(),
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestExecutionResult {
    pub response: Option<ApiResponse>,
    pub http_error: Option<String>,
    #[serde(default)]
    pub http_error_code: Option<String>,
    /// Set on failures when the transport knows whether HTTP could have been sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub http_request_may_have_been_sent: Option<bool>,
    pub pre_request: ScriptExecutionResult,
    pub post_response: ScriptExecutionResult,
    /// Non-fatal completion warnings. HTTP, script, and cancellation outcomes stay authoritative.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

fn default_request_settings_json() -> String {
    r#"{"timeoutMs":null}"#.to_string()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ApiCollectionExportFormat {
    Json,
    Yaml,
    Unfour,
    Postman,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionImportPreview {
    pub conflict: bool,
    pub target_name: String,
    pub format: String,
    pub name: String,
    pub folder_count: usize,
    pub request_count: usize,
    pub script_count: usize,
    pub variables: Vec<String>,
    pub warnings: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub targets: Vec<OpenApiImportTarget>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpenApiTargetSource {
    Original,
    Operation,
    Path,
    Root,
    None,
}

/// Preview only. Do not copy credentials, URL query strings or server variables here.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenApiImportTarget {
    pub method: String,
    pub path: String,
    pub source: OpenApiTargetSource,
    pub origin: Option<String>,
    pub server_count: usize,
    pub path_parameters: Vec<String>,
    pub review_scripts: bool,
    pub review_auth: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiCollectionExportArtifact {
    pub content: String,
    pub media_type: String,
    pub suggested_file_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiCollectionExportResult {
    pub saved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiCollectionImportResult {
    pub imported: bool,
    pub collection: Option<ApiCollection>,
    pub folder_count: u32,
    pub request_count: u32,
}
