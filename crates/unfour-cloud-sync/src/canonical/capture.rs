use sqlx::SqliteConnection;
use unfour_core::domain::DomainMutation;

use super::{
    canonical_snapshot_intent, CanonicalIntent, EnvironmentPayload, VariablePayload,
    WorkspacePayload,
};
use crate::canonical_parent::{canonical_parent, protocol_parent};
use crate::{SyncEntityType, SyncError, SyncOperation};

/// Captures an immutable canonical intent inside the CommandBus transaction.
/// Secret rows deliberately omit `value`; no reusable secret can enter SQLite.
pub(crate) async fn canonical_intent_on(
    connection: &mut SqliteConnection,
    mutation: &DomainMutation,
) -> Result<CanonicalIntent, SyncError> {
    let entity_type = SyncEntityType::try_from(mutation.entity.entity_type)?;
    let operation = SyncOperation::from(mutation.operation);
    let snapshot = match entity_type {
        SyncEntityType::Flow => Some(
            unfour_flow_engine::FlowService::read_definition_snapshot_on(
                connection,
                &mutation.entity,
            )
            .await
            .map_err(|_| SyncError::Core)?,
        ),
        SyncEntityType::Connection => {
            // A device-local password edit advances the Redis connection's CAS
            // revision without producing a new portable definition. Freeze the
            // current definition before such an edit can overtake a pending push.
            let is_redis: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM connections WHERE workspace_id=? AND id=? AND connection_type='redis')",
            ).bind(&mutation.entity.workspace_id).bind(&mutation.entity.entity_id).fetch_one(&mut *connection).await?;
            if is_redis {
                Some(
                    unfour_redis_engine::exchange::snapshot_on(connection, &mutation.entity)
                        .await
                        .map_err(|_| SyncError::Core)?,
                )
            } else {
                None
            }
        }
        _ => None,
    };
    if let Some(snapshot) = snapshot {
        let captured = canonical_snapshot_intent(snapshot)?;
        if captured.revision != mutation.revision || captured.intent.operation != operation {
            return Err(SyncError::InvalidData);
        }
        return Ok(captured.intent);
    }
    if matches!(
        entity_type,
        SyncEntityType::Connection
            | SyncEntityType::ApiCollection
            | SyncEntityType::ApiFolder
            | SyncEntityType::ApiRequest
            | SyncEntityType::SshTask
            | SyncEntityType::SshTaskStep
    ) {
        return Ok(CanonicalIntent {
            entity_type,
            parent_entity_id: canonical_parent(
                entity_type,
                &mutation.entity.workspace_id,
                mutation.entity.parent_entity_id.as_deref(),
            )?,
            operation,
            payload_json: None,
            deleted_at: None,
        });
    }
    if operation == SyncOperation::Delete {
        let deleted_at = match entity_type {
            SyncEntityType::Flow => unreachable!("Flow captured above"),
            SyncEntityType::Workspace => sqlx::query_scalar::<_, String>(
                "SELECT deleted_at FROM workspaces WHERE id = ?1",
            )
            .bind(&mutation.entity.entity_id)
            .fetch_one(&mut *connection)
            .await?,
            SyncEntityType::WorkspaceVariable => sqlx::query_scalar::<_, String>(
                "SELECT deleted_at FROM workspace_variables WHERE id = ?1 AND workspace_id = ?2",
            )
            .bind(&mutation.entity.entity_id)
            .bind(&mutation.entity.workspace_id)
            .fetch_one(&mut *connection)
            .await?,
            SyncEntityType::WorkspaceEnvironment => sqlx::query_scalar::<_, String>(
                "SELECT deleted_at FROM workspace_environments WHERE id = ?1 AND workspace_id = ?2",
            )
            .bind(&mutation.entity.entity_id)
            .bind(&mutation.entity.workspace_id)
            .fetch_one(&mut *connection)
            .await?,
            SyncEntityType::WorkspaceEnvironmentVariable => sqlx::query_scalar::<_, String>(
                "SELECT deleted_at FROM workspace_environment_variables WHERE id = ?1 AND workspace_id = ?2",
            )
            .bind(&mutation.entity.entity_id)
            .bind(&mutation.entity.workspace_id)
            .fetch_one(&mut *connection)
            .await?,
            SyncEntityType::Connection
            | SyncEntityType::ApiCollection
            | SyncEntityType::ApiFolder
            | SyncEntityType::ApiRequest
            | SyncEntityType::SshTask
            | SyncEntityType::SshTaskStep => {
                unreachable!("Core domain intents are snapshot-materialized")
            }
        };
        return Ok(CanonicalIntent {
            entity_type,
            parent_entity_id: protocol_parent(connection, mutation).await?,
            operation,
            payload_json: None,
            deleted_at: Some(deleted_at),
        });
    }

    let payload = match entity_type {
        SyncEntityType::Flow => unreachable!("Flow captured above"),
        SyncEntityType::Workspace => {
            let row: (String, String, String, String, String, Option<String>) = sqlx::query_as(
                r#"SELECT name, environment_type, mcp_policy,
                           created_at, updated_at, deleted_at
                    FROM workspaces WHERE id = ?1"#,
            )
            .bind(&mutation.entity.entity_id)
            .fetch_one(&mut *connection)
            .await?;
            serde_json::to_value(WorkspacePayload {
                name: row.0,
                environment_type: row.1,
                mcp_policy: row.2,
                created_at: row.3,
                updated_at: row.4,
                deleted_at: row.5,
            })
        }
        SyncEntityType::WorkspaceVariable => {
            let row: (
                String,
                String,
                bool,
                bool,
                Option<String>,
                i64,
                String,
                String,
                Option<String>,
            ) = sqlx::query_as(
                r#"SELECT key, value, is_secret, is_enabled, description, sort_order,
                           created_at, updated_at, deleted_at
                    FROM workspace_variables WHERE id = ?1 AND workspace_id = ?2"#,
            )
            .bind(&mutation.entity.entity_id)
            .bind(&mutation.entity.workspace_id)
            .fetch_one(&mut *connection)
            .await?;
            let is_secret =
                unfour_core::redaction::is_sensitive_workspace_variable(&row.0, &row.1, row.2);
            serde_json::to_value(VariablePayload {
                key: row.0,
                value: (!is_secret).then_some(row.1),
                is_secret,
                is_enabled: row.3,
                description: row.4,
                sort_order: row.5,
                created_at: row.6,
                updated_at: row.7,
                deleted_at: row.8,
            })
        }
        SyncEntityType::WorkspaceEnvironment => {
            let row: (String, i64, String, String, Option<String>) = sqlx::query_as(
                r#"SELECT environment.name, environment.sort_order,
                           environment.created_at, environment.updated_at, environment.deleted_at
                    FROM workspace_environments AS environment
                    WHERE environment.id = ?1 AND environment.workspace_id = ?2"#,
            )
            .bind(&mutation.entity.entity_id)
            .bind(&mutation.entity.workspace_id)
            .fetch_one(&mut *connection)
            .await?;
            serde_json::to_value(EnvironmentPayload {
                name: row.0,
                sort_order: row.1,
                created_at: row.2,
                updated_at: row.3,
                deleted_at: row.4,
            })
        }
        SyncEntityType::WorkspaceEnvironmentVariable => {
            let row: (
                String,
                String,
                bool,
                bool,
                Option<String>,
                i64,
                String,
                String,
                Option<String>,
            ) = sqlx::query_as(
                r#"SELECT key, value, is_secret, is_enabled, description, sort_order,
                           created_at, updated_at, deleted_at
                    FROM workspace_environment_variables
                    WHERE id = ?1 AND workspace_id = ?2"#,
            )
            .bind(&mutation.entity.entity_id)
            .bind(&mutation.entity.workspace_id)
            .fetch_one(&mut *connection)
            .await?;
            let is_secret =
                unfour_core::redaction::is_sensitive_workspace_variable(&row.0, &row.1, row.2);
            serde_json::to_value(VariablePayload {
                key: row.0,
                value: (!is_secret).then_some(row.1),
                is_secret,
                is_enabled: row.3,
                description: row.4,
                sort_order: row.5,
                created_at: row.6,
                updated_at: row.7,
                deleted_at: row.8,
            })
        }
        SyncEntityType::Connection
        | SyncEntityType::ApiCollection
        | SyncEntityType::ApiFolder
        | SyncEntityType::ApiRequest
        | SyncEntityType::SshTask
        | SyncEntityType::SshTaskStep => {
            unreachable!("Core domain intents are snapshot-materialized")
        }
    }
    .map_err(|_| SyncError::InvalidData)?;
    Ok(CanonicalIntent {
        entity_type,
        parent_entity_id: protocol_parent(connection, mutation).await?,
        operation,
        payload_json: Some(serde_json::to_string(&payload).map_err(|_| SyncError::InvalidData)?),
        deleted_at: None,
    })
}
