use unfour_core::domain::{
    ExternalApiCollectionApply, ExternalApiCollectionUpsert, ExternalApiFolderApply,
    ExternalApiFolderUpsert, ExternalApiRequestApply, ExternalApiRequestUpsert, ExternalApplyPage,
    ExternalConnectionApply, ExternalConnectionUpsert, ExternalDelete, ExternalSshTaskApply,
    ExternalSshTaskStepApply, ExternalSshTaskStepUpsert, ExternalSshTaskUpsert,
    ExternalVariableValue, ExternalWorkspaceApply, ExternalWorkspaceEnvironmentApply,
    ExternalWorkspaceEnvironmentUpsert, ExternalWorkspaceEnvironmentVariableApply,
    ExternalWorkspaceEnvironmentVariableUpsert, ExternalWorkspaceUpsert,
    ExternalWorkspaceVariableApply, ExternalWorkspaceVariableUpsert,
};

use super::{
    ApiCollectionPayload, ApiFolderPayload, ApiRequestPayload, ConnectionPayload,
    EnvironmentPayload, SshTaskPayload, SshTaskStepPayload, VariablePayload, WorkspacePayload,
};
use crate::canonical_parent::validate_parent;
use crate::{RemoteChange, SnapshotItem, SyncEntityType, SyncError, SyncOperation};

fn external_value(
    is_secret: bool,
    value: Option<String>,
) -> Result<ExternalVariableValue, SyncError> {
    match (is_secret, value) {
        (true, None) => Ok(ExternalVariableValue::PreserveLocal),
        (false, Some(value)) => Ok(ExternalVariableValue::Set(value)),
        _ => Err(SyncError::InvalidData),
    }
}

pub fn parse_snapshot_item(
    workspace_id: &str,
    item: &SnapshotItem,
) -> Result<ExternalApplyPage, SyncError> {
    let entity_type = SyncEntityType::parse(&item.entity_type)?;
    parse_remote_change_as(
        workspace_id,
        entity_type,
        &RemoteChange {
            cursor: 0,
            operation_id: "snapshot".to_string(),
            entity_type: item.entity_type.clone(),
            entity_id: item.entity_id.clone(),
            parent_entity_id: item.parent_entity_id.clone(),
            operation: SyncOperation::Upsert,
            server_version: item.server_version,
            payload_schema_version: item.payload_schema_version,
            payload: Some(item.payload.clone()),
            deleted_at: None,
        },
    )
}

pub(crate) fn snapshot_workspace_name(
    workspace_id: &str,
    item: &SnapshotItem,
) -> Result<Option<String>, SyncError> {
    if item.entity_type != SyncEntityType::Workspace.as_str() {
        return Ok(None);
    }
    let page = parse_snapshot_item(workspace_id, item)?;
    match page.workspaces.into_iter().next() {
        Some(ExternalWorkspaceApply::Upsert(workspace)) => Ok(Some(workspace.name)),
        _ => Err(SyncError::InvalidData),
    }
}

/// Strict Cloud Sync payload parser. Most entity identities come only from the
/// envelope. Protocol 5 Connection payloads repeat their aggregate identity;
/// those fields must exactly match the envelope and target workspace.
pub fn parse_remote_change(
    workspace_id: &str,
    change: &RemoteChange,
) -> Result<ExternalApplyPage, SyncError> {
    let entity_type = SyncEntityType::parse(&change.entity_type)?;
    parse_remote_change_as(workspace_id, entity_type, change)
}

