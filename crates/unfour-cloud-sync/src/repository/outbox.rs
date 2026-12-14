//! Durable local intent: capture/coalesce, materialize and select eligible heads.
//! Network attempt state lives in `attempts`; selection retains dependency ordering.

use chrono::{DateTime, Utc};
use sqlx::SqliteConnection;
use std::collections::HashMap;

use super::SyncRepository;
use crate::canonical::{canonical_intent_on, canonical_snapshot_intent, CanonicalIntent};
use crate::conflict_scope::DeleteSet;
use crate::{Clock, IdGenerator, OutboxEntry, PushRequest, SyncEntityType, SyncError};
use unfour_core::domain::{DomainMutation, DomainSnapshot};

const NORMAL_BATCH: i64 = 50;
// Protocol 5 permits up to 200 operations in one atomic Push.
const MAX_DELETE_BATCH: usize = 200;

// Map each root operation id to all member operation ids and wire depths.
type DeleteGroups = HashMap<String, Vec<(String, usize)>>;

impl SyncRepository {
    pub async fn enqueue_mutations_on(
        connection: &mut SqliteConnection,
        mutations: &[DomainMutation],
        ids: &dyn IdGenerator,
        clock: &dyn Clock,
    ) -> Result<Vec<String>, SyncError> {
        let now = clock.now();
        let mut workspaces = Vec::new();
        for mutation in mutations {
            // Only registered sync entities can capture intent or wake a worker.
            if crate::SyncEntityType::try_from(mutation.entity.entity_type).is_err() {
                continue;
            }
            let Some(owner) =
                Self::resolve_cloud_sync_owner_on(connection, &mutation.entity.workspace_id)
                    .await?
            else {
                continue;
            };
            let network_enabled: bool = sqlx::query_scalar(
                r#"SELECT EXISTS (
                     SELECT 1
                     FROM cloud_sync_workspace_bindings AS binding
                     LEFT JOIN cloud_sync_account_settings AS settings
                       ON settings.account_id = binding.account_id
                     WHERE binding.account_id = ?1
                       AND binding.local_workspace_id = ?2
                       AND binding.cloud_workspace_id = ?3
                       AND binding.sync_enabled = 1
                       AND binding.state <> 'paused'
                       AND COALESCE(settings.sync_enabled, 0) = 1
                       AND EXISTS (
                         SELECT 1 FROM cloud_sync_runtime_context AS runtime
                         WHERE runtime.singleton = 1
                           AND runtime.active_account_id = binding.account_id
                       )
                   )"#,
            )
            .bind(&owner.account_id)
            .bind(&mutation.entity.workspace_id)
            .bind(&owner.cloud_workspace_id)
            .fetch_one(&mut *connection)
            .await?;
            Self::enqueue_on(
                connection,
                &owner.account_id,
                &mutation.entity.workspace_id,
                &owner.cloud_workspace_id,
                mutation,
                ids.next_id(),
                now,
            )
            .await?;
            if network_enabled && !workspaces.contains(&mutation.entity.workspace_id) {
                workspaces.push(mutation.entity.workspace_id.clone());
            }
        }
        Ok(workspaces)
    }

    pub(super) async fn enqueue_on(
        connection: &mut SqliteConnection,
        account_id: &str,
        workspace_id: &str,
        cloud_workspace_id: &str,
        mutation: &DomainMutation,
        operation_id: String,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let intent = canonical_intent_on(connection, mutation).await?;
        Self::enqueue_intent_on(
            connection,
            account_id,
            workspace_id,
            cloud_workspace_id,
            &mutation.entity.entity_id,
            mutation.revision,
            intent,
            operation_id,
            now,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) async fn enqueue_intent_on(
        connection: &mut SqliteConnection,
        account_id: &str,
        workspace_id: &str,
        cloud_workspace_id: &str,
        entity_id: &str,
        content_revision: i64,
        mut intent: CanonicalIntent,
        operation_id: String,
        now: DateTime<Utc>,
    ) -> Result<(), SyncError> {
        let base_version = sqlx::query_scalar::<_, i64>(
            r#"SELECT server_version FROM cloud_sync_entity_state
               WHERE account_id = ?1 AND cloud_workspace_id = ?2 AND entity_type = ?3 AND entity_id = ?4"#,
        ).bind(account_id).bind(cloud_workspace_id).bind(intent.entity_type.as_str())
         .bind(entity_id).fetch_optional(&mut *connection).await?.unwrap_or(0);
        // A queued API move can be coalesced into a delete before it ever
        // reaches the server. Delete validates the stored parent, so use
        // only a remote envelope matching the exact version being deleted.
        if intent.operation == crate::SyncOperation::Delete
            && matches!(
                intent.entity_type,
                SyncEntityType::ApiFolder | SyncEntityType::ApiRequest
            )
        {
            if let Some(parent) = sqlx::query_scalar::<_, String>(
                "SELECT parent_entity_id FROM cloud_sync_remote_entity
                 WHERE account_id = ? AND cloud_workspace_id = ? AND entity_type = ?
                   AND entity_id = ? AND server_version = ? AND parent_entity_id IS NOT NULL",
            )
            .bind(account_id)
            .bind(cloud_workspace_id)
            .bind(intent.entity_type.as_str())
            .bind(entity_id)
            .bind(base_version)
            .fetch_optional(&mut *connection)
            .await?
            {
                intent.parent_entity_id = Some(parent);
            }
        }
        let payload_schema_version = intent.entity_type.payload_schema_version();
        let now = now.to_rfc3339();
        sqlx::query(
            r#"INSERT INTO cloud_sync_outbox (
                 account_id, local_workspace_id, cloud_workspace_id, entity_type, entity_id,
                 operation_id, parent_entity_id, operation, base_version,
                 payload_schema_version, canonical_payload_json, deleted_at, content_revision,
                 status, created_at, updated_at
               ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'pending', ?14, ?14)
               ON CONFLICT(account_id, cloud_workspace_id, entity_type, entity_id) DO UPDATE SET
                 operation_id = excluded.operation_id,
                 parent_entity_id = excluded.parent_entity_id,
                 operation = excluded.operation,
                 base_version = MAX(cloud_sync_outbox.base_version, excluded.base_version),
                 payload_schema_version = excluded.payload_schema_version,
                 canonical_payload_json = excluded.canonical_payload_json,
                 deleted_at = excluded.deleted_at,
                 content_revision = excluded.content_revision,
                 status = 'pending', attempt_count = 0, next_attempt_at = NULL,
                 lease_owner = NULL, lease_started_at = NULL, lease_expires_at = NULL,
                 last_error = NULL, updated_at = excluded.updated_at
               WHERE excluded.content_revision >= cloud_sync_outbox.content_revision"#,
        )
        .bind(account_id).bind(workspace_id).bind(cloud_workspace_id).bind(intent.entity_type.as_str())
        .bind(entity_id).bind(operation_id).bind(intent.parent_entity_id)
        .bind(intent.operation.as_str()).bind(base_version).bind(payload_schema_version)
        .bind(intent.payload_json).bind(intent.deleted_at).bind(content_revision).bind(now)
        .execute(&mut *connection).await?;
        Ok(())
    }

    /// Fills a deferred Core-domain outbox row from a canonical snapshot before
    /// its first network attempt. Once materialized, uncertain retries reuse
    /// the immutable payload already stored under the same operation id.
    pub async fn materialize_outbox_entry(
        &self,
        entry: &OutboxEntry,
        snapshot: DomainSnapshot,
        now: DateTime<Utc>,
    ) -> Result<Option<OutboxEntry>, SyncError> {
        let mut snapshot = canonical_snapshot_intent(snapshot)?;
        if snapshot.entity.workspace_id != entry.local_workspace_id
            || snapshot.entity.entity_id != entry.entity_id
            || snapshot.intent.entity_type.as_str() != entry.entity_type
            || snapshot.intent.operation.as_str() != entry.operation
            || snapshot.revision != entry.content_revision
        {
            return Ok(None);
        }
        if entry.operation == "delete" {
            snapshot
                .intent
                .parent_entity_id
                .clone_from(&entry.parent_entity_id);
        }
        let payload_schema_version = snapshot.intent.entity_type.payload_schema_version();
        let changed = sqlx::query(
            r#"UPDATE cloud_sync_outbox SET parent_entity_id = ?1,
                 payload_schema_version = ?2, canonical_payload_json = ?3,
                 deleted_at = ?4, updated_at = ?5
               WHERE account_id = ?6 AND local_workspace_id = ?7
                 AND operation_id = ?8 AND content_revision = ?9
                 AND status IN ('pending', 'uncertain')"#,
        )
        .bind(&snapshot.intent.parent_entity_id)
        .bind(payload_schema_version)
        .bind(&snapshot.intent.payload_json)
        .bind(&snapshot.intent.deleted_at)
        .bind(now.to_rfc3339())
        .bind(&entry.account_id)
        .bind(&entry.local_workspace_id)
        .bind(&entry.operation_id)
        .bind(entry.content_revision)
        .execute(&self.pool)
        .await?
        .rows_affected();
        if changed != 1 {
            return Ok(None);
        }
        let mut materialized = entry.clone();
        materialized.parent_entity_id = snapshot.intent.parent_entity_id;
        materialized.payload_schema_version = payload_schema_version;
        materialized.canonical_payload_json = snapshot.intent.payload_json;
        materialized.deleted_at = snapshot.intent.deleted_at;
        Ok(Some(materialized))
    }

    pub(crate) async fn due_push_batch(
        &self,
        account_id: &str,
        cloud_workspace_id: &str,
        now: DateTime<Utc>,
    ) -> Result<Vec<OutboxEntry>, SyncError> {
        let (entries, oversized) = self
            .select_batch(
                account_id,
                cloud_workspace_id,
                now,
                NORMAL_BATCH,
                MAX_DELETE_BATCH,
            )
            .await?;
        // Drain independent work before surfacing the recoverable limit.
        if entries.is_empty() && oversized {
            return Err(SyncError::DeleteGroupTooLarge);
        }
        Ok(entries)
    }

    pub async fn due_outbox(
        &self,
        account_id: &str,
        cloud_workspace_id: &str,
        now: DateTime<Utc>,
        limit: i64,
    ) -> Result<Vec<OutboxEntry>, SyncError> {
        self.select_batch(
            account_id,
            cloud_workspace_id,
            now,
            limit,
            (limit.max(0) as usize).min(MAX_DELETE_BATCH),
        )
        .await
        .map(|(entries, _)| entries)
    }

    async fn select_batch(
        &self,
        account_id: &str,
        cloud_workspace_id: &str,
        now: DateTime<Utc>,
        limit: i64,
        delete_limit: usize,
    ) -> Result<(Vec<OutboxEntry>, bool), SyncError> {
        let mut tx = self.pool.begin().await?;
        let mut oversized = false;
        // Preserve ordinary mixed batches (including standalone step
        // deletions). Only aggregate tombstones require an indivisible batch.
        let mut entries =
            Self::eligible_on(&mut tx, account_id, cloud_workspace_id, now, None, limit).await?;
        if entries.iter().any(|row| row.operation == "delete") {
            let groups = Self::delete_groups_on(&mut tx, account_id, cloud_workspace_id).await?;
            entries.retain(|row| {
                row.operation != "delete"
                    || groups
                        .get(&row.operation_id)
                        .is_some_and(|members| members.len() == 1)
            });
            if entries.iter().all(|entry| entry.operation == "delete") {
                // A set of independent tombstones may also exceed the byte
                // budget. Pack whole groups before entering the atomic path.
                let due = Self::eligible_on(
                    &mut tx,
                    account_id,
                    cloud_workspace_id,
                    now,
                    Some("delete"),
                    -1,
                )
                .await?;
                (entries, oversized) = select_deletes(due, groups, limit as usize, delete_limit)?;
                // Deferred members of one tree must not starve independent
                // upserts ordered beyond the first normal batch.
                if entries.is_empty() {
                    entries = Self::eligible_on(
                        &mut tx,
                        account_id,
                        cloud_workspace_id,
                        now,
                        Some("upsert"),
                        limit,
                    )
                    .await?;
                }
            }
        }
        tx.commit().await?;
        Ok((entries, oversized))
    }

    async fn eligible_on(
        connection: &mut SqliteConnection,
        account_id: &str,
        cloud_workspace_id: &str,
        now: DateTime<Utc>,
        operation: Option<&str>,
        limit: i64,
    ) -> Result<Vec<OutboxEntry>, SyncError> {
        sqlx::query_as::<_, OutboxEntry>(
            r#"WITH RECURSIVE folder_depth(id, depth) AS (
                 SELECT id, 0 FROM api_collection_folders WHERE parent_folder_id IS NULL
                 UNION
                 SELECT folders.id, depth.depth + 1
                 FROM api_collection_folders AS folders
                 JOIN folder_depth AS depth ON folders.parent_folder_id = depth.id
               )
               , blocked_parents(entity_type, entity_id, local_workspace_id) AS (
                 SELECT entity_type, entity_id, local_workspace_id
                 FROM cloud_sync_outbox AS head
                 WHERE account_id = ?1 AND cloud_workspace_id = ?2
                   AND (status = 'dead' OR (
                     operation = 'upsert'
                     AND (status = 'in_flight' OR next_attempt_at > ?3)
                     -- Keep Local restores a deleted parent at its tombstone
                     -- version. Children must wait just as for a new parent.
                     AND (base_version = 0 OR EXISTS (
                       SELECT 1 FROM cloud_sync_remote_entity AS remote
                       WHERE remote.account_id = head.account_id
                         AND remote.cloud_workspace_id = head.cloud_workspace_id
                         AND remote.entity_type = head.entity_type AND remote.entity_id = head.entity_id
                         AND remote.server_version = head.base_version AND remote.operation = 'delete'
                     ))
                   ))
                 -- A new object reusing a live unique key must wait until
                 -- its predecessor's deletion (possibly a tree) is confirmed.
                 UNION ALL
                 SELECT d.entity_type, live.id, d.local_workspace_id
                 FROM cloud_sync_outbox d
                 JOIN workspace_variables old ON old.id = d.entity_id AND old.workspace_id = d.local_workspace_id
                 JOIN workspace_variables live ON live.workspace_id = old.workspace_id
                   AND live.key = old.key AND live.deleted_at IS NULL AND live.id <> old.id
                 WHERE d.account_id = ?1 AND d.cloud_workspace_id = ?2
                   AND d.operation = 'delete' AND d.entity_type = 'workspaceVariable'
                 UNION ALL
                 SELECT d.entity_type, live.id, d.local_workspace_id
                 FROM cloud_sync_outbox d
                 JOIN workspace_environments old ON old.id = d.entity_id AND old.workspace_id = d.local_workspace_id
                 JOIN workspace_environments live ON live.workspace_id = old.workspace_id
                   AND live.name = old.name COLLATE NOCASE AND live.deleted_at IS NULL AND live.id <> old.id
                 WHERE d.account_id = ?1 AND d.cloud_workspace_id = ?2
                   AND d.operation = 'delete' AND d.entity_type = 'workspaceEnvironment'
                 UNION ALL
                 SELECT d.entity_type, live.id, d.local_workspace_id
                 FROM cloud_sync_outbox d
                 JOIN workspace_environment_variables old ON old.id = d.entity_id AND old.workspace_id = d.local_workspace_id
                 JOIN workspace_environment_variables live ON live.environment_id = old.environment_id
                   AND live.key = old.key AND live.deleted_at IS NULL AND live.id <> old.id
                 WHERE d.account_id = ?1 AND d.cloud_workspace_id = ?2
                   AND d.operation = 'delete' AND d.entity_type = 'workspaceEnvironmentVariable'
                 -- The server still sees a moved child in its former parent
                 -- until the move is acknowledged. Deleting that parent first
                 -- would cascade through the child we intend to keep.
                 UNION ALL
                 SELECT d.entity_type, d.entity_id, d.local_workspace_id
                 FROM cloud_sync_outbox moved
                 JOIN cloud_sync_remote_entity remote
                   ON remote.account_id = moved.account_id AND remote.cloud_workspace_id = moved.cloud_workspace_id
                  AND remote.entity_type = moved.entity_type AND remote.entity_id = moved.entity_id
                  AND remote.server_version = moved.base_version AND remote.operation = 'upsert'
                 JOIN cloud_sync_outbox d
                   ON d.account_id = moved.account_id AND d.cloud_workspace_id = moved.cloud_workspace_id
                  AND d.entity_id = remote.parent_entity_id AND d.entity_type IN ('apiCollection', 'apiFolder')
                  AND d.operation = 'delete'
                 WHERE moved.account_id = ?1 AND moved.cloud_workspace_id = ?2
                   AND moved.entity_type IN ('apiFolder', 'apiRequest') AND moved.operation = 'upsert'
                   AND moved.parent_entity_id <> remote.parent_entity_id
               )
               , blocked_folder_tree(blocked_id, local_workspace_id, descendant_id) AS (
                 SELECT entity_id, local_workspace_id, entity_id
                 FROM blocked_parents
                 WHERE entity_type = 'apiFolder'
                 UNION
                 SELECT tree.blocked_id, tree.local_workspace_id, folders.id
                 FROM blocked_folder_tree AS tree
                 JOIN api_collection_folders AS folders
                   ON folders.workspace_id = tree.local_workspace_id
                  AND folders.parent_folder_id = tree.descendant_id
               )
               SELECT outbox.account_id, outbox.operation_id, outbox.local_workspace_id,
                      outbox.cloud_workspace_id, outbox.entity_type, outbox.entity_id,
                      outbox.parent_entity_id, outbox.operation, outbox.base_version,
                      outbox.payload_schema_version, outbox.canonical_payload_json,
                      outbox.deleted_at, outbox.content_revision, outbox.status,
                      outbox.attempt_count, outbox.last_error
               FROM cloud_sync_outbox AS outbox
               LEFT JOIN folder_depth ON folder_depth.id = outbox.entity_id
               WHERE outbox.account_id = ?1 AND outbox.cloud_workspace_id = ?2
                 AND (?5 IS NULL OR outbox.operation = ?5)
                 AND outbox.status IN ('pending', 'uncertain')
                 AND (outbox.next_attempt_at IS NULL OR outbox.next_attempt_at <= ?3)
                 AND EXISTS (
                   SELECT 1 FROM cloud_sync_workspace_ownership AS owner
                   WHERE owner.local_workspace_id = outbox.local_workspace_id
                     AND owner.account_id = outbox.account_id
                     AND owner.cloud_workspace_id = outbox.cloud_workspace_id
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM cloud_sync_entity_state AS state
                   WHERE state.account_id = outbox.account_id
                     AND state.cloud_workspace_id = outbox.cloud_workspace_id
                     AND state.sync_status = 'conflict'
                     AND (
                       (state.entity_type = outbox.entity_type AND state.entity_id = outbox.entity_id)
                       OR (
                         state.conflict_remote_operation = 'delete'
                         AND outbox.entity_type IN ('apiFolder', 'apiRequest', 'sshTaskStep')
                         AND (
                           (
                             state.entity_type = 'apiCollection'
                             AND (
                               EXISTS (
                                 SELECT 1 FROM api_collection_folders AS folders
                                 WHERE folders.id = outbox.entity_id
                                   AND folders.collection_id = state.entity_id
                                   AND folders.workspace_id = outbox.local_workspace_id
                               )
                               OR EXISTS (
                                 SELECT 1 FROM api_requests AS requests
                                 WHERE requests.id = outbox.entity_id
                                   AND requests.collection_id = state.entity_id
                                   AND requests.workspace_id = outbox.local_workspace_id
                               )
                             )
                           )
                           OR (
                             state.entity_type = 'apiFolder'
                             AND EXISTS (
                               WITH RECURSIVE folder_tree(id) AS (
                                 SELECT id FROM api_collection_folders
                                 WHERE id = state.entity_id
                                   AND workspace_id = outbox.local_workspace_id
                                 UNION
                                 SELECT folders.id FROM api_collection_folders AS folders
                                 JOIN folder_tree AS tree ON folders.parent_folder_id = tree.id
                                 WHERE folders.workspace_id = outbox.local_workspace_id
                               )
                               SELECT 1 FROM folder_tree
                               WHERE folder_tree.id = outbox.entity_id
                               UNION ALL
                               SELECT 1 FROM api_requests AS requests
                               WHERE requests.id = outbox.entity_id
                                 AND requests.parent_folder_id IN (SELECT id FROM folder_tree)
                             )
                           )
                           OR (
                             state.entity_type = 'sshTask'
                             AND outbox.entity_type = 'sshTaskStep'
                             AND outbox.parent_entity_id = state.entity_id
                           )
                         )
                       )
                     )
                 )
                 AND NOT EXISTS (
                   SELECT 1 FROM blocked_parents AS blocked
                   WHERE (
                     blocked.entity_type = outbox.entity_type AND blocked.entity_id = outbox.entity_id
                   )
                   OR (
                     blocked.entity_type = 'workspace'
                     AND outbox.entity_type <> 'workspace'
                   )
                   OR (
                     blocked.entity_type = 'workspaceEnvironment'
                     AND outbox.entity_type = 'workspaceEnvironmentVariable'
                     AND outbox.parent_entity_id = blocked.entity_id
                   )
                   OR (
                     blocked.entity_type = 'apiCollection'
                     AND outbox.entity_type IN ('apiFolder', 'apiRequest')
                     AND (
                       outbox.parent_entity_id = blocked.entity_id
                       OR (
                         outbox.entity_type = 'apiFolder'
                         AND EXISTS (
                           SELECT 1 FROM api_collection_folders AS folders
                           WHERE folders.workspace_id = outbox.local_workspace_id
                             AND folders.id = outbox.entity_id
                             AND folders.collection_id = blocked.entity_id
                         )
                       )
                       OR (
                         outbox.entity_type = 'apiRequest'
                         AND EXISTS (
                           SELECT 1 FROM api_requests AS requests
                           WHERE requests.workspace_id = outbox.local_workspace_id
                             AND requests.id = outbox.entity_id
                             AND requests.collection_id = blocked.entity_id
                         )
                       )
                     )
                   )
                   OR (
                     blocked.entity_type = 'apiFolder'
                     AND outbox.entity_type IN ('apiFolder', 'apiRequest')
                     AND (
                       outbox.parent_entity_id = blocked.entity_id
                       OR (
                         outbox.entity_type = 'apiFolder'
                         AND EXISTS (
                           SELECT 1 FROM blocked_folder_tree AS tree
                           WHERE tree.blocked_id = blocked.entity_id
                             AND tree.local_workspace_id = outbox.local_workspace_id
                             AND tree.descendant_id = outbox.entity_id
                         )
                       )
                       OR (
                         outbox.entity_type = 'apiRequest'
                         AND EXISTS (
                           SELECT 1 FROM blocked_folder_tree AS tree
                           WHERE tree.blocked_id = blocked.entity_id
                             AND tree.local_workspace_id = outbox.local_workspace_id
                             AND tree.descendant_id = outbox.parent_entity_id
                         )
                       )
                     )
                   )
                   OR (
                     blocked.entity_type = 'sshTask'
                     AND outbox.entity_type = 'sshTaskStep'
                     AND outbox.parent_entity_id = blocked.entity_id
                   )
                 )
               ORDER BY CASE WHEN outbox.operation = 'delete' THEN 3 - CASE outbox.entity_type
                                WHEN 'workspace' THEN 0
                                WHEN 'workspaceEnvironmentVariable' THEN 2
                                WHEN 'apiFolder' THEN 2
                                WHEN 'apiRequest' THEN 3
                                WHEN 'sshTaskStep' THEN 2
                                ELSE 1 END
                             ELSE CASE outbox.entity_type
                                WHEN 'workspace' THEN 0
                                WHEN 'workspaceEnvironmentVariable' THEN 2
                                WHEN 'apiFolder' THEN 2
                                WHEN 'apiRequest' THEN 3
                                WHEN 'sshTaskStep' THEN 2
                                ELSE 1 END END,
                        CASE
                          WHEN outbox.entity_type = 'apiFolder' AND outbox.operation = 'upsert'
                            THEN COALESCE(folder_depth.depth, 0)
                          WHEN outbox.entity_type = 'apiFolder' AND outbox.operation = 'delete'
                            THEN -COALESCE(folder_depth.depth, 0)
                          ELSE 0
                        END,
                        outbox.created_at, outbox.entity_id LIMIT ?4"#,
        ).bind(account_id).bind(cloud_workspace_id).bind(now.to_rfc3339()).bind(limit).bind(operation)
         .fetch_all(connection).await.map_err(Into::into)
    }

    /// Include deferred and leased heads. Looking at due rows alone could
    /// expose half a deletion while another member is waiting for a retry.
    pub(super) async fn delete_groups_on(
        connection: &mut SqliteConnection,
        account: &str,
        cloud: &str,
    ) -> Result<DeleteGroups, SyncError> {
        let heads: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
            "SELECT entity_type, entity_id, parent_entity_id, operation_id
             FROM cloud_sync_outbox WHERE account_id = ? AND cloud_workspace_id = ?
               AND operation = 'delete'",
        )
        .bind(account)
        .bind(cloud)
        .fetch_all(connection)
        .await?;
        let mut deletes = DeleteSet::default();
        let mut ids = HashMap::new();
        for (kind, id, parent, op) in &heads {
            let kind = SyncEntityType::parse(kind)?;
            deletes.insert(kind, id, parent.as_deref());
            ids.insert((kind, id.as_str()), op);
        }
        let mut groups = DeleteGroups::new();
        for (&entity, op) in &ids {
            let (root, depth) = deletes.root_and_depth(entity)?;
            groups
                .entry(ids[&root].clone())
                .or_default()
                .push(((*op).clone(), depth));
        }
        Ok(groups)
    }
}

