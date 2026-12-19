//! Pure helpers for the API client service: HTTP method parsing, URL building,
//! environment template resolution, and validation. Extracted from
//! `api_client.rs` to keep the service module
//! focused on orchestration; visibility is `pub(super)` so only the
//! `api_client` module (and its test submodules) can reach these items.

use reqwest::{Method, Url};
use unfour_core::models::KeyValue;
use unfour_core::{AppError, AppResult};

/// Credential names used in HTTP execution snapshots and local diagnostics.
pub(super) fn is_sensitive_http_field(key: &str) -> bool {
    unfour_core::redaction::is_sensitive_key(key)
        || key.trim().eq_ignore_ascii_case("auth")
        || key.to_ascii_lowercase().contains("signature")
}

/// Keep every readable row for historical redaction. A missing or invalid
/// enabled flag must not activate a value when the request is reopened.
pub(super) fn history_rows(raw: &str) -> Option<Vec<KeyValue>> {
    if let Ok(rows) = serde_json::from_str(raw) {
        return Some(rows);
    }
    // A Value map silently keeps only the last field. Never turn a duplicate
    // key or enabled flag into a usable, potentially unredacted parameter.
    if unfour_core::redaction::has_duplicate_json_members(raw) {
        return None;
    }
    let rows = serde_json::from_str::<Vec<serde_json::Value>>(raw).ok()?;
    Some(
        rows.iter()
            .filter_map(|row| {
                Some(KeyValue {
                    key: row.get("key")?.as_str()?.to_owned(),
                    value: row.get("value")?.as_str()?.to_owned(),
                    enabled: row["enabled"].as_bool().unwrap_or(false),
                })
            })
            .collect(),
    )
}

pub(super) fn parse_method(method: &str) -> AppResult<Method> {
    Method::from_bytes(method.trim().to_uppercase().as_bytes())
        .map_err(|_| AppError::Validation(format!("invalid HTTP method: {}", method)))
}

pub(super) fn normalize_collection_id(value: Option<String>) -> Option<String> {
    normalize_entity_id(value)
}

pub(super) fn normalize_entity_id(value: Option<String>) -> Option<String> {
    value
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub(super) fn normalize_folder_name(value: String) -> AppResult<String> {
    let name = value.trim();
    if name.is_empty() {
        return Err(AppError::Validation(
            "folder name cannot be empty".to_string(),
        ));
    }
    if name.chars().count() > 120 {
        return Err(AppError::Validation(
            "folder name must be 120 characters or fewer".to_string(),
        ));
    }
    if name
        .chars()
        .any(|ch| ch.is_control() || matches!(ch, '<' | '>' | '"' | '|'))
    {
        return Err(AppError::Validation(format!(
            "invalid folder name: {}",
            value
        )));
    }
    Ok(name.to_string())
}

/// Network-path references (//host/path) can carry userinfo too, even
/// though they don't provide an absolute URL suitable for Send.
pub(super) fn authority_start(raw: &str) -> Option<usize> {
    if let Some(rest) = raw.trim_start().strip_prefix("//") {
        return Some(raw.len() - rest.len());
    }
    let end = raw.find("://")?;
    (!raw[..end].contains(['/', '?', '#'])).then_some(end + 3)
}

/// Split the raw target without decoding escapes or rewriting placeholders.
/// Keep userinfo, the query and the fragment out of the path projection.
pub(super) fn split_url_target(raw: &str) -> (Option<&str>, &str) {
    let target = raw.trim().split(['?', '#']).next().unwrap_or_default();
    let end = if let Some(start) = authority_start(target) {
        target[start..]
            .find('/')
            .map_or(target.len(), |i| start + i)
    } else if let Some((_, suffix)) = target
        .strip_prefix("{{")
        .and_then(|rest| rest.split_once("}}"))
        .filter(|(_, suffix)| suffix.is_empty() || suffix.starts_with('/'))
    {
        target.len() - suffix.len()
    } else {
        return (None, target);
    };
    let (server, path) = target.split_at(end);
    (Some(server), if path.is_empty() { "/" } else { path })
}

/// Check the raw authority before URL normalization can promote a path
/// segment to host (https:///orders) or escape braces.
pub(super) fn http_target(raw_url: &str) -> Option<(&str, &str)> {
    let (server, path) = split_url_target(raw_url);
    let (scheme, authority) = server?.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return None;
    }
    if authority.is_empty() || authority.contains('\\') || authority.contains(char::is_control) {
        return None;
    }
    Some((authority, path))
}

/// OpenAPI templates use a single pair of braces. Unfour's {{variables}}
/// resolve separately, and encoded braces are literal URL content. Parameter
/// names can include punctuation such as array subscripts. Ignore quoted
/// JSON objects and braces that span path segments.
pub(super) fn url_parameters(path: &str) -> impl Iterator<Item = &str> {
    path.split_inclusive('}').filter_map(|part| {
        let (prefix, name) = part.strip_suffix('}')?.rsplit_once('{')?;
        (!prefix.ends_with('{')
            && !name.trim().is_empty()
            && !name.trim_start().starts_with('"')
            && !name.contains(['/', '\\'])
            && !name.contains(char::is_control))
        .then_some(name)
    })
}

pub(super) fn build_url(raw_url: &str, query: &[KeyValue]) -> AppResult<Url> {
    let url = normalize_url(raw_url, query)?;
    if !matches!(url.scheme(), "http" | "https") {
        // Each transport reports unsupported schemes using its own error code.
        return Ok(url);
    }
    let (authority, path) =
        http_target(raw_url).ok_or_else(|| AppError::Validation("API_URL_INVALID".into()))?;
    if authority
        .rsplit('@')
        .next()
        .is_some_and(|host| host.contains(['{', '}']))
        || url_parameters(path).next().is_some()
    {
        return Err(AppError::Validation("API_URL_PARAMETER_UNRESOLVED".into()));
    }
    Ok(url)
}

/// Historical execution snapshots may predate today's send validation.
pub(super) fn normalize_url(raw_url: &str, query: &[KeyValue]) -> AppResult<Url> {
    let mut url =
        Url::parse(raw_url.trim()).map_err(|_| AppError::Validation("API_URL_INVALID".into()))?;

    {
        let mut pairs = url.query_pairs_mut();
        for item in query
            .iter()
            .filter(|item| item.enabled && !item.key.is_empty())
        {
            pairs.append_pair(&item.key, &item.value);
        }
    }

    Ok(url)
}

pub(super) fn validate_workspace_id(workspace_id: &str) -> AppResult<()> {
    if workspace_id.trim().is_empty() {
        return Err(AppError::Validation(
            "workspace id cannot be empty".to_string(),
        ));
    }
    Ok(())
}
