use serde_json::Value;
use unfour_core::domain::{
    DomainEntityKey, DomainEntityType, DomainSnapshot, ExternalApiCollectionUpsert,
    SnapshotVariableValue,
};
use unfour_core::redaction::has_duplicate_json_members;

use super::{
    ApiCollectionPayload, ApiFolderPayload, ApiRequestPayload, CanonicalIntent,
    CanonicalSnapshotIntent, ConnectionPayload, EnvironmentPayload, SshTaskPayload,
    SshTaskStepPayload, VariablePayload, WorkspacePayload,
};
use crate::canonical_parent::canonical_parent;
use crate::{SyncEntityType, SyncError, SyncOperation};

fn snapshot_value(
    value: SnapshotVariableValue,
    is_secret: bool,
) -> Result<Option<String>, SyncError> {
    match (is_secret, value) {
        (true, SnapshotVariableValue::SecretRedacted) => Ok(None),
        (false, SnapshotVariableValue::Plain(value)) => Ok(Some(value)),
        _ => Err(SyncError::InvalidData),
    }
}

/// Converts a Core snapshot into the Cloud Sync intrinsic payload. The transaction
/// hook uses `canonical_intent_on` so intrinsic fields are captured from
/// the same committed SQLite view; this helper is for safe UI display.
pub fn canonical_payload(snapshot: DomainSnapshot) -> Result<Option<Value>, SyncError> {
    if let DomainSnapshot::ApiRequest(request) = &snapshot {
        if request.body_kind == unfour_core::models::MULTIPART_BODY_KIND {
            unfour_core::models::parse_multipart_definition(request.body.as_deref())
                .map_err(|_| SyncError::InvalidData)?;
        }
    }
    let value = match snapshot {
        DomainSnapshot::Workspace(snapshot) => serde_json::to_value(WorkspacePayload {
            name: snapshot.name,
            environment_type: snapshot.environment_type,
            mcp_policy: snapshot.mcp_policy,
            created_at: snapshot.created_at,
            updated_at: snapshot.updated_at,
            deleted_at: None,
        }),
        DomainSnapshot::Connection(snapshot) => serde_json::to_value(ConnectionPayload {
            id: snapshot.id,
            workspace_id: snapshot.workspace_id,
            connection_type: snapshot.connection_type,
            name: snapshot.name,
            host: snapshot.host,
            port: snapshot.port,
            config: snapshot.config,
            created_at: snapshot.created_at,
            updated_at: snapshot.updated_at,
        }),
        DomainSnapshot::WorkspaceVariable(snapshot) => {
            let is_secret = unfour_core::redaction::is_sensitive_workspace_variable(
                &snapshot.key,
                match &snapshot.value {
                    SnapshotVariableValue::Plain(value) => value,
                    _ => "",
                },
                snapshot.is_secret,
            );
            let value = if is_secret && !snapshot.is_secret {
                None
            } else {
                snapshot_value(snapshot.value, snapshot.is_secret)?
            };
            serde_json::to_value(VariablePayload {
                key: snapshot.key,
                value,
                is_secret,
                is_enabled: snapshot.is_enabled,
                description: snapshot.description,
                sort_order: snapshot.sort_order,
                created_at: snapshot.created_at,
                updated_at: snapshot.updated_at,
                deleted_at: None,
            })
        }
        DomainSnapshot::WorkspaceEnvironment(snapshot) => {
            serde_json::to_value(EnvironmentPayload {
                name: snapshot.name,
                sort_order: snapshot.sort_order,
                created_at: snapshot.created_at,
                updated_at: snapshot.updated_at,
                deleted_at: None,
            })
        }
        DomainSnapshot::WorkspaceEnvironmentVariable(snapshot) => {
            let is_secret = unfour_core::redaction::is_sensitive_workspace_variable(
                &snapshot.key,
                match &snapshot.value {
                    SnapshotVariableValue::Plain(value) => value,
                    _ => "",
                },
                snapshot.is_secret,
            );
            let value = if is_secret && !snapshot.is_secret {
                None
            } else {
                snapshot_value(snapshot.value, snapshot.is_secret)?
            };
            serde_json::to_value(VariablePayload {
                key: snapshot.key,
                value,
                is_secret,
                is_enabled: snapshot.is_enabled,
                description: snapshot.description,
                sort_order: snapshot.sort_order,
                created_at: snapshot.created_at,
                updated_at: snapshot.updated_at,
                deleted_at: None,
            })
        }
        DomainSnapshot::ApiCollection(snapshot) => serde_json::to_value(ApiCollectionPayload {
            name: snapshot.name,
            description: snapshot.description,
            sort_order: ExternalApiCollectionUpsert::portable_position(snapshot.sort_order)
                .map(Value::from),
            created_at: snapshot.created_at,
            updated_at: snapshot.updated_at,
        }),
        DomainSnapshot::ApiFolder(snapshot) => serde_json::to_value(ApiFolderPayload {
            collection_id: snapshot.collection_id,
            parent_folder_id: snapshot.parent_folder_id,
            name: snapshot.name,
            sort_order: snapshot.sort_order,
            created_at: snapshot.created_at,
            updated_at: snapshot.updated_at,
        }),
        DomainSnapshot::ApiRequest(snapshot) => serde_json::to_value(ApiRequestPayload {
            collection_id: snapshot.collection_id,
            parent_folder_id: snapshot.parent_folder_id,
            name: snapshot.name,
            sort_order: snapshot.sort_order,
            auth_json: snapshot.auth_json,
            method: snapshot.method,
            url: snapshot.url,
            headers: snapshot.headers,
            query: snapshot.query,
            body: snapshot.body,
            body_kind: snapshot.body_kind,
            settings_json: snapshot.settings_json,
            pre_request_script: snapshot.pre_request_script,
            post_response_script: snapshot.post_response_script,
            script_schema_version: snapshot.script_schema_version,
            created_at: snapshot.created_at,
            updated_at: snapshot.updated_at,
        }),
        DomainSnapshot::SshTask(snapshot) => serde_json::to_value(SshTaskPayload {
            name: snapshot.name,
            description: snapshot.description,
            sort_order: snapshot.sort_order,
            created_at: snapshot.created_at,
            updated_at: snapshot.updated_at,
        }),
        DomainSnapshot::SshTaskStep(snapshot) => serde_json::to_value(SshTaskStepPayload {
            task_id: snapshot.task_id,
            name: snapshot.name,
            step_type: snapshot.step_type,
            position: snapshot.position,
            enabled: snapshot.enabled,
            config_version: snapshot.config_version,
            config_json: snapshot.config_json,
            created_at: snapshot.created_at,
            updated_at: snapshot.updated_at,
        }),
        DomainSnapshot::FlowDefinition(snapshot) => {
            return crate::flow_definition::canonical_payload(&snapshot).map(Some)
        }
        DomainSnapshot::Tombstone(_) => return Ok(None),
    }
    .map_err(|_| SyncError::InvalidData)?;
    Ok(Some(value))
}

