mod activity_summary;
mod api_execution;
mod bundle_credentials;
mod storage_paths;
mod transaction;

use activity_summary::{command_activity_kind, truncate_url_preview};
use serde::{Deserialize, Serialize};
pub use storage_paths::{default_database_path, DEFAULT_DATABASE_FILE, DEFAULT_PRODUCT_DATA_DIR};
use unfour_core::ai_reserved;
#[cfg(test)]
use unfour_core::models::ApiResponse;
use unfour_core::models::{
    ApiCollectionExportArtifact, ApiEnvironment, ApiHistoryDetail, ApiHistoryItem, ApiRequestInput,
    ApiSavedRequest, CredentialCreateInput, CredentialDeleteInput, CredentialInspectInput,
    CredentialMetadata, CredentialRotateInput, DatabaseBrowseInput, DatabaseBrowseResult,
    DatabaseConnection, DatabaseConnectionInput, DatabaseQueryInput, DatabaseQueryResult,
    DatabaseRowMutationInput, DatabaseRowMutationResult, DatabaseSchema, DatabaseTableList,
    DatabaseTableStructure, DatabaseTableStructureInput, DatabaseTestResult, DbQueryHistoryEntry,
    DbQueryHistoryRecordInput, KeyValue, SavedSql, SavedSqlInput, SftpCancelTransferInput,
    SftpDeleteInput, SftpDirectoryListing, SftpFileEntry, SftpMutationResult, SftpOpenResult,
    SftpPathInput, SftpRenameInput, SftpSessionInput, SftpTransferInput, SftpTransferState,
    SshCloseInput, SshCommandHistoryEntry, SshCommandHistoryQuery, SshConnectInput, SshConnection,
    SshConnectionInput, SshDiagnosticInput, SshDiagnosticResult, SshHostFingerprintInfo,
    SshHostKeyInput, SshHostKeyResetResult, SshKnownHostsExportInput, SshKnownHostsExportResult,
    SshKnownHostsImportInput, SshKnownHostsImportResult, SshLogExport, SshLogExportInput,
    SshReconnectCancelInput, SshResizeInput, SshSessionEvent, SshSessionInput, SshSessionSummary,
    SshTask, SshTaskCancelInput, SshTaskCleanupInput, SshTaskCleanupResult, SshTaskDetail,
    SshTaskRun, SshTaskRunInput, SshTaskSaveInput, SshTasksReorderInput, SshTestResult,
    SystemHealth, Workspace, WorkspaceEnvironment, WorkspaceEnvironmentVariable, WorkspaceLayout,
    WorkspaceState, WorkspaceVariable, WorkspaceVariableInput,
};
use unfour_core::AppResult;
use unfour_database_engine::DatabaseService;
use unfour_http_engine::ApiClientService;
use unfour_local_storage::{ActivityLogService, LocalDb};
use unfour_secret_store::SecretStore;
use unfour_ssh_engine::SshService;
// Expose the capability owner's pure validation to adapters; do not duplicate policy.
pub use unfour_database_engine::{
    classify_sql_safety, sql_has_outer_write_where_for_driver, sql_is_proven_read_for_driver,
    sql_is_single_statement_for_driver, DatabaseDialect,
};
pub use unfour_http_engine::api_client::{saved_request_preview, saved_request_summary};
pub use unfour_ssh_engine::validate_diagnostic_command;
use unfour_workspace_engine::WorkspaceService;

mod api_commands;
mod api_routes;
mod api_script_commands;
mod api_terminal;
mod command_models;
mod completion_activity;
mod core_commands;
mod credential_commands;
mod credential_lock;
mod database_commands;
mod database_routes;
mod redis_commands;
pub use unfour_redis_engine::{
    connections::{RedisConnection, RedisConnectionInput},
    RedisCheckResult, RedisCollectionKind, RedisCollectionPage, RedisKeyInfo, RedisMutation,
    RedisScanPage,
};
mod domain_commands;
mod flow_authoring;
mod flow_commands;
mod ssh_commands;
mod temporary_ssh_commands;
pub use temporary_ssh_commands::{
    LaunchReceipt, TemporaryProbeKind, TemporaryProbeReport, TemporaryRequest, TemporarySummary,
};
mod ssh_file_commands;
mod ssh_task_context;
mod ssh_zmodem_commands;
mod workspace_variable_commands;

pub use command_models::*;
pub use transaction::{CommandBusExtensions, SshTaskExecutionGuard, TransactionalCommandHook};

/// OS keychain service name under which credentials are stored. Must match the
/// value the desktop app passes to `SecretStore::new` (see
/// `apps/desktop/src-tauri/src/lib.rs`) so satellite processes read the same
/// credential entries.
pub const DEFAULT_SECRET_SERVICE: &str = "unfour";

/// Default and maximum number of activity events returned by `ListActivity`.
const DEFAULT_ACTIVITY_LIMIT: i64 = 50;
const MAX_ACTIVITY_LIMIT: i64 = 200;

#[derive(Clone)]
pub struct CommandBus {
    pub(crate) db: LocalDb,
    pub(crate) extensions: CommandBusExtensions,
    pub(crate) api_client: ApiClientService,
    pub(crate) api_executions: api_execution::ApiExecutionManager,
    pub(crate) activity_log: ActivityLogService,
    completion_interrupt: tokio_util::sync::CancellationToken,
    pub(crate) database: DatabaseService,
    redis_temporary: Option<std::sync::Arc<redis_commands::TemporaryRedisRoute>>,
    pub(crate) secret_store: SecretStore,
    pub(crate) ssh: SshService,
    pub(crate) workspace: WorkspaceService,
}

#[cfg(test)]
#[path = "lib_tests.rs"]
mod tests;

mod workspace_bundle;
pub use workspace_bundle::{
    WorkspaceBundleExportArtifact, WorkspaceBundleIssue, WorkspaceBundleOptions,
    WorkspaceBundlePreview, MAX_WORKSPACE_FILE_BYTES,
};
