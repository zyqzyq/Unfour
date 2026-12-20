use super::helpers::{history_rows, is_sensitive_http_field};
use super::*;
use unfour_core::redaction::{
    has_duplicate_json_members, is_sensitive_key, redact_json_body, redact_sensitive_lines,
    REDACTED_VALUE,
};

// v1 covers both old senders and repaired history. Only v2 writers guarantee
// that the stored summary was scrubbed with the current runtime provenance.
pub(super) const SUMMARY_VERSION: i64 = 2;

pub(super) struct SafeHistory {
    pub name: Option<String>,
    pub method: String,
    pub url: String,
    pub headers: String,
    pub query: String,
    pub body: Option<String>,
    pub response_headers: String,
    pub response_body: String,
}

// When field identity is ambiguous, even a public name or response can
// contain a copy of an unrecoverable credential. Keep only event metadata.
fn ambiguous_history() -> SafeHistory {
    SafeHistory {
        name: None,
        method: REDACTED_VALUE.into(),
        url: REDACTED_VALUE.into(),
        headers: "[]".into(),
        query: "[]".into(),
        body: None,
        response_headers: "[]".into(),
        response_body: REDACTED_VALUE.into(),
    }
}

fn ambiguous_request_body(input: &ApiRequestInput) -> bool {
    input.body.as_deref().is_some_and(|body| {
        has_duplicate_json_members(body)
            // A form can be a JSON row collection or a raw query string.
            // Truncated JSON rows must not fall back to raw pairs. Bracketed
            // form keys like [items]=... are still ordinary query text.
            || (input.body_kind.eq_ignore_ascii_case("form-urlencoded")
                && body.trim_start().starts_with(['[', '{'])
                && history_rows(body).is_none()
                && (body.trim_start().trim_start_matches('[').trim_start()
                    .strip_prefix('{').is_some_and(|rest| rest.trim_start().starts_with('"'))
                    || serde_json::from_str::<serde::de::IgnoredAny>(body).is_ok()))
    })
}

pub(super) fn sanitize(
    input: &ApiRequestInput,
    response_headers: &[KeyValue],
    response_body: &str,
) -> AppResult<SafeHistory> {
    sanitize_with_secrets(input, response_headers, response_body, &[])
}

pub(super) fn sanitize_with_secrets(
    input: &ApiRequestInput,
    response_headers: &[KeyValue],
    response_body: &str,
    variable_secrets: &[String],
) -> AppResult<SafeHistory> {
    if ambiguous_request_body(input) {
        return Ok(ambiguous_history());
    }
    let secrets = scrub_secrets(input, variable_secrets)?;
    let scrub = |value: &str| scrub_values(value, &secrets);
    let (name, url) = safe_summary(input, &scrub);
    Ok(SafeHistory {
        name,
        method: scrub(&input.method),
        url,
        headers: serde_json::to_string(&redacted_rows(
            &input.headers,
            &scrub,
            is_sensitive_http_field,
        ))?,
        query: serde_json::to_string(&redacted_rows(
            &input.query,
            &scrub,
            is_sensitive_http_field,
        ))?,
        body: redact_request_body(input, &scrub),
        response_headers: serde_json::to_string(&redacted_rows(
            response_headers,
            &scrub,
            is_sensitive_response_header,
        ))?,
        // Redact the complete JSON first: truncation can cut a credential or
        // make otherwise valid JSON impossible to sanitize structurally.
        response_body: scrub(&safe_body(response_body))
            .chars()
            .take(20_000)
            .collect(),
    })
}

fn safe_summary(
    input: &ApiRequestInput,
    scrub: &impl Fn(&str) -> String,
) -> (Option<String>, String) {
    let url = scrub(&super::domain::export_url(&scrub(&input.url)));
    // A generated name may still embed a previous URL after editing the request.
    let name = input.name.as_deref().map(|value| {
        let projected = super::domain::portable_name(
            value,
            &input.method,
            &input.url,
            &url,
            input.auth_json.as_deref().unwrap_or(DEFAULT_AUTH_JSON),
        );
        // An explicit title can also be the old URL without a method prefix.
        scrub(&super::domain::export_url(&projected))
    });
    (name, url)
}

fn scrub_secrets(input: &ApiRequestInput, variable_secrets: &[String]) -> AppResult<Vec<String>> {
    let mut secrets = super::domain::history_request_secret_values(input)?;
    secrets.extend(variable_secrets.iter().cloned());
    secrets.retain(|value| !value.is_empty() && value != REDACTED_VALUE);
    Ok(secrets)
}