pub(crate) fn parse_remote_change_as(
    workspace_id: &str,
    entity_type: SyncEntityType,
    change: &RemoteChange,
) -> Result<ExternalApplyPage, SyncError> {
    if entity_type == SyncEntityType::Flow {
        let mut page = ExternalApplyPage::default();
        page.flow_definitions
            .push(crate::flow_definition::parse_change(workspace_id, change)?);
        return Ok(page);
    }
    if change.entity_id.trim().is_empty()
        || change.server_version < 1
        || change.payload_schema_version < 1
    {
        return Err(SyncError::InvalidData);
    }
    validate_parent(
        workspace_id,
        entity_type,
        &change.entity_id,
        change.parent_entity_id.as_deref(),
    )?;
    if change.operation == SyncOperation::Delete {
        if change.payload.is_some() {
            return Err(SyncError::InvalidData);
        }
        let deleted_at = change.deleted_at.clone().ok_or(SyncError::InvalidData)?;
        chrono::DateTime::parse_from_rfc3339(&deleted_at).map_err(|_| SyncError::InvalidData)?;
        let delete = ExternalDelete {
            entity: change.key(workspace_id, entity_type),
            deleted_at,
        };
        return Ok(delete_page(entity_type, delete));
    }
    if change.payload_schema_version != entity_type.payload_schema_version() {
        return Err(SyncError::InvalidData);
    }
    if change.deleted_at.is_some() {
        return Err(SyncError::InvalidData);
    }
    let payload = change.payload.clone().ok_or(SyncError::InvalidData)?;
    let mut page = ExternalApplyPage::default();
    match entity_type {
        SyncEntityType::Flow => unreachable!("Flow parsed above"),
        SyncEntityType::Workspace => {
            let payload: WorkspacePayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            if payload.deleted_at.is_some() {
                return Err(SyncError::InvalidData);
            }
            page.workspaces
                .push(ExternalWorkspaceApply::Upsert(ExternalWorkspaceUpsert {
                    id: change.entity_id.clone(),
                    name: payload.name,
                    environment_type: payload.environment_type,
                    mcp_policy: payload.mcp_policy,
                    created_at: payload.created_at,
                    updated_at: payload.updated_at,
                }));
        }
        SyncEntityType::Connection => {
            let payload: ConnectionPayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            if payload.id != change.entity_id || payload.workspace_id != workspace_id {
                return Err(SyncError::InvalidData);
            }
            page.connections
                .push(ExternalConnectionApply::Upsert(ExternalConnectionUpsert {
                    id: payload.id,
                    workspace_id: payload.workspace_id,
                    connection_type: payload.connection_type,
                    name: payload.name,
                    host: payload.host,
                    port: payload.port,
                    config: payload.config,
                    created_at: payload.created_at,
                    updated_at: payload.updated_at,
                }));
        }
        SyncEntityType::WorkspaceVariable => {
            let payload: VariablePayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            if payload.deleted_at.is_some() {
                return Err(SyncError::InvalidData);
            }
            page.workspace_variables
                .push(ExternalWorkspaceVariableApply::Upsert(
                    ExternalWorkspaceVariableUpsert {
                        id: change.entity_id.clone(),
                        workspace_id: workspace_id.to_string(),
                        key: payload.key,
                        value: external_value(payload.is_secret, payload.value)?,
                        is_secret: payload.is_secret,
                        is_enabled: payload.is_enabled,
                        description: payload.description,
                        sort_order: payload.sort_order,
                        created_at: payload.created_at,
                        updated_at: payload.updated_at,
                    },
                ));
        }
        SyncEntityType::WorkspaceEnvironment => {
            let payload: EnvironmentPayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            if payload.deleted_at.is_some() {
                return Err(SyncError::InvalidData);
            }
            page.workspace_environments
                .push(ExternalWorkspaceEnvironmentApply::Upsert(
                    ExternalWorkspaceEnvironmentUpsert {
                        id: change.entity_id.clone(),
                        workspace_id: workspace_id.to_string(),
                        name: payload.name,
                        sort_order: payload.sort_order,
                        created_at: payload.created_at,
                        updated_at: payload.updated_at,
                    },
                ));
        }
        SyncEntityType::WorkspaceEnvironmentVariable => {
            let payload: VariablePayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            if payload.deleted_at.is_some() {
                return Err(SyncError::InvalidData);
            }
            page.workspace_environment_variables.push(
                ExternalWorkspaceEnvironmentVariableApply::Upsert(
                    ExternalWorkspaceEnvironmentVariableUpsert {
                        id: change.entity_id.clone(),
                        workspace_id: workspace_id.to_string(),
                        environment_id: change
                            .parent_entity_id
                            .clone()
                            .ok_or(SyncError::InvalidData)?,
                        key: payload.key,
                        value: external_value(payload.is_secret, payload.value)?,
                        is_secret: payload.is_secret,
                        is_enabled: payload.is_enabled,
                        description: payload.description,
                        sort_order: payload.sort_order,
                        created_at: payload.created_at,
                        updated_at: payload.updated_at,
                    },
                ),
            );
        }
        SyncEntityType::ApiCollection => {
            let payload: ApiCollectionPayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            page.api_collections
                .push(ExternalApiCollectionApply::Upsert(
                    ExternalApiCollectionUpsert {
                        id: change.entity_id.clone(),
                        workspace_id: workspace_id.to_string(),
                        name: payload.name,
                        description: payload.description,
                        sort_order: payload
                            .sort_order
                            .and_then(|rank| rank.as_i64())
                            .and_then(ExternalApiCollectionUpsert::portable_position),
                        created_at: payload.created_at,
                        updated_at: payload.updated_at,
                    },
                ));
        }
        SyncEntityType::ApiFolder => {
            let payload: ApiFolderPayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            let effective_parent = payload
                .parent_folder_id
                .as_deref()
                .unwrap_or(&payload.collection_id);
            if change.parent_entity_id.as_deref() != Some(effective_parent) {
                return Err(SyncError::InvalidData);
            }
            page.api_folders
                .push(ExternalApiFolderApply::Upsert(ExternalApiFolderUpsert {
                    id: change.entity_id.clone(),
                    workspace_id: workspace_id.to_string(),
                    collection_id: payload.collection_id,
                    parent_folder_id: payload.parent_folder_id,
                    name: payload.name,
                    sort_order: payload.sort_order,
                    created_at: payload.created_at,
                    updated_at: payload.updated_at,
                }));
        }
        SyncEntityType::ApiRequest => {
            let payload: ApiRequestPayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            let effective_parent = payload
                .parent_folder_id
                .as_deref()
                .unwrap_or(&payload.collection_id);
            if change.parent_entity_id.as_deref() != Some(effective_parent) {
                return Err(SyncError::InvalidData);
            }
            page.api_requests
                .push(ExternalApiRequestApply::Upsert(Box::new(
                    ExternalApiRequestUpsert {
                        id: change.entity_id.clone(),
                        workspace_id: workspace_id.to_string(),
                        collection_id: payload.collection_id,
                        parent_folder_id: payload.parent_folder_id,
                        name: payload.name,
                        sort_order: payload.sort_order,
                        auth_json: payload.auth_json,
                        method: payload.method,
                        url: payload.url,
                        headers: payload.headers,
                        query: payload.query,
                        body: payload.body,
                        body_kind: payload.body_kind,
                        settings_json: payload.settings_json,
                        pre_request_script: payload.pre_request_script,
                        post_response_script: payload.post_response_script,
                        script_schema_version: payload.script_schema_version,
                        created_at: payload.created_at,
                        updated_at: payload.updated_at,
                    },
                )));
        }
        SyncEntityType::SshTask => {
            let payload: SshTaskPayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            page.ssh_tasks
                .push(ExternalSshTaskApply::Upsert(ExternalSshTaskUpsert {
                    id: change.entity_id.clone(),
                    workspace_id: workspace_id.to_string(),
                    name: payload.name,
                    description: payload.description,
                    sort_order: payload.sort_order,
                    created_at: payload.created_at,
                    updated_at: payload.updated_at,
                }));
        }
        SyncEntityType::SshTaskStep => {
            let payload: SshTaskStepPayload =
                serde_json::from_value(payload).map_err(|_| SyncError::InvalidData)?;
            if change.parent_entity_id.as_deref() != Some(payload.task_id.as_str()) {
                return Err(SyncError::InvalidData);
            }
            page.ssh_task_steps.push(ExternalSshTaskStepApply::Upsert(
                ExternalSshTaskStepUpsert {
                    id: change.entity_id.clone(),
                    workspace_id: workspace_id.to_string(),
                    task_id: payload.task_id,
                    name: payload.name,
                    step_type: payload.step_type,
                    position: payload.position,
                    enabled: payload.enabled,
                    config_version: payload.config_version,
                    config_json: payload.config_json,
                    created_at: payload.created_at,
                    updated_at: payload.updated_at,
                },
            ));
        }
    }
    Ok(page)
}