/// Recheck the frozen operation, not today's local record. An old canonical
/// API payload has the snapshot's wire fields but omits local identity and
/// revision. Supply those only to the copy used for the HTTP domain projection.
pub(crate) fn api_retry_is_safe(entry: &crate::OutboxEntry, payload: &Value) -> bool {
    let Some(original) = payload.as_object() else {
        return false;
    };
    // Value keeps only the last member. Check the original envelope and
    // embedded documents even when the projection leaves a string unchanged.
    if entry
        .canonical_payload_json
        .as_deref()
        .is_none_or(has_duplicate_json_members)
        || ["authJson", "body", "settingsJson"].iter().any(|key| {
            original
                .get(*key)
                .and_then(Value::as_str)
                .is_some_and(has_duplicate_json_members)
        })
    {
        return false;
    }
    let mut fields = original.clone();
    fields.insert("id".into(), Value::from(entry.entity_id.as_str()));
    fields.insert(
        "workspaceId".into(),
        Value::from(entry.local_workspace_id.as_str()),
    );
    fields.insert("revision".into(), Value::from(entry.content_revision));
    fields
        .entry("settingsJson")
        .or_insert_with(|| Value::String(super::default_api_request_settings_json()));
    let Ok(mut snapshot) = serde_json::from_value(Value::Object(fields)) else {
        return false;
    };
    if unfour_http_engine::sanitize_portable_api_request(&mut snapshot).is_err() {
        return false;
    }
    let Ok(Some(safe)) = canonical_payload(DomainSnapshot::ApiRequest(snapshot)) else {
        return false;
    };

    // Older writers could omit optional fields. Do not reject whitespace or
    // object-key order in serialized JSON. No comparison changes the wire bytes.
    original.iter().all(|(key, old)| {
        let Some(projected) = safe.get(key) else {
            return false;
        };
        if old == projected {
            return true;
        }
        if matches!(key.as_str(), "authJson" | "body") {
            if let (Some(old), Some(projected)) = (old.as_str(), projected.as_str()) {
                if let (Ok(a), Ok(b)) = (
                    serde_json::from_str::<Value>(old),
                    serde_json::from_str::<Value>(projected),
                ) {
                    return a == b;
                }
            }
        }
        false
    })
}

