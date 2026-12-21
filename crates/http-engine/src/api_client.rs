use chrono::Utc;
use reqwest::header::{HeaderName, HeaderValue, CONTENT_TYPE};
use reqwest::{Client, Method};
use std::time::{Duration, Instant};
use unfour_core::models::{
    ApiCollection, ApiCollectionFolder, ApiHistoryDetail, ApiHistoryItem, ApiRequestInput,
    ApiResponse, ApiSavedRequest, KeyValue,
};
use unfour_core::{AppError, AppResult};
use unfour_local_storage::LocalDb;

#[path = "helpers.rs"]
mod helpers;
use helpers::{build_url, normalize_entity_id, parse_method, validate_workspace_id};

mod auth;
mod collections;
mod domain;
pub use domain::{
    response_json_secret_values, runtime_request_secret_values, saved_request_preview,
    saved_request_summary, SavedRequestPreview,
};
mod execution;
mod terminal_curl;
pub use terminal_curl::{prepare_terminal_curl, PreparedTerminalCurl};
mod execution_snapshot;
pub use execution_snapshot::script_mutation_secret_values;
mod history;
mod history_redaction;
pub(crate) use history_redaction::scrub_values;
mod local_bundle;
mod multipart;
mod openapi_export;
mod openapi_import;
mod requests;
pub use local_bundle::is_bundle_variable_template;

const DEFAULT_AUTH_JSON: &str = r#"{"type":"none"}"#;
const DEFAULT_COLLECTION_NAME: &str = "My Collection";

#[derive(Clone)]
pub struct ApiClientService {
    pub(super) client: Client,
    pub(super) db: LocalDb,
    history_interrupt: tokio_util::sync::CancellationToken,
}

impl ApiClientService {
    pub fn new(db: LocalDb) -> Self {
        Self {
            client: Client::new(),
            db,
            history_interrupt: tokio_util::sync::CancellationToken::new(),
        }
    }

    /// Bound the wait for history on a scoped client, independently of
    /// request cancellation (which would discard an in-flight response).
    pub fn with_history_interrupt(
        mut self,
        interrupt: tokio_util::sync::CancellationToken,
    ) -> Self {
        self.history_interrupt = interrupt;
        self
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
#[path = "api_client_tests/mod.rs"]
mod tests;
pub use domain::sanitize_portable_api_request;