/// Preserve the existing children-first order inside the selected batch.
/// A larger complete tree gets a dedicated request. Never omit a child
/// to fit a root; each explicit tombstone carries its own base version.
fn select_deletes(
    due: Vec<OutboxEntry>,
    mut groups: DeleteGroups,
    limit: usize,
    delete_limit: usize,
) -> Result<(Vec<OutboxEntry>, bool), SyncError> {
    let available = due
        .iter()
        .map(|entry| (&entry.operation_id, entry))
        .collect::<HashMap<_, _>>();
    let mut oversized = groups.values().any(|group| group.len() > MAX_DELETE_BATCH);
    let mut bytes = 0;
    let mut selected = HashMap::new();
    'groups: for entry in &due {
        let Some(group) = groups.remove(&entry.operation_id) else {
            continue;
        };
        if group.len() > delete_limit {
            continue;
        }
        let mut group_bytes = 0;
        for (id, _) in &group {
            let Some(member) = available.get(id) else {
                continue 'groups;
            };
            let size = serde_json::to_vec(&member.wire_operation()?)
                .map_err(|_| SyncError::InvalidData)?
                .len();
            group_bytes += size;
            if size > PushRequest::NORMAL_MAX_BYTES || group_bytes > PushRequest::DELETE_MAX_BYTES {
                oversized = true;
                continue 'groups;
            }
        }
        if !selected.is_empty()
            && (selected.len() + group.len() > limit
                || bytes + group_bytes > PushRequest::DELETE_MAX_BYTES)
        {
            break;
        }
        bytes += group_bytes;
        selected.extend(group);
        if selected.len() >= limit {
            break;
        }
    }
    let mut batch: Vec<_> = due
        .into_iter()
        .filter(|entry| selected.contains_key(&entry.operation_id))
        .collect();
    // A pending API move may leave the local folder at a different depth.
    batch.sort_by_key(|entry| std::cmp::Reverse(selected[&entry.operation_id]));
    Ok((batch, oversized))
}
