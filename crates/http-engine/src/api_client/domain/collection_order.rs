use chrono::Utc;
use sqlx::SqliteConnection;
use unfour_core::domain::{
    CommandContext, DomainCommandResult, DomainEntityType, DomainMutation,
    ExternalApiCollectionUpsert, MutationOperation,
};
use unfour_core::models::ApiCollection;
use unfour_core::AppResult;

use super::{
    collections::validate_reorder_ids, list_collections_on, mutation, validate_workspace_on,
    ApiClientService,
};

pub(super) async fn last_collection_position(
    connection: &mut SqliteConnection,
    workspace_id: &str,
) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(MAX(sort_order), -1) FROM api_collections WHERE workspace_id = ? AND deleted_at IS NULL",
    )
    .bind(workspace_id)
    .fetch_one(connection)
    .await?)
}

pub(in crate::api_client) async fn append_collection_on(
    connection: &mut SqliteConnection,
    context: &CommandContext,
    workspace_id: &str,
    collection_id: &str,
    name: &str,
    description: Option<&str>,
    now: &str,
) -> AppResult<DomainCommandResult<ApiCollection>> {
    let last = last_collection_position(connection, workspace_id).await?;
    let mut mutations = Vec::new();
    let position = if last >= ExternalApiCollectionUpsert::MAX_POSITION {
        let ids: Vec<_> = list_collections_on(connection, workspace_id)
            .await?
            .into_iter()
            .map(|row| row.id)
            .collect();
        mutations = write_collection_order(connection, context, workspace_id, &ids, now).await?;
        ids.len() as i64
    } else {
        last + 1
    };
    let value = sqlx::query_as(
        r#"
        INSERT INTO api_collections (
          id, workspace_id, name, description, sort_order, created_at, updated_at, revision, sync_status
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, 1, 'local')
        RETURNING id, workspace_id, name, description, sort_order, created_at, updated_at
        "#,
    )
    .bind(collection_id)
    .bind(workspace_id)
    .bind(name)
    .bind(description)
    .bind(position)
    .bind(now)
    .fetch_one(connection)
    .await?;
    mutations.push(mutation(
        context,
        DomainEntityType::ApiCollection,
        MutationOperation::Upsert,
        workspace_id,
        collection_id,
        None,
        1,
    ));
    Ok(DomainCommandResult::new(value, mutations))
}

impl ApiClientService {
    pub async fn reorder_collections_on(
        &self,
        connection: &mut SqliteConnection,
        context: &CommandContext,
        workspace_id: String,
        collection_ids: Vec<String>,
    ) -> AppResult<DomainCommandResult<Vec<ApiCollection>>> {
        validate_workspace_on(connection, &workspace_id).await?;
        let current = list_collections_on(connection, &workspace_id).await?;
        let current_ids = current.iter().map(|item| item.id.as_str());
        if current_ids
            .clone()
            .eq(collection_ids.iter().map(String::as_str))
        {
            return Ok(DomainCommandResult::unchanged(current));
        }
        validate_reorder_ids(&collection_ids, current_ids, "collection")?;

        let mutations = write_collection_order(
            connection,
            context,
            &workspace_id,
            &collection_ids,
            &Utc::now().to_rfc3339(),
        )
        .await?;
        Ok(DomainCommandResult::new(
            list_collections_on(connection, &workspace_id).await?,
            mutations,
        ))
    }
}

async fn write_collection_order(
    connection: &mut SqliteConnection,
    context: &CommandContext,
    workspace_id: &str,
    collection_ids: &[String],
    now: &str,
) -> AppResult<Vec<DomainMutation>> {
    // Publish legacy positions too, so peers can order stationary siblings.
    let mut mutations = Vec::new();
    for (index, id) in collection_ids.iter().enumerate() {
        let revision: Option<i64> = sqlx::query_scalar(
            r#"
                UPDATE api_collections
                SET sort_order = ?1, sort_order_needs_sync = 0,
                    updated_at = ?2, revision = revision + 1, sync_status = 'pending'
                WHERE workspace_id = ?3 AND id = ?4 AND deleted_at IS NULL
                  AND (sort_order <> ?1 OR sort_order_needs_sync = 1)
                RETURNING revision
                "#,
        )
        .bind(index as i64)
        .bind(now)
        .bind(workspace_id)
        .bind(id)
        .fetch_optional(&mut *connection)
        .await?;
        if let Some(revision) = revision {
            mutations.push(mutation(
                context,
                DomainEntityType::ApiCollection,
                MutationOperation::Upsert,
                workspace_id,
                id,
                None,
                revision,
            ));
        }
    }
    Ok(mutations)
}
