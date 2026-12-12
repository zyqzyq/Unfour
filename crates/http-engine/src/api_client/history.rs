use super::*;

impl ApiClientService {
    pub async fn list_history(
        &self,
        workspace_id: String,
        limit: Option<i64>,
    ) -> AppResult<Vec<ApiHistoryItem>> {
        validate_workspace_id(&workspace_id)?;
        let limit = limit.unwrap_or(50).clamp(1, 200);

        let items = sqlx::query_as::<_, ApiHistoryDetail>(
            r#"
            SELECT id, workspace_id, name, method, url, status, duration_ms, created_at, updated_at,
              CASE WHEN redaction_version = ?3 THEN '[]' ELSE request_headers_json END AS request_headers_json,
              CASE WHEN redaction_version = ?3 THEN '[]' ELSE request_query_json END AS request_query_json,
              CASE WHEN redaction_version = ?3 THEN NULL ELSE request_body END AS request_body,
              request_body_kind, '[]' AS response_headers_json, NULL AS response_body_preview
            FROM api_history
            WHERE workspace_id = ?1
            ORDER BY created_at DESC
            LIMIT ?2
            "#,
        )
        .bind(workspace_id)
        .bind(limit)
        .bind(super::history_redaction::SUMMARY_VERSION)
        .fetch_all(self.db.pool())
        .await?;

        items
            .into_iter()
            .map(|mut item| {
                super::history_redaction::sanitize_summary(&mut item)?;
                Ok(ApiHistoryItem {
                    id: item.id,
                    workspace_id: item.workspace_id,
                    name: item.name,
                    method: item.method,
                    url: item.url,
                    status: item.status,
                    duration_ms: item.duration_ms,
                    created_at: item.created_at,
                    updated_at: item.updated_at,
                })
            })
            .collect()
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