pub(crate) fn scrub_values(value: &str, secrets: &[String]) -> String {
    unfour_core::redaction::scrub_secret_values(value, secrets)
}

fn is_sensitive_response_header(key: &str) -> bool {
    is_sensitive_key(key) || key.trim().eq_ignore_ascii_case("set-cookie")
}

fn redacted_rows(
    items: &[KeyValue],
    scrub: &impl Fn(&str) -> String,
    sensitive: fn(&str) -> bool,
) -> Vec<KeyValue> {
    items
        .iter()
        .map(|item| KeyValue {
            key: scrub(&item.key),
            enabled: item.enabled,
            value: if sensitive(&item.key) {
                REDACTED_VALUE.into()
            } else {
                scrub(&item.value)
            },
        })
        .collect()
}

pub(super) fn diagnostic_response(
    headers: &[KeyValue],
    body: &str,
    secrets: &[String],
) -> unfour_core::models::ApiResponseDiagnosticProjection {
    let scrub = |value: &str| scrub_values(value, secrets);
    unfour_core::models::ApiResponseDiagnosticProjection {
        headers: redacted_rows(headers, &scrub, is_sensitive_response_header),
        body: scrub(&safe_body(body)),
    }
}

fn redact_request_body(input: &ApiRequestInput, scrub: &impl Fn(&str) -> String) -> Option<String> {
    if input
        .body
        .as_deref()
        .is_some_and(|body| scrub(body) == REDACTED_VALUE)
    {
        return Some(REDACTED_VALUE.into());
    }
    let exported = super::domain::export_body(input.body.as_deref(), &input.body_kind)?;
    let original = input.body.as_deref().unwrap_or("");
    let source = if original == exported || json_values_equal(original, &exported) {
        original
    } else {
        exported.as_str()
    };
    // Form and JSON exports are already structural. Line redaction would erase
    // an entire `password=...&note=keep` body because the line contains "password".
    let structured = input.body_kind.eq_ignore_ascii_case("form-urlencoded")
        || serde_json::from_str::<serde_json::Value>(source).is_ok();
    let safe = if structured || source.is_empty() {
        source.to_owned()
    } else {
        // Includes legacy history: opaque text/XML may carry unnamed secrets.
        REDACTED_VALUE.into()
    };
    Some(scrub(&safe))
}

fn json_values_equal(left: &str, right: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(left)
        .ok()
        .zip(serde_json::from_str::<serde_json::Value>(right).ok())
        .is_some_and(|(before, after)| before == after)
}

fn safe_body(body: &str) -> String {
    let valid = serde_json::from_str::<serde_json::Value>(body).is_ok();
    if body.trim_start().starts_with(['{', '[']) && (!valid || has_duplicate_json_members(body)) {
        // Truncated and shadowed fields can both hide credentials.
        return REDACTED_VALUE.into();
    }
    if valid {
        redact_json_body(body).0
    } else {
        redact_sensitive_lines(body).0
    }
}

impl ApiClientService {
    /// Repair old local history in bounded, atomic batches. Does not change
    /// request definitions or runtime payloads, and never opens the keychain.
    /// A read-only attachment cannot rewrite rows; callers still sanitize on read.
    pub async fn redact_legacy_history(&self) -> AppResult<()> {
        match self.repair_legacy_history().await {
            Err(error) if database_is_readonly(&error) => Ok(()),
            result => result,
        }
    }

    async fn repair_legacy_history(&self) -> AppResult<()> {
        loop {
            let mut tx = self.db.pool().begin_with("BEGIN IMMEDIATE").await?;
            let rows = sqlx::query_as::<_, ApiHistoryDetail>(
                "SELECT * FROM api_history WHERE redaction_version = 0 LIMIT 100",
            )
            .fetch_all(&mut *tx)
            .await?;
            if rows.is_empty() {
                // Transaction::drop queues rollback on SQLx's worker. Await it
                // before startup can seed through another pooled connection.
                tx.rollback().await?;
                return Ok(());
            }
            for row in rows {
                let safe = safe_detail(&row)?;
                sqlx::query(
                    "UPDATE api_history SET name=?, method=?, url=?, request_headers_json=?, request_query_json=?, request_body=?, response_headers_json=?, response_body_preview=?, redaction_version=1 WHERE workspace_id=? AND id=? AND redaction_version=0",
                )
                .bind(safe.name)
                .bind(safe.method)
                .bind(safe.url)
                .bind(safe.headers)
                .bind(safe.query)
                .bind(safe.body)
                .bind(safe.response_headers)
                .bind(safe.response_body)
                .bind(row.workspace_id)
                .bind(row.id)
                .execute(&mut *tx)
                .await?;
            }
            tx.commit().await?;
        }
    }
}

