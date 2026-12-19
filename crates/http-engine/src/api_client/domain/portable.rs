use super::super::helpers::authority_start;
use super::secrets::{project_request_rows, request_rows, snapshot_body, snapshot_request_url};
use unfour_core::models::{ApiSavedRequest, KeyValue};
use unfour_core::redaction::REDACTED_VALUE;
use unfour_core::AppResult;

/// Earlier saves derived the display name from the first 120 characters of
/// METHOD + raw URL. Project that legacy copy before truncation or serialization.
pub fn saved_request_summary(request: &ApiSavedRequest) -> (String, String) {
    let url = snapshot_request_url(&request.url, &request.auth_json);
    let name = portable_name(
        &request.name,
        &request.method,
        &request.url,
        &url,
        &request.auth_json,
    );
    (name, url)
}

pub(in crate::api_client) fn portable_name(
    name: &str,
    method: &str,
    raw: &str,
    safe: &str,
    auth: &str,
) -> String {
    if raw != safe {
        let derived = format!("{} {}", method.to_uppercase(), raw);
        let stem = name.trim_end_matches(" Copy");
        if name.chars().count() == 120 && derived.starts_with(stem) {
            return format!("{} {}", method.to_uppercase(), safe)
                .chars()
                .take(120)
                .collect();
        }
    }
    // An older fallback name can outlive a URL edit.
    if let Some((verb, url)) = name.split_once(' ') {
        let is_method = verb.eq_ignore_ascii_case(method)
            || matches!(
                verb,
                "GET"
                    | "POST"
                    | "PUT"
                    | "PATCH"
                    | "DELETE"
                    | "HEAD"
                    | "OPTIONS"
                    | "TRACE"
                    | "CONNECT"
            );
        let looks_like_url = url.starts_with("{{")
            || url.starts_with('/')
            || url
                .split_once("://")
                .is_some_and(|(scheme, _)| !scheme.contains(char::is_whitespace));
        if is_method && looks_like_url {
            if name.chars().count() == 120 {
                if let Some(prefix) = truncated_userinfo_prefix(url) {
                    return format!("{verb} {prefix}{REDACTED_VALUE}");
                }
            }
            let projected = snapshot_request_url(url, auth);
            if projected != url {
                return format!("{verb} {projected}").chars().take(120).collect();
            }
        }
    }
    // The current URL can be a strict prefix of the older URL. Handle
    // URL-derived names first, otherwise the old credential suffix survives.
    if raw != safe && name.contains(raw) {
        return name.replace(raw, safe).chars().take(120).collect();
    }
    name.to_owned()
}

/// A capped METHOD + URL (also when duplicated) can end inside user:password
/// before the '@' required by normal URL projection. Exclude complete host
/// ports and colons belonging to a path, query, fragment or IPv6 literal.
fn truncated_userinfo_prefix(url: &str) -> Option<&str> {
    let url = url.trim_end_matches(" Copy");
    let (prefix, authority) = url.split_at(authority_start(url)?);
    if authority.starts_with('[') || authority.contains(['@', '/', '?', '#']) {
        return None;
    }
    let (_, tail) = authority.split_once(':')?;
    if tail.is_empty()
        || (tail.len() <= 5
            && tail.bytes().all(|b| b.is_ascii_digit())
            && tail.parse::<u16>().is_ok())
    {
        return None;
    }
    Some(prefix)
}

/// Only fields needed by an untrusted saved-request reader. No auth object,
/// script, local file binding or original request can be serialized from it.
pub struct SavedRequestPreview {
    pub name: String,
    pub url: String,
    pub headers: Vec<KeyValue>,
    pub query: Vec<KeyValue>,
    pub body: Option<String>,
}

pub fn saved_request_preview(
    request: &ApiSavedRequest,
    include_body: bool,
    mask: fn(&str) -> String,
) -> AppResult<SavedRequestPreview> {
    let (name, url) = saved_request_summary(request);
    let body = if include_body {
        snapshot_body(request.body.as_deref(), &request.body_kind).map(|text| {
            // Unparseable JSON must not be returned as a raw diagnostic.
            if request.body_kind.eq_ignore_ascii_case("json")
                && !text.is_empty()
                && serde_json::from_str::<serde_json::Value>(&text).is_err()
            {
                REDACTED_VALUE.to_owned()
            } else {
                text
            }
        })
    } else {
        None
    };
    let mut headers = request_rows(&request.headers_json)?;
    let mut query = request_rows(&request.query_json)?;
    project_request_rows(&mut headers, &request.auth_json, false, Some(mask));
    project_request_rows(&mut query, &request.auth_json, true, Some(mask));
    Ok(SavedRequestPreview {
        name,
        url,
        body,
        headers,
        query,
    })
}
