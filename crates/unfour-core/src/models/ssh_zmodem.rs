use serde::{Deserialize, Serialize};

pub type SshZmodemSessionInput = super::SshCloseInput;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshZmodemStartInput {
    pub workspace_id: String,
    pub session_id: String,
    /// Identifies the live PTY even when a reconnect reuses the same session ID.
    pub generation: String,
    pub transfer_id: Option<String>,
    pub local_paths: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshZmodemCancelInput {
    pub workspace_id: String,
    pub session_id: String,
    pub transfer_id: String,
}

/// Live state only. No file paths or protocol payloads cross the output channel.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshZmodemTransfer {
    pub workspace_id: String,
    pub session_id: String,
    pub generation: String,
    pub transfer_id: String,
    pub status: String,
    pub can_drop: bool,
    pub file_name: Option<String>,
    pub transferred_bytes: u64,
    pub total_bytes: u64,
    pub file_index: u32,
    pub file_count: u32,
    pub skipped_files: u32,
    pub error_code: Option<String>,
}