/// Builds wire content exclusively from Core's domain snapshot. API request
/// and SSH Task config fields have already crossed Core's canonical/redaction
/// boundary before Pro sees them.
pub(crate) fn canonical_snapshot_intent(
    snapshot: DomainSnapshot,
) -> Result<CanonicalSnapshotIntent, SyncError> {
    let (mut entity, revision, deleted_at) = match &snapshot {
        DomainSnapshot::Workspace(value) => (
            DomainEntityKey::new(DomainEntityType::Workspace, &value.id, &value.id),
            value.revision,
            None,
        ),
        DomainSnapshot::Connection(value) => (
            DomainEntityKey::new(DomainEntityType::Connection, &value.workspace_id, &value.id),
            value.revision,
            None,
        ),
        DomainSnapshot::WorkspaceVariable(value) => (
            DomainEntityKey::new(
                DomainEntityType::WorkspaceVariable,
                &value.workspace_id,
                &value.id,
            ),
            value.revision,
            None,
        ),
        DomainSnapshot::WorkspaceEnvironment(value) => (
            DomainEntityKey::new(
                DomainEntityType::WorkspaceEnvironment,
                &value.workspace_id,
                &value.id,
            ),
            value.revision,
            None,
        ),
        DomainSnapshot::WorkspaceEnvironmentVariable(value) => (
            DomainEntityKey::new(
                DomainEntityType::WorkspaceEnvironmentVariable,
                &value.workspace_id,
                &value.id,
            )
            .with_parent_entity_id(&value.environment_id),
            value.revision,
            None,
        ),
        DomainSnapshot::ApiCollection(value) => (
            DomainEntityKey::new(
                DomainEntityType::ApiCollection,
                &value.workspace_id,
                &value.id,
            ),
            value.revision,
            None,
        ),
        DomainSnapshot::ApiFolder(value) => (
            DomainEntityKey::new(DomainEntityType::ApiFolder, &value.workspace_id, &value.id)
                .with_parent_entity_id(
                    value
                        .parent_folder_id
                        .as_deref()
                        .unwrap_or(&value.collection_id),
                ),
            value.revision,
            None,
        ),
        DomainSnapshot::ApiRequest(value) => (
            DomainEntityKey::new(DomainEntityType::ApiRequest, &value.workspace_id, &value.id)
                .with_parent_entity_id(
                    value
                        .parent_folder_id
                        .as_deref()
                        .unwrap_or(&value.collection_id),
                ),
            value.revision,
            None,
        ),
        DomainSnapshot::SshTask(value) => (
            DomainEntityKey::new(DomainEntityType::SshTask, &value.workspace_id, &value.id),
            value.revision,
            None,
        ),
        DomainSnapshot::SshTaskStep(value) => (
            DomainEntityKey::new(
                DomainEntityType::SshTaskStep,
                &value.workspace_id,
                &value.id,
            )
            .with_parent_entity_id(&value.task_id),
            value.revision,
            None,
        ),
        DomainSnapshot::FlowDefinition(value) => (
            DomainEntityKey::new(
                DomainEntityType::FlowDefinition,
                &value.workspace_id,
                &value.id,
            ),
            value.revision,
            None,
        ),
        DomainSnapshot::Tombstone(value) => (
            value.entity.clone(),
            value.revision,
            Some(value.deleted_at.clone()),
        ),
    };
    let entity_type = SyncEntityType::try_from(entity.entity_type)?;
    entity.parent_entity_id = canonical_parent(
        entity_type,
        &entity.workspace_id,
        entity.parent_entity_id.as_deref(),
    )?;
    let operation = if deleted_at.is_some() {
        SyncOperation::Delete
    } else {
        SyncOperation::Upsert
    };
    let payload_json = canonical_payload(snapshot)?
        .map(|payload| serde_json::to_string(&payload).map_err(|_| SyncError::InvalidData))
        .transpose()?;
    Ok(CanonicalSnapshotIntent {
        entity: entity.clone(),
        revision,
        intent: CanonicalIntent {
            entity_type,
            parent_entity_id: entity.parent_entity_id,
            operation,
            payload_json,
            deleted_at,
        },
    })
}
