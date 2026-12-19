use super::{
    helpers, import_validation, non_empty_string, AppResult, Map, OpenApiImportTarget, Value,
};
use unfour_core::models::OpenApiTargetSource as Source;

/// Select the scope before reading its first URL. A broken local override must
/// never silently select a different host from a less specific scope.
pub(super) fn resolve(
    root: &Map<String, Value>,
    path_item: &Map<String, Value>,
    operation: &Map<String, Value>,
    method: &str,
    path: &str,
) -> AppResult<(String, OpenApiImportTarget)> {
    let (source, servers) = [
        (Source::Operation, operation),
        (Source::Path, path_item),
        (Source::Root, root),
    ]
    .into_iter()
    .find_map(|(source, scope)| scope.get("servers").map(|servers| (source, Some(servers))))
    .unwrap_or((Source::None, None));
    let original = operation.get("x-unfour-original-url");
    // An original URL replaces the whole target. In that case servers are
    // only preview metadata, even if the ignored declaration is malformed.
    if original.is_none() && servers.is_some_and(|value| !value.is_array()) {
        return Err(import_validation(
            "collection import servers must be an array",
        ));
    }
    let servers = servers
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    if !path.starts_with('/') || path.contains(['?', '#', '\\']) || path.contains(char::is_control)
    {
        return Err(import_validation(
            "collection import contains an invalid OpenAPI path",
        ));
    }
    let (url, source) = if let Some(original) = original {
        let original = non_empty_string(Some(original))
            .ok_or_else(|| import_validation("collection import original URL cannot be empty"))?;
        validate_authority(original)?;
        (original.to_owned(), Source::Original)
    } else if let Some(first) = servers.first() {
        let base = non_empty_string(first.get("url"))
            .ok_or_else(|| import_validation("collection import server URL cannot be empty"))?;
        if base.contains(['?', '#', '\\']) || base.contains(char::is_control) {
            return Err(import_validation(
                "collection import contains an invalid server URL",
            ));
        }
        validate_authority(base)?;
        (format!("{}{path}", base.trim_end_matches('/')), source)
    } else {
        // Imported from a file, so no document origin is available for "/".
        (path.to_owned(), source)
    };
    // Read the actual destination, never the next best server. A server path
    // may itself contain placeholders, even when the origin is fully known.
    let (server, path) = helpers::split_url_target(&url);
    let parsed = server
        .filter(|server| !server.contains(['{', '}']))
        .and_then(|_| reqwest::Url::parse(&url).ok())
        .filter(|url| matches!(url.scheme(), "http" | "https"));
    // Use the same dot-segment and escape normalization as Send. A template
    // must stay visible until resolved, even if a later ".." would hide it.
    let path = parsed
        .as_ref()
        .filter(|_| !path.contains(['{', '}']))
        .map_or(path, reqwest::Url::path);
    let target = OpenApiImportTarget {
        method: method.to_ascii_uppercase(),
        path: path.to_owned(),
        source,
        origin: parsed
            .as_ref()
            .map(|url| url.origin().ascii_serialization()),
        server_count: servers.len(),
        path_parameters: helpers::url_parameters(path).map(str::to_owned).collect(),
        review_scripts: false,
        review_auth: operation
            .get("security")
            .or_else(|| root.get("security"))
            .and_then(Value::as_array)
            .is_some_and(|requirements| !requirements.is_empty()),
    };
    Ok((url, target))
}

fn validate_authority(url: &str) -> AppResult<()> {
    if url.split_once(':').is_some_and(|(scheme, _)| {
        scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https")
    }) && helpers::http_target(url).is_none()
    {
        return Err(import_validation(
            "collection import contains an invalid server URL",
        ));
    }
    Ok(())
}
