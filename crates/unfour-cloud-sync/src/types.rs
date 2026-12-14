use std::fmt;
use std::sync::Arc;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unfour_core::domain::{DomainEntityKey, DomainEntityType, MutationOperation};

use crate::SyncError;

pub trait Clock: Send + Sync {
    fn now(&self) -> DateTime<Utc>;
}

#[derive(Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> DateTime<Utc> {
        Utc::now()
    }
}

pub trait IdGenerator: Send + Sync {
    fn next_id(&self) -> String;
}

#[derive(Default)]
pub struct UuidGenerator;

impl IdGenerator for UuidGenerator {
    fn next_id(&self) -> String {
        uuid::Uuid::new_v4().to_string()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncAccountContext {
    pub account_id: String,
    pub generation: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncWorkspaceOwner {
    pub account_id: String,
    pub cloud_workspace_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SyncEntityType {
    Workspace,
    Connection,
    WorkspaceVariable,
    WorkspaceEnvironment,
    WorkspaceEnvironmentVariable,
    ApiCollection,
    ApiFolder,
    ApiRequest,
    SshTask,
    SshTaskStep,
    Flow,
}

impl Serialize for SyncEntityType {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for SyncEntityType {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        let wire_name = String::deserialize(deserializer)?;
        Self::parse(&wire_name)
            .map_err(|_| serde::de::Error::custom("unsupported sync entity type"))
    }
}

impl SyncEntityType {
    pub fn as_str(self) -> &'static str {
        crate::sync_entity_descriptor(self).wire_name
    }

    pub fn topology_rank(self) -> i64 {
        crate::sync_entity_descriptor(self).topology_rank
    }

    pub fn payload_schema_version(self) -> i64 {
        crate::sync_entity_descriptor(self).payload_schema_version
    }

    pub fn reader_revision(self) -> i64 {
        crate::sync_entity_descriptor(self).reader_revision
    }

    pub fn parse(value: &str) -> Result<Self, SyncError> {
        crate::SYNC_ENTITY_REGISTRY
            .iter()
            .find(|descriptor| descriptor.wire_name == value)
            .map(|descriptor| descriptor.entity_type)
            .ok_or(SyncError::InvalidData)
    }
}

impl TryFrom<DomainEntityType> for SyncEntityType {
    type Error = SyncError;

    fn try_from(value: DomainEntityType) -> Result<Self, Self::Error> {
        Ok(match value {
            DomainEntityType::Workspace => Self::Workspace,
            DomainEntityType::Connection => Self::Connection,
            DomainEntityType::WorkspaceVariable => Self::WorkspaceVariable,
            DomainEntityType::WorkspaceEnvironment => Self::WorkspaceEnvironment,
            DomainEntityType::WorkspaceEnvironmentVariable => Self::WorkspaceEnvironmentVariable,
            DomainEntityType::ApiCollection => Self::ApiCollection,
            DomainEntityType::ApiFolder => Self::ApiFolder,
            DomainEntityType::ApiRequest => Self::ApiRequest,
            DomainEntityType::SshTask => Self::SshTask,
            DomainEntityType::SshTaskStep => Self::SshTaskStep,
            DomainEntityType::FlowDefinition => Self::Flow,
        })
    }
}

impl From<SyncEntityType> for DomainEntityType {
    fn from(value: SyncEntityType) -> Self {
        match value {
            SyncEntityType::Workspace => Self::Workspace,
            SyncEntityType::Connection => Self::Connection,
            SyncEntityType::WorkspaceVariable => Self::WorkspaceVariable,
            SyncEntityType::WorkspaceEnvironment => Self::WorkspaceEnvironment,
            SyncEntityType::WorkspaceEnvironmentVariable => Self::WorkspaceEnvironmentVariable,
            SyncEntityType::ApiCollection => Self::ApiCollection,
            SyncEntityType::ApiFolder => Self::ApiFolder,
            SyncEntityType::ApiRequest => Self::ApiRequest,
            SyncEntityType::SshTask => Self::SshTask,
            SyncEntityType::SshTaskStep => Self::SshTaskStep,
            SyncEntityType::Flow => Self::FlowDefinition,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SyncOperation {
    Upsert,
    Delete,
}

impl SyncOperation {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Upsert => "upsert",
            Self::Delete => "delete",
        }
    }

    pub fn parse(value: &str) -> Result<Self, SyncError> {
        match value {
            "upsert" => Ok(Self::Upsert),
            "delete" => Ok(Self::Delete),
            _ => Err(SyncError::InvalidData),
        }
    }
}

impl From<MutationOperation> for SyncOperation {
    fn from(value: MutationOperation) -> Self {
        match value {
            MutationOperation::Upsert => Self::Upsert,
            MutationOperation::Delete => Self::Delete,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudWorkspace {
    pub cloud_workspace_id: String,
    pub root_entity_id: String,
    #[serde(default)]
    pub name: Option<String>,
    pub current_cursor: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCloudWorkspaceRequest {
    pub protocol_version: u32,
    pub root_entity_id: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PushOperation {
    pub operation_id: String,
    pub entity_type: SyncEntityType,
    pub entity_id: String,
    pub parent_entity_id: Option<String>,
    pub operation: SyncOperation,
    pub base_version: i64,
    pub payload_schema_version: i64,
    pub payload: Option<Value>,
}

impl fmt::Debug for PushOperation {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PushOperation")
            .field("operation_id", &self.operation_id)
            .field("entity_type", &self.entity_type)
            .field("entity_id", &self.entity_id)
            .field("operation", &self.operation)
            .field("base_version", &self.base_version)
            .field("payload", &self.payload.as_ref().map(|_| "[CANONICAL]"))
            .finish()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PushRequest {
    pub protocol_version: u32,
    pub operations: Vec<PushOperation>,
}

impl PushRequest {
    pub(crate) const NORMAL_MAX_BYTES: usize = 512 * 1024;
    // Reserve the wrapper and separators inside the Protocol 5 body limit.
    pub(crate) const DELETE_MAX_BYTES: usize = 1024 * 1024 - 1024;
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
pub enum PushResultStatus {
    #[serde(rename = "applied")]
    Applied,
    #[serde(rename = "noOp")]
    NoOp,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    pub operation_id: String,
    pub server_version: i64,
    pub cursor: i64,
    pub status: PushResultStatus,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResponse {
    pub protocol_version: u32,
    pub current_cursor: i64,
    pub results: Vec<PushResult>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteChange {
    pub cursor: i64,
    pub operation_id: String,
    /// Raw wire name. Recognition belongs to the Registry-backed apply layer so
    /// a future entity cannot make the entire Changes page fail to decode.
    pub entity_type: String,
    pub entity_id: String,
    pub parent_entity_id: Option<String>,
    pub operation: SyncOperation,
    pub server_version: i64,
    pub payload_schema_version: i64,
    pub payload: Option<Value>,
    pub deleted_at: Option<String>,
}

impl fmt::Debug for RemoteChange {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RemoteChange")
            .field("cursor", &self.cursor)
            .field("operation_id", &self.operation_id)
            .field("entity_type", &self.entity_type)
            .field("entity_id", &self.entity_id)
            .field("operation", &self.operation)
            .field("server_version", &self.server_version)
            .field("payload", &self.payload.as_ref().map(|_| "[CANONICAL]"))
            .finish()
    }
}

impl RemoteChange {
    pub fn known_entity_type(&self) -> Option<SyncEntityType> {
        SyncEntityType::parse(&self.entity_type).ok()
    }

    pub fn key(&self, workspace_id: &str, entity_type: SyncEntityType) -> DomainEntityKey {
        let mut key = DomainEntityKey::new(
            DomainEntityType::from(entity_type),
            workspace_id,
            &self.entity_id,
        );
        key.parent_entity_id.clone_from(&self.parent_entity_id);
        key
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangesPage {
    pub protocol_version: u32,
    pub cloud_workspace_id: String,
    pub current_cursor: i64,
    pub next_cursor: i64,
    pub changes: Vec<RemoteChange>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotItem {
    /// Raw wire name for the same tolerant-reader reason as `RemoteChange`.
    pub entity_type: String,
    pub entity_id: String,
    pub parent_entity_id: Option<String>,
    pub server_version: i64,
    pub payload_schema_version: i64,
    pub payload: Value,
}

impl fmt::Debug for SnapshotItem {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SnapshotItem")
            .field("entity_type", &self.entity_type)
            .field("entity_id", &self.entity_id)
            .field("server_version", &self.server_version)
            .field("payload", &"[CANONICAL]")
            .finish()
    }
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProtocolDeclaration {
    pub supported_protocol_versions: Vec<u32>,
    #[serde(default)]
    pub features: Vec<String>,
}

impl SnapshotItem {
    pub fn known_entity_type(&self) -> Option<SyncEntityType> {
        SyncEntityType::parse(&self.entity_type).ok()
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotPage {
    pub protocol_version: u32,
    pub cloud_workspace_id: String,
    pub at_cursor: i64,
    pub current_cursor: i64,
    pub items: Vec<SnapshotItem>,
    pub next_page_token: Option<String>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictDetails {
    pub entity_type: SyncEntityType,
    pub entity_id: String,
    pub parent_entity_id: Option<String>,
    pub server_version: i64,
    pub operation: SyncOperation,
    pub payload_schema_version: i64,
    pub payload: Option<Value>,
}

impl fmt::Debug for SyncConflictDetails {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SyncConflictDetails")
            .field("entity_type", &self.entity_type)
            .field("entity_id", &self.entity_id)
            .field("server_version", &self.server_version)
            .field("operation", &self.operation)
            .field("payload", &self.payload.as_ref().map(|_| "[CANONICAL]"))
            .finish()
    }
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct OutboxEntry {
    pub account_id: String,
    pub operation_id: String,
    pub local_workspace_id: String,
    pub cloud_workspace_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub parent_entity_id: Option<String>,
    pub operation: String,
    pub base_version: i64,
    pub payload_schema_version: i64,
    pub canonical_payload_json: Option<String>,
    pub deleted_at: Option<String>,
    pub content_revision: i64,
    pub status: String,
    pub attempt_count: i64,
    pub last_error: Option<String>,
}

impl OutboxEntry {
    // A deferred delete may still need its local deletion timestamp checked
    // before dispatch. The timestamp is absent from the wire representation.
    pub(crate) fn wire_operation(&self) -> Result<PushOperation, SyncError> {
        let operation = SyncOperation::parse(&self.operation)?;
        let payload = self
            .canonical_payload_json
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|_| SyncError::InvalidData)?;
        if (operation == SyncOperation::Upsert) != payload.is_some() {
            return Err(SyncError::InvalidData);
        }
        Ok(PushOperation {
            operation_id: self.operation_id.clone(),
            entity_type: SyncEntityType::parse(&self.entity_type)?,
            entity_id: self.entity_id.clone(),
            parent_entity_id: self.parent_entity_id.clone(),
            operation,
            base_version: self.base_version,
            payload_schema_version: self.payload_schema_version,
            payload,
        })
    }
}

#[derive(Debug, Clone, sqlx::FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeadLetterView {
    pub operation_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub entity_name: Option<String>,
    pub error_code: String,
}

#[derive(Debug, Clone, sqlx::FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBinding {
    pub account_id: String,
    pub local_workspace_id: String,
    pub cloud_workspace_id: String,
    pub last_pulled_cursor: i64,
    pub sync_enabled: bool,
    pub state: String,
    pub initial_cursor: Option<i64>,
    pub initial_total: i64,
    pub initial_confirmed: i64,
    pub initialization_checkpoint: Option<String>,
    pub generation: i64,
    pub last_success_at: Option<String>,
    pub last_error: Option<String>,
    pub consecutive_failure_count: i64,
}

#[derive(Debug, Clone, sqlx::FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflict {
    pub account_id: String,
    pub cloud_workspace_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub server_version: i64,
    pub conflict_payload_schema_version: Option<i64>,
    pub conflict_remote_payload_json: Option<String>,
    pub conflict_remote_operation: Option<String>,
    pub conflict_parent_entity_id: Option<String>,
    pub conflict_deleted_at: Option<String>,
    pub conflict_operation_id: Option<String>,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct RemoteEntityRecord {
    pub account_id: String,
    pub cloud_workspace_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub parent_entity_id: Option<String>,
    pub server_version: i64,
    pub payload_schema_version: i64,
    pub operation: String,
    pub canonical_payload_json: Option<String>,
    pub deleted_at: Option<String>,
    pub operation_id: Option<String>,
    pub compatibility_state: String,
}

/// The version reviewed by a human, including changes to local descendants.
/// Decimal strings keep SQLite clocks lossless across the JavaScript bridge.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictReview {
    pub cloud_workspace_id: String,
    pub entity_type: SyncEntityType,
    pub entity_id: String,
    pub server_version: String,
    pub operation: String,
    pub pulled_cursor: String,
    pub local_revision: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflictView {
    pub review: SyncConflictReview,
    pub parent_entity_id: Option<String>,
    pub cloud_workspace_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub server_version: i64,
    pub operation: String,
    pub local_payload: Option<Value>,
    pub remote_payload: Option<Value>,
    pub local_secret_present: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    pub binding: Option<SyncBinding>,
    pub pending_count: i64,
    pub uncertain_count: i64,
    pub in_flight_count: i64,
    pub dead_count: i64,
    pub dead_letters: Vec<DeadLetterView>,
    pub conflict_count: i64,
    pub running: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDiagnostics {
    pub local_workspace_id: String,
    pub remote_workspace_id: String,
    pub last_push_at: Option<String>,
    pub last_pull_at: Option<String>,
    pub pending_outbox_count: i64,
    pub dead_outbox_count: i64,
    pub dead_letters: Vec<DeadLetterView>,
    pub pull_cursor: i64,
    pub last_error_code: Option<String>,
    pub consecutive_failure_count: i64,
    pub next_retry_at: Option<String>,
    pub last_server_error_code: Option<String>,
    pub last_server_request_id: Option<String>,
    pub last_http_status: Option<i64>,
    pub last_sync_phase: Option<String>,
    pub recent_events: Vec<SyncDiagnosticEvent>,
}

#[derive(Debug, Clone, sqlx::FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDiagnosticEvent {
    pub source: Option<String>,
    pub category: String,
    pub error_code: String,
    pub request_id: Option<String>,
    pub http_status: Option<i64>,
    pub phase: Option<String>,
    pub operation_id: Option<String>,
    pub operation_index: Option<i64>,
    pub entity_type: Option<String>,
    pub entity_id: Option<String>,
    pub occurred_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadDecision {
    Cancel,
    DownloadToNewWorkspace,
}

#[derive(Clone)]
pub struct SyncDependencies {
    pub clock: Arc<dyn Clock>,
    pub ids: Arc<dyn IdGenerator>,
}

impl Default for SyncDependencies {
    fn default() -> Self {
        Self {
            clock: Arc::new(SystemClock),
            ids: Arc::new(UuidGenerator),
        }
    }
}

impl fmt::Debug for SyncDependencies {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("SyncDependencies { clock: .., ids: .. }")
    }
}
