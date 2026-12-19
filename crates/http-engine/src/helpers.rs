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

/// Keep the raw authority and path available before URL normalization can
/// promote a path segment to host (https:///orders) or escape braces.
pub(super) fn http_target(raw_url: &str) -> Option<(&str, &str)> {
    let raw = raw_url.trim().split(['?', '#']).next()?;
    let (scheme, rest) = raw.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return None;
    }
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    if authority.is_empty() || authority.contains('\\') || authority.contains(char::is_control) {
        return None;
    }
    Some((authority, path))
}

/// OpenAPI templates use a single pair of braces. Unfour's {{variables}}
/// resolve separately, and encoded braces are literal URL content.
pub(super) fn url_parameters(path: &str) -> impl Iterator<Item = &str> {
    path.split_inclusive('}').filter_map(|part| {
        let (prefix, name) = part.strip_suffix('}')?.rsplit_once('{')?;
        (!prefix.ends_with('{')
            && !name.is_empty()
            && name
                .chars()
                .all(|ch| ch.is_alphanumeric() || "-._~!$&'()*+,;=:@%".contains(ch)))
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