fn delete_page(entity_type: SyncEntityType, delete: ExternalDelete) -> ExternalApplyPage {
    let mut page = ExternalApplyPage::default();
    match entity_type {
        SyncEntityType::Flow => {
            page.flow_definitions
                .push(unfour_core::domain::ExternalFlowDefinitionApply::Delete(
                    delete,
                ))
        }
        SyncEntityType::Workspace => page.workspaces.push(ExternalWorkspaceApply::Delete(delete)),
        SyncEntityType::Connection => page
            .connections
            .push(ExternalConnectionApply::Delete(delete)),
        SyncEntityType::WorkspaceVariable => page
            .workspace_variables
            .push(ExternalWorkspaceVariableApply::Delete(delete)),
        SyncEntityType::WorkspaceEnvironment => page
            .workspace_environments
            .push(ExternalWorkspaceEnvironmentApply::Delete(delete)),
        SyncEntityType::WorkspaceEnvironmentVariable => page
            .workspace_environment_variables
            .push(ExternalWorkspaceEnvironmentVariableApply::Delete(delete)),
        SyncEntityType::ApiCollection => page
            .api_collections
            .push(ExternalApiCollectionApply::Delete(delete)),
        SyncEntityType::ApiFolder => page
            .api_folders
            .push(ExternalApiFolderApply::Delete(delete)),
        SyncEntityType::ApiRequest => page
            .api_requests
            .push(ExternalApiRequestApply::Delete(delete)),
        SyncEntityType::SshTask => page.ssh_tasks.push(ExternalSshTaskApply::Delete(delete)),
        SyncEntityType::SshTaskStep => page
            .ssh_task_steps
            .push(ExternalSshTaskStepApply::Delete(delete)),
    }
    page
}
