use serde::{Deserialize, Serialize};
use serde_json::Value;
use unfour_core::domain::{ConnectionSnapshotConfig, DomainEntityKey};
use unfour_core::models::KeyValue;

use crate::{SyncEntityType, SyncOperation};

mod capture;
mod inbound;
mod outbound;

pub(crate) use capture::canonical_intent_on;
pub use inbound::{parse_remote_change, parse_snapshot_item};
pub(crate) use inbound::{parse_remote_change_as, snapshot_workspace_name};
pub use outbound::canonical_payload;
pub(crate) use outbound::{api_retry_is_safe, canonical_snapshot_intent};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspacePayload {
    name: String,
    environment_type: String,
    mcp_policy: String,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

/// Protocol 5 Connection payload. This is deliberately an allowlist rather
/// than a serialized local connection so device-local credentials and paths
/// cannot cross the Cloud Sync boundary.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionPayload {
    id: String,
    workspace_id: String,
    connection_type: String,
    name: String,
    host: Option<String>,
    port: Option<u16>,
    config: ConnectionSnapshotConfig,
    created_at: String,
    updated_at: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VariablePayload {
    key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    value: Option<String>,
    is_secret: bool,
    is_enabled: bool,
    description: Option<String>,
    sort_order: i64,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

impl std::fmt::Debug for VariablePayload {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("VariablePayload")
            .field("key", &self.key)
            .field("value", &self.value.as_ref().map(|_| "[REDACTED]"))
            .field("is_secret", &self.is_secret)
            .field("is_enabled", &self.is_enabled)
            .field("description", &self.description)
            .field("sort_order", &self.sort_order)
            .field("created_at", &self.created_at)
            .field("updated_at", &self.updated_at)
            .field("deleted_at", &self.deleted_at)
            .finish()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EnvironmentPayload {
    name: String,
    sort_order: i64,
    created_at: String,
    updated_at: String,
    deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiCollectionPayload {
    name: String,
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sort_order: Option<Value>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiFolderPayload {
    collection_id: String,
    parent_folder_id: Option<String>,
    name: String,
    sort_order: i64,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ApiRequestPayload {
    collection_id: String,
    parent_folder_id: Option<String>,
    name: String,
    sort_order: i64,
    auth_json: String,
    method: String,
    url: String,
    headers: Vec<KeyValue>,
    query: Vec<KeyValue>,
    body: Option<String>,
    body_kind: String,
    #[serde(default = "default_api_request_settings_json")]
    settings_json: String,
    pre_request_script: Option<String>,
    post_response_script: Option<String>,
    script_schema_version: i64,
    created_at: String,
    updated_at: String,
}

fn default_api_request_settings_json() -> String {
    r#"{"timeoutMs":null}"#.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SshTaskPayload {
    name: String,
    description: String,
    sort_order: i64,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SshTaskStepPayload {
    task_id: String,
    name: String,
    step_type: String,
    position: i64,
    enabled: bool,
    config_version: i64,
    config_json: Value,
    created_at: String,
    updated_at: String,
}

#[derive(Clone)]
pub(crate) struct CanonicalIntent {
    pub entity_type: SyncEntityType,
    pub parent_entity_id: Option<String>,
    pub operation: SyncOperation,
    pub payload_json: Option<String>,
    pub deleted_at: Option<String>,
}

pub(crate) struct CanonicalSnapshotIntent {
    pub entity: DomainEntityKey,
    pub revision: i64,
    pub intent: CanonicalIntent,
}

#[cfg(test)]
mod tests;
