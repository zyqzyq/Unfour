use chrono::Utc;
use sqlx::mysql::{MySqlConnectOptions, MySqlPoolOptions};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Column, Executor, Row, TypeInfo, ValueRef};
use std::path::Path;
use std::time::{Duration, Instant};
use unfour_core::models::{
    DatabaseBrowseInput, DatabaseBrowseResult, DatabaseCellValue, DatabaseConnection,
    DatabaseConnectionConfig, DatabaseConnectionInput, DatabaseConnectionVersion,
    DatabaseExportContent, DatabaseExportFilter, DatabaseExportFilterOp, DatabaseExportFormat,
    DatabaseExportTableInput, DatabaseExportTableResult, DatabaseForeignKey, DatabaseIndex,
    DatabaseQueryInput, DatabaseQueryResult, DatabaseQuerySafety, DatabaseResultColumn,
    DatabaseRowMutationInput, DatabaseRowMutationResult, DatabaseSchema, DatabaseTable,
    DatabaseTableColumn, DatabaseTableList, DatabaseTableStructure, DatabaseTableStructureInput,
    DatabaseTableSummary, DatabaseTestResult, DbQueryHistoryEntry, DbQueryHistoryRecordInput,
    SavedSql, SavedSqlInput,
};
use unfour_core::redaction::redact_connection_string;
use unfour_core::{AppError, AppResult};
use unfour_local_storage::LocalDb;
use unfour_secret_store::SecretStore;

mod connection_config;
mod connection_domain;
mod connection_storage;
mod connections;
mod export;
mod local_bundle;
mod mysql;
mod pools;
mod postgres;
mod queries;
mod query_history;
mod read_only_execution;
mod row_mutations;
mod runtime_profile;
mod saved_sql;
mod schema;
mod script_connection;
mod script_parser;
mod scripts;
mod sql;
mod sql_safety;
mod sqlite;
mod tables;
mod tunnel;

use connection_config::*;
pub use connection_domain::DatabaseConnectionCleanup;
use mysql::*;
use postgres::*;
use runtime_profile::{require_capability, RuntimePool};
pub use runtime_profile::{
    DatabaseCapabilities, DatabaseDialect, DetectedServerType, RuntimeDatabaseProfile,
};
pub use scripts::WorkspaceDeletionGuard;
use sql::*;
use sql_safety::*;
pub use sql_safety::{
    classify_sql_safety, sql_has_outer_write_where_for_driver, sql_is_proven_read,
    sql_is_proven_read_for_driver, sql_is_single_statement, sql_is_single_statement_for_driver,
};
use sqlite::*;
pub use tunnel::DatabaseTunnelResolver;

#[derive(Clone)]
pub struct DatabaseService {
    pub(super) db: LocalDb,
    pub(super) secret_store: Option<SecretStore>,
    tunnel_resolver: Option<std::sync::Arc<dyn DatabaseTunnelResolver>>,
    temporary_handle: Option<String>,
    expected_connection: Option<DatabaseConnectionVersion>,
    draft_source: Option<DatabaseConnection>,
}

impl DatabaseService {
    pub fn new(db: LocalDb) -> Self {
        Self {
            db,
            secret_store: None,
            tunnel_resolver: None,
            temporary_handle: None,
            expected_connection: None,
            draft_source: None,
        }
    }

    pub fn with_secret_store(mut self, secret_store: SecretStore) -> Self {
        self.secret_store = Some(secret_store);
        self
    }

    pub fn capability_summary(&self) -> serde_json::Value {
        serde_json::json!({
            "status": "mvp",
            "backend": "sqlx",
            "activeDrivers": ["sqlite", "postgres", "mysql"],
            "reservedDrivers": [],
            "features": [
                "connection-metadata-crud",
                "sqlite-connection-test",
                "sqlite-schema-browser",
                "sqlite-sql-editor",
                "sqlite-read-only-table-data",
                "postgres-connection-test",
                "postgres-schema-browser",
                "postgres-sql-editor",
                "postgres-read-only-table-data",
                "mysql-connection-test",
                "mysql-schema-browser",
                "mysql-sql-editor",
                "mysql-read-only-table-data",
                "confirmed-single-row-crud",
                "optimistic-row-conflict-detection",
                "paged-query-results",
                "credential-backed-auth",
                "on-demand-table-structure"
            ]
        })
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
#[path = "database_tests/mod.rs"]
mod tests;
