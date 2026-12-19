use super::*;
use std::future::poll_fn;
use unfour_core::models::{ApiHistoryCursor, ApiHistoryPage, ApiHistoryPageQuery};

fn matches_search(item: &ApiHistoryItem, search: &str) -> bool {
    search.is_empty()
        || item.method.to_lowercase().contains(search)
        || item
            .status
            .is_some_and(|status| status.to_string().contains(search))
        || item
            .name
            .as_ref()
            .is_some_and(|name| name.to_lowercase().contains(search))
        || item.url.to_lowercase().contains(search)
}

impl ApiClientService {
    pub async fn list_history(
        &self,
        workspace_id: String,
        limit: Option<i64>,
    ) -> AppResult<Vec<ApiHistoryItem>> {
        let query = ApiHistoryPageQuery {
            limit,
            ..Default::default()
        };
        Ok(self.list_history_page(workspace_id, query).await?.items)
    }

    pub async fn list_history_page(
        &self,
        workspace_id: String,
        query: ApiHistoryPageQuery,
    ) -> AppResult<ApiHistoryPage> {
        validate_workspace_id(&workspace_id)?;
        let limit = query.limit.unwrap_or(50).clamp(1, 200);
        let search = query
            .search
            .as_deref()
            .unwrap_or_default()
            .trim()
            .to_lowercase();
        // Keep the cursor predicate indexable on (workspace_id, created_at).
        // A nullable OR would scan the newer rows again on every page.
        let after = if query.cursor.is_some() {
            "AND (created_at, id) < (?4, ?5)"
        } else {
            ""
        };

        // Stream one SQLite snapshot. Legacy rows need request credentials for
        // redaction, so a search must count matches only after projection.
        let sql = format!(
            r#"
            SELECT id, workspace_id, name, method, url, status, duration_ms, created_at, updated_at,
              CASE WHEN redaction_version = ?3 THEN '[]' ELSE request_headers_json END AS request_headers_json,
              CASE WHEN redaction_version = ?3 THEN '[]' ELSE request_query_json END AS request_query_json,
              CASE WHEN redaction_version = ?3 THEN NULL ELSE request_body END AS request_body,
              CASE WHEN redaction_version = ?3 THEN 'none' ELSE request_body_kind END AS request_body_kind,
              '[]' AS response_headers_json, NULL AS response_body_preview
            FROM api_history
            WHERE workspace_id = ?1 {after}
            ORDER BY created_at DESC, id DESC
            LIMIT ?2
            "#,
        );
        let mut statement = sqlx::query_as::<_, ApiHistoryDetail>(&sql)
            .bind(workspace_id)
            .bind(if search.is_empty() { limit + 1 } else { -1 })
            .bind(super::history_redaction::SUMMARY_VERSION);
        if let Some(cursor) = query.cursor {
            statement = statement.bind(cursor.created_at).bind(cursor.id);
        }
        let mut rows = statement.fetch(self.db.pool());

        let mut items = Vec::with_capacity(limit as usize);
        let mut next_cursor = None;
        while let Some(row) = poll_fn(|cx| rows.as_mut().poll_next(cx)).await {
            let item = super::history_redaction::sanitize_summary(row?)?;
            if !matches_search(&item, &search) {
                continue;
            }
            if items.len() == limit as usize {
                next_cursor = items.last().map(|last: &ApiHistoryItem| ApiHistoryCursor {
                    created_at: last.created_at.clone(),
                    id: last.id.clone(),
                });
                break;
            }
            items.push(item);
        }
        Ok(ApiHistoryPage { items, next_cursor })
    }

    pub async fn history_detail(
        &self,
        workspace_id: String,
        history_id: String,
    ) -> AppResult<ApiHistoryDetail> {
        validate_workspace_id(&workspace_id)?;
        if history_id.trim().is_empty() {
            return Err(AppError::Validation(
                "history id cannot be empty".to_string(),
            ));
        }

        let item = sqlx::query_as::<_, ApiHistoryDetail>(
            r#"
            SELECT
              id, workspace_id, name, method, url, request_headers_json, request_query_json,
              request_body, request_body_kind, status, duration_ms, response_headers_json, response_body_preview,
              created_at, updated_at
            FROM api_history
            WHERE workspace_id = ?1 AND id = ?2
            "#,
        )
        .bind(workspace_id)
        .bind(history_id)
        .fetch_optional(self.db.pool())
        .await?;

        let mut item = item.ok_or_else(|| AppError::NotFound("api history".to_string()))?;
        super::history_redaction::sanitize_detail(&mut item)?;
        Ok(item)
    }
}