fn database_is_readonly(error: &AppError) -> bool {
    let AppError::Database(sqlx::Error::Database(database_error)) = error else {
        return false;
    };
    let message = database_error.message().to_ascii_lowercase();
    message.contains("readonly") || message.contains("read-only")
}

fn safe_detail(row: &ApiHistoryDetail) -> AppResult<SafeHistory> {
    safe_detail_with_auth(row, None)
}

fn safe_detail_with_auth(
    row: &ApiHistoryDetail,
    auth_json: Option<&str>,
) -> AppResult<SafeHistory> {
    let Some(input) = history_input(row, auth_json) else {
        return Ok(ambiguous_history());
    };
    sanitize(
        &input,
        &history_rows(&row.response_headers_json).unwrap_or_default(),
        row.response_body_preview.as_deref().unwrap_or(""),
    )
}

fn history_input(row: &ApiHistoryDetail, auth_json: Option<&str>) -> Option<ApiRequestInput> {
    Some(ApiRequestInput {
        workspace_id: row.workspace_id.clone(),
        name: row.name.clone(),
        method: row.method.clone(),
        url: row.url.clone(),
        headers: history_rows(&row.request_headers_json)?,
        query: history_rows(&row.request_query_json)?,
        body: row.request_body.clone(),
        body_kind: row.request_body_kind.clone(),
        auth_json: auth_json.map(str::to_owned),
        collection_id: None,
        parent_folder_id: None,
        timeout_ms: None,
        pre_request_script: None,
        post_response_script: None,
        script_schema_version: 1,
        multipart_parts: vec![],
        temporary_variables: vec![],
    })
}

pub(super) fn sanitize_summary(row: ApiHistoryDetail) -> AppResult<ApiHistoryItem> {
    // Older rows still need credential extraction from the request, including
    // secrets repeated in the name or URL. Never render or serialize bodies here.
    let input = history_input(&row, None).filter(|input| !ambiguous_request_body(input));
    let (name, url, method) = if let Some(input) = input {
        let secrets = scrub_secrets(&input, &[])?;
        let scrub = |value: &str| scrub_values(value, &secrets);
        let (name, url) = safe_summary(&input, &scrub);
        (name, url, scrub(&input.method))
    } else {
        (None, REDACTED_VALUE.into(), REDACTED_VALUE.into())
    };
    Ok(ApiHistoryItem {
        id: row.id,
        workspace_id: row.workspace_id,
        name,
        method,
        url,
        status: row.status,
        duration_ms: row.duration_ms,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

pub(super) fn sanitize_detail(row: &mut ApiHistoryDetail) -> AppResult<()> {
    sanitize_detail_with_auth(row, None)
}

pub(super) fn sanitize_detail_with_auth(
    row: &mut ApiHistoryDetail,
    auth_json: Option<&str>,
) -> AppResult<()> {
    let safe = safe_detail_with_auth(row, auth_json)?;
    row.name = safe.name;
    row.method = safe.method;
    row.url = safe.url;
    row.request_headers_json = safe.headers;
    row.request_query_json = safe.query;
    row.request_body = safe.body;
    row.response_headers_json = safe.response_headers;
    row.response_body_preview = row
        .response_body_preview
        .as_ref()
        .map(|_| safe.response_body);
    Ok(())
}

#[cfg(test)]
mod storage_tests;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn short_escaped_and_encoded_secrets_are_scrubbed_without_corrupting_markers() {
        for secret in ["a", "red", "x y", "quote\"slash\\"] {
            let escaped = serde_json::to_string(secret).unwrap();
            let encoded = reqwest::Url::parse_with_params("http://localhost/", &[("v", secret)])
                .unwrap()
                .query()
                .unwrap()
                .trim_start_matches("v=")
                .to_owned();
            let input = format!(
                "{secret}|{}|{encoded}|<redacted>",
                escaped.trim_matches('"')
            );
            let safe = scrub_values(&input, &[secret.into()]);
            assert_eq!(safe, "<redacted>|<redacted>|<redacted>|<redacted>");
        }
    }
}
