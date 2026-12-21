use std::collections::{HashMap, VecDeque};

use reqwest::Url;
use serde_json::Value;
use unfour_core::models::KeyValue;
use unfour_core::redaction::{has_duplicate_json_members, is_sensitive_key, REDACTED_VALUE};
use unfour_core::{AppError, AppResult};

use super::super::helpers::{authority_start, is_sensitive_http_field};
use super::super::{is_bundle_variable_template as is_template, DEFAULT_AUTH_JSON};

#[cfg(test)]
mod outbound_tests;
mod runtime;
pub(in crate::api_client) use runtime::history_request_secret_values;
pub use runtime::{response_json_secret_values, runtime_request_secret_values};

/// Percent-encoded form of [`REDACTED_VALUE`] used inside URL-encoded
/// components (query strings and raw form bodies).
const ENCODED_REDACTED_VALUE: &str = "%3Credacted%3E";

/// Auth JSON fields that are safe to sync in plaintext.
///
/// Auth payloads are redacted with a field ALLOWLIST instead of a
/// sensitive-key list: every string-valued field whose key is not listed here
/// is treated as secret material (default-deny), so current and future auth
/// types cannot leak values whose key happens to be missing from
/// `is_sensitive_key` (e.g. the api-key auth's `value` field).
const AUTH_JSON_PLAIN_FIELDS: [&str; 4] = ["type", "addTo", "key", "username"];

fn is_auth_plain_field(key: &str) -> bool {
    AUTH_JSON_PLAIN_FIELDS
        .iter()
        .any(|field| field.eq_ignore_ascii_case(key))
}

pub(super) fn snapshot_auth_json(value: &str) -> String {
    let Ok(mut parsed) = serde_json::from_str::<Value>(value) else {
        return REDACTED_VALUE.to_string();
    };
    if parsed.is_string() {
        // A bare JSON string has no field key to classify; treat it like
        // non-JSON input and redact the whole value.
        return REDACTED_VALUE.to_string();
    }
    redact_auth_json_value(&mut parsed, REDACTED_VALUE);
    serde_json::to_string(&parsed).unwrap_or_else(|_| REDACTED_VALUE.to_string())
}

/// Exchange formats use blank slots where snapshots use restore markers.
pub(super) fn exchange_auth_json(raw: &str) -> AppResult<String> {
    let mut parsed: Value = serde_json::from_str(raw)?;
    redact_auth_json_value(&mut parsed, "");
    Ok(serde_json::to_string(&parsed)?)
}

fn redact_auth_json_value(value: &mut Value, replacement: &str) {
    match value {
        Value::Object(fields) => {
            for (key, field) in fields {
                match field {
                    Value::String(text) => {
                        if text.contains("@unfour-secret:")
                            || (!is_auth_plain_field(key) && !text.is_empty() && !is_template(text))
                        {
                            *text = replacement.to_owned();
                        }
                    }
                    _ => redact_auth_json_value(field, replacement),
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                redact_auth_json_value(item, replacement);
            }
        }
        Value::String(text) if !text.is_empty() && !is_template(text) => {
            *text = replacement.to_owned();
        }
        _ => {}
    }
}

pub(super) fn auth_target_key(auth: &str, query: bool) -> Option<String> {
    let auth: Value = serde_json::from_str(auth).ok()?;
    if auth["type"] != "api-key" || (auth["addTo"] == "query") != query {
        return None;
    }
    let key = auth["key"].as_str()?.trim();
    (!key.is_empty()).then(|| key.to_owned())
}

pub(super) fn snapshot_request_key_values(
    value: &str,
    auth: &str,
    query: bool,
) -> AppResult<Vec<KeyValue>> {
    let mut rows = request_rows(value)?;
    project_request_rows(&mut rows, auth, query, None);
    Ok(rows)
}

pub(super) fn request_rows(value: &str) -> AppResult<Vec<KeyValue>> {
    serde_json::from_str(value)
        .map_err(|_| AppError::Config("stored API key-value configuration is invalid".to_string()))
}

/// Portable definitions preserve references. Diagnostic readers mask even
/// references and may report the authentication scheme of the original value.
pub(super) fn project_request_rows(
    rows: &mut [KeyValue],
    auth: &str,
    query: bool,
    diagnostic_mask: Option<fn(&str) -> String>,
) {
    let custom = auth_target_key(auth, query);
    for row in rows {
        if sensitive_row(&row.key, custom.as_deref(), query)
            || row.value.contains("@unfour-secret:")
        {
            if let Some(mask) = diagnostic_mask {
                row.value = mask(&row.value);
            } else if !is_template(&row.value) && !row.value.is_empty() {
                row.value = REDACTED_VALUE.into();
            }
        }
    }
}

fn sensitive_row(key: &str, custom: Option<&str>, query: bool) -> bool {
    is_sensitive_http_field(key)
        || custom.is_some_and(|target| {
            if query {
                key == target
            } else {
                key.trim().eq_ignore_ascii_case(target)
            }
        })
}

pub(super) fn snapshot_body(value: Option<&str>, body_kind: &str) -> Option<String> {
    value.map(|value| {
        if body_kind == unfour_core::models::MULTIPART_BODY_KIND {
            super::multipart_secrets::snapshot(value)
        } else if is_form_urlencoded(body_kind) {
            snapshot_form_body(value)
        } else {
            project_json(value, None, true).unwrap_or_else(|| {
                let safe = unfour_core::redaction::scrub_definition_text(value);
                if body_kind.eq_ignore_ascii_case("json") && safe != value {
                    // Broken JSON may split a key and its value across lines.
                    REDACTED_VALUE.into()
                } else {
                    safe
                }
            })
        }
    })
}

pub(super) fn snapshot_url(value: &str) -> String {
    if value.contains("@unfour-secret:") {
        return REDACTED_VALUE.into();
    }
    transform_url(value, None, true, None)
}

pub(super) fn snapshot_request_url(value: &str, auth: &str) -> String {
    if value.contains("@unfour-secret:") {
        return REDACTED_VALUE.into();
    }
    transform_url(value, None, true, auth_target_key(auth, true).as_deref())
}

pub(super) fn restore_request_url(external: &str, current: Option<&str>, auth: &str) -> String {
    transform_url(
        external,
        current,
        false,
        auth_target_key(auth, true).as_deref(),
    )
}

pub(super) fn restore_auth_json(external: &str, current: Option<&str>) -> String {
    if external == REDACTED_VALUE {
        return current.unwrap_or(DEFAULT_AUTH_JSON).to_string();
    }
    restore_auth_json_string(external, current)
        .unwrap_or_else(|| current.unwrap_or(DEFAULT_AUTH_JSON).to_string())
}

fn restore_auth_json_string(external: &str, current: Option<&str>) -> Option<String> {
    let mut external = serde_json::from_str::<Value>(external).ok()?;
    if external.is_string() {
        // Mirrors `snapshot_auth_json`: a bare string is unclassifiable and
        // never accepted from remote; fall back to the local value.
        return None;
    }
    let current = current.and_then(|value| serde_json::from_str::<Value>(value).ok());
    restore_auth_json_value(&mut external, current.as_ref());
    serde_json::to_string(&external).ok()
}

/// Mirror of the allowlist classifier in `redact_auth_json_value`: redacted
/// secret fields are restored from the local auth JSON at the same path,
/// while a remote-supplied plaintext value for a secret field is never
/// accepted and becomes empty.
fn restore_auth_json_value(external: &mut Value, current: Option<&Value>) {
    match external {
        Value::Object(fields) => {
            for (key, field) in fields {
                let current = current
                    .and_then(Value::as_object)
                    .and_then(|map| map.get(key));
                match field {
                    Value::String(text) => {
                        if !is_auth_plain_field(key) && !text.is_empty() && !is_template(text) {
                            *text = if text.as_str() == REDACTED_VALUE {
                                current
                                    .and_then(Value::as_str)
                                    .unwrap_or_default()
                                    .to_string()
                            } else {
                                String::new()
                            };
                        }
                    }
                    _ => restore_auth_json_value(field, current),
                }
            }
        }
        Value::Array(items) => {
            for (index, item) in items.iter_mut().enumerate() {
                let current = current
                    .and_then(Value::as_array)
                    .and_then(|items| items.get(index));
                restore_auth_json_value(item, current);
            }
        }
        Value::String(text) if !is_template(text) => {
            *text = if text == REDACTED_VALUE {
                current.and_then(Value::as_str).unwrap_or_default().into()
            } else {
                String::new()
            };
        }
        _ => {}
    }
}

pub(super) fn restore_request_key_values(
    external: Vec<KeyValue>,
    current_json: Option<&str>,
    auth: &str,
    query: bool,
) -> Vec<KeyValue> {
    let custom = auth_target_key(auth, query);
    let current = current_json
        .and_then(|value| serde_json::from_str::<Vec<KeyValue>>(value).ok())
        .unwrap_or_default();
    // Headers are case-insensitive. Query and form keys retain case. Consume
    // every occurrence (including disabled rows, templates and empty values).
    let identity = |key: &str| {
        if query {
            key.to_owned()
        } else {
            key.trim().to_ascii_lowercase()
        }
    };
    let mut local = HashMap::<String, VecDeque<String>>::new();
    for row in current {
        local
            .entry(identity(&row.key))
            .or_default()
            .push_back(row.value);
    }
    external
        .into_iter()
        .map(|mut item| {
            if sensitive_row(&item.key, custom.as_deref(), query) {
                let previous = local
                    .get_mut(&identity(&item.key))
                    .and_then(VecDeque::pop_front);
                if item.value == REDACTED_VALUE {
                    item.value = previous.unwrap_or_default();
                } else if !is_template(&item.value) {
                    item.value.clear();
                }
            }
            item
        })
        .collect()
}

pub(super) fn restore_body(
    external: Option<String>,
    current: Option<&str>,
    body_kind: &str,
) -> Option<String> {
    external.map(|value| {
        if value == REDACTED_VALUE {
            if let Some(local) = current.filter(|text| {
                snapshot_body(Some(text), body_kind).as_deref() == Some(REDACTED_VALUE)
            }) {
                return local.to_owned();
            }
        }
        if body_kind == unfour_core::models::MULTIPART_BODY_KIND {
            super::multipart_secrets::restore(&value, current)
        } else if is_form_urlencoded(body_kind) {
            restore_form_body(value, current)
        } else {
            project_json(&value, current, false)
                .unwrap_or_else(|| restore_definition_text(value, current))
        }
    })
}

/// Restore an opaque body only when the incoming text exactly matches
/// its local projection. Executable scripts have a separate boundary.
pub(super) fn restore_definition_text(value: String, current: Option<&str>) -> String {
    if value.contains(REDACTED_VALUE) {
        if let Some(local) =
            current.filter(|local| unfour_core::redaction::scrub_definition_text(local) == value)
        {
            return local.to_owned();
        }
    }
    value
}

#[cfg(test)]
pub(super) fn restore_url(external: &str, current: Option<&str>) -> String {
    transform_url(external, current, false, None)
}

fn is_form_urlencoded(body_kind: &str) -> bool {
    body_kind.eq_ignore_ascii_case("form-urlencoded")
}

/// Form bodies index secrets by form-field key, so generic JSON body
/// redaction (which matches object key names) cannot see them. They are
/// stored either as a JSON `KeyValue` list (the editor's save format) or as a
/// raw `key=value&...` string; both are redacted by form-field key like
/// headers and query parameters.
fn snapshot_form_body(value: &str) -> String {
    if let Ok(items) = snapshot_request_key_values(value, "{}", true) {
        return serde_json::to_string(&items).unwrap_or_else(|_| REDACTED_VALUE.to_string());
    }
    if value.trim_start().starts_with(['[', '{']) && serde_json::from_str::<Value>(value).is_ok() {
        // A malformed row collection must not escape as a single raw pair.
        return REDACTED_VALUE.into();
    }
    transform_pair_components(value, None, true, None)
}

fn restore_form_body(external: String, current: Option<&str>) -> String {
    if let Ok(items) = serde_json::from_str::<Vec<KeyValue>>(&external) {
        let items = restore_request_key_values(items, current, "{}", true);
        return serde_json::to_string(&items).unwrap_or(external);
    }
    transform_pair_components(&external, current, false, None)
}

fn project_json(text: &str, current: Option<&str>, snapshot: bool) -> Option<String> {
    let mut value = serde_json::from_str::<Value>(text).ok()?;
    let current = current.and_then(|v| serde_json::from_str::<Value>(v).ok());
    // A shadowed member can contain a secret even when the visible value
    // needs no masking. Fresh snapshots (including repairs) must emit only
    // the projected object in this case, never the ambiguous source bytes.
    if project_fields(&mut value, current.as_ref(), snapshot)
        || (snapshot && has_duplicate_json_members(text))
    {
        serde_json::to_string(&value).ok()
    } else {
        Some(text.into())
    }
}

fn project_fields(value: &mut Value, current: Option<&Value>, snapshot: bool) -> bool {
    let mut changed = false;
    match value {
        Value::Object(fields) => {
            for (key, value) in fields {
                let previous = current.and_then(|v| v.get(key));
                if is_sensitive_key(key) {
                    if value
                        .as_str()
                        .is_some_and(|text| text.is_empty() || is_template(text))
                    {
                        continue;
                    }
                    *value = if snapshot {
                        Value::String(REDACTED_VALUE.into())
                    } else if value.as_str() == Some(REDACTED_VALUE) {
                        previous
                            .cloned()
                            .unwrap_or_else(|| Value::String(String::new()))
                    } else {
                        Value::String(String::new())
                    };
                    changed = true;
                } else {
                    changed |= project_fields(value, previous, snapshot);
                }
            }
        }
        Value::Array(items) => {
            for (i, item) in items.iter_mut().enumerate() {
                changed |= project_fields(item, current.and_then(|v| v.get(i)), snapshot);
            }
        }
        Value::String(text) if snapshot && text.contains("@unfour-secret:") => {
            *text = REDACTED_VALUE.into();
            changed = true;
        }
        _ => {}
    }
    changed
}

fn transform_url(
    value: &str,
    local: Option<&str>,
    snapshot: bool,
    custom_key: Option<&str>,
) -> String {
    let value = transform_userinfo_password(value, local, snapshot);
    let Some((prefix, query, fragment)) = split_url_query(&value) else {
        return value;
    };
    let local_query = local.and_then(split_url_query).map(|(_, query, _)| query);
    let query = transform_pair_components(query, local_query, snapshot, custom_key);
    format!("{prefix}?{query}{fragment}")
}

/// Scrub the password inside a URL's authority userinfo (`user:pass@host`).
///
/// Works on the raw string so template URLs such as `{{base_url}}` survive;
/// parsing the whole URL with `reqwest::Url` would reject or rewrite them.
/// On snapshot a non-empty password becomes [`REDACTED_VALUE`]; on restore a
/// redacted password is recovered from the local URL's userinfo and any other
/// remote-supplied password is dropped (never accepted from remote).
fn transform_userinfo_password(value: &str, local: Option<&str>, snapshot: bool) -> String {
    let Some((start, end)) = userinfo_password_span(value) else {
        return value.to_string();
    };
    let password = &value[start..end];
    if password.is_empty() || is_template(password) {
        return value.to_string();
    }
    let replacement = if snapshot {
        REDACTED_VALUE.to_string()
    } else if password == REDACTED_VALUE || password.eq_ignore_ascii_case(ENCODED_REDACTED_VALUE) {
        local
            .and_then(|local| {
                let (start, end) = userinfo_password_span(local)?;
                Some(local[start..end].to_string())
            })
            .unwrap_or_default()
    } else {
        String::new()
    };
    format!("{}{}{}", &value[..start], replacement, &value[end..])
}

/// Locate the byte span of the userinfo password: the authority section is
/// the text between `//` and the first `/`, `?` or `#`, and the password is
/// the part between the first `:` of the userinfo and the terminating `@`.
fn userinfo_password_span(value: &str) -> Option<(usize, usize)> {
    let authority_start = authority_start(value)?;
    let authority_end = value[authority_start..]
        .find(['/', '?', '#'])
        .map_or(value.len(), |offset| authority_start + offset);
    let authority = &value[authority_start..authority_end];
    let at_index = authority.rfind('@')?;
    let colon_index = authority[..at_index].find(':')?;
    Some((
        authority_start + colon_index + 1,
        authority_start + at_index,
    ))
}

/// Transform `key=value&...` components, redacting values of sensitive keys
/// on snapshot and restoring redacted values from the matching local
/// component (by key occurrence order) on restore. Shared by URL query
/// strings and raw form-urlencoded bodies.
fn transform_pair_components(
    pairs: &str,
    local: Option<&str>,
    snapshot: bool,
    custom_key: Option<&str>,
) -> String {
    let mut local_values = local
        .map(|query| sensitive_query_values(query, custom_key))
        .unwrap_or_default();
    pairs
        .split('&')
        .map(|component| {
            transform_pair_component(component, &mut local_values, snapshot, custom_key)
        })
        .collect::<Vec<_>>()
        .join("&")
}

fn transform_pair_component(
    component: &str,
    local_values: &mut HashMap<String, VecDeque<String>>,
    snapshot: bool,
    custom_key: Option<&str>,
) -> String {
    let Some((key, decoded_value)) = decode_query_component(component) else {
        return component.to_string();
    };
    if !is_sensitive_http_field(&key)
        && custom_key != Some(key.as_str())
        && !decoded_value.contains("@unfour-secret:")
    {
        return component.to_string();
    }
    let raw_key = component
        .split_once('=')
        .map(|(key, _)| key)
        .unwrap_or(component);
    let previous = local_values.get_mut(&key).and_then(VecDeque::pop_front);
    if is_template(&decoded_value) || decoded_value.is_empty() {
        return component.to_owned();
    }
    let value = if snapshot {
        ENCODED_REDACTED_VALUE.to_string()
    } else if decoded_value == REDACTED_VALUE {
        previous.unwrap_or_default()
    } else {
        String::new()
    };
    format!("{raw_key}={value}")
}

fn split_url_query(value: &str) -> Option<(&str, &str, &str)> {
    let (without_fragment, fragment) = value
        .split_once('#')
        .map(|(url, _)| (url, &value[url.len()..]))
        .unwrap_or((value, ""));
    let (prefix, query) = without_fragment.split_once('?')?;
    Some((prefix, query, fragment))
}

fn sensitive_query_values(
    query: &str,
    custom_key: Option<&str>,
) -> HashMap<String, VecDeque<String>> {
    let mut values = HashMap::<String, VecDeque<String>>::new();
    for component in query.split('&') {
        let Some((key, _)) = decode_query_component(component) else {
            continue;
        };
        if !is_sensitive_http_field(&key) && custom_key != Some(key.as_str()) {
            continue;
        }
        let raw_value = component
            .split_once('=')
            .map(|(_, value)| value)
            .unwrap_or_default();
        values
            .entry(key)
            .or_default()
            .push_back(raw_value.to_string());
    }
    values
}

fn decode_query_component(component: &str) -> Option<(String, String)> {
    let url = Url::parse(&format!("https://sync.invalid/?{component}")).ok()?;
    url.query_pairs()
        .next()
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_api_key_snapshot_and_external_apply_keep_only_local_secret_values() {
        for query in [false, true] {
            let auth = format!(
                r#"{{"type":"api-key","key":"clientCredential","addTo":"{}","value":"auth-secret"}}"#,
                if query { "query" } else { "header" }
            );
            let rows = r#"[{"key":"clientCredential","value":"local-secret","enabled":true}]"#;
            let safe = snapshot_request_key_values(rows, &auth, query).unwrap();
            assert_eq!(safe[0].value, REDACTED_VALUE);
            assert_eq!(
                restore_request_key_values(safe, Some(rows), &auth, query)[0].value,
                "local-secret"
            );
            let injected = serde_json::from_str(rows).unwrap();
            assert_eq!(
                restore_request_key_values(injected, None, &auth, query)[0].value,
                ""
            );
            if query {
                let url = "{{endpoint}}/path?clientCredential=local%2Bsecret&page=1";
                let safe = snapshot_request_url(url, &auth);
                assert!(!safe.contains("local%2Bsecret"));
                assert_eq!(restore_request_url(&safe, Some(url), &auth), url);
                assert_eq!(
                    restore_request_url(url, None, &auth),
                    "{{endpoint}}/path?clientCredential=&page=1"
                );
            }
        }
    }

    #[test]
    fn request_secret_helpers_redact_and_restore_local_material() {
        let auth = r#"{"type":"bearer","token":"device-token"}"#;
        let snapshot = snapshot_auth_json(auth);
        assert!(!snapshot.contains("device-token"));
        assert!(snapshot.contains(REDACTED_VALUE));
        assert_eq!(
            serde_json::from_str::<Value>(&restore_auth_json(&snapshot, Some(auth))).unwrap(),
            serde_json::from_str::<Value>(auth).unwrap()
        );

        let url = "https://example.test/users?access_token=secret&page=1";
        let redacted = snapshot_url(url);
        assert!(!redacted.contains("secret"));
        assert_eq!(restore_url(&redacted, Some(url)), url);
    }

    #[test]
    fn api_key_auth_value_is_redacted_and_restored_shape_aware() {
        let auth = r#"{"type":"api-key","key":"X-API-Key","value":"sk-live-123","addTo":"header"}"#;
        let snapshot = snapshot_auth_json(auth);
        assert!(!snapshot.contains("sk-live-123"));
        let parsed: Value = serde_json::from_str(&snapshot).unwrap();
        assert_eq!(parsed["type"], "api-key");
        assert_eq!(parsed["key"], "X-API-Key");
        assert_eq!(parsed["addTo"], "header");
        assert_eq!(parsed["value"], REDACTED_VALUE);

        assert_eq!(
            serde_json::from_str::<Value>(&restore_auth_json(&snapshot, Some(auth))).unwrap(),
            serde_json::from_str::<Value>(auth).unwrap()
        );

        let injected =
            r#"{"type":"api-key","key":"X-API-Key","value":"attacker-supplied","addTo":"header"}"#;
        let restored: Value =
            serde_json::from_str(&restore_auth_json(injected, Some(auth))).unwrap();
        assert_eq!(
            restored["value"], "",
            "remote plaintext secret material must never be accepted"
        );
    }

    #[test]
    fn unknown_auth_types_redact_every_string_field_by_default() {
        let auth = r#"{"type":"hawk","hawkId":"public-id","hawkKey":"top-secret","meta":{"note":"internal"},"attempts":2,"enabled":true,"empty":""}"#;
        let snapshot = snapshot_auth_json(auth);
        let parsed: Value = serde_json::from_str(&snapshot).unwrap();
        assert_eq!(parsed["type"], "hawk");
        assert_eq!(parsed["hawkId"], REDACTED_VALUE);
        assert_eq!(parsed["hawkKey"], REDACTED_VALUE);
        assert_eq!(parsed["meta"]["note"], REDACTED_VALUE);
        assert_eq!(parsed["attempts"], 2);
        assert_eq!(parsed["enabled"], true);
        assert_eq!(parsed["empty"], "");
        assert_eq!(
            serde_json::from_str::<Value>(&restore_auth_json(&snapshot, Some(auth))).unwrap(),
            serde_json::from_str::<Value>(auth).unwrap()
        );
    }

    #[test]
    fn bearer_and_basic_auth_round_trips_keep_identity_fields() {
        let basic = r#"{"type":"basic","username":"alice","password":"hunter2"}"#;
        let snapshot = snapshot_auth_json(basic);
        let parsed: Value = serde_json::from_str(&snapshot).unwrap();
        assert_eq!(parsed["username"], "alice");
        assert_eq!(parsed["password"], REDACTED_VALUE);
        assert_eq!(
            serde_json::from_str::<Value>(&restore_auth_json(&snapshot, Some(basic))).unwrap(),
            serde_json::from_str::<Value>(basic).unwrap()
        );

        assert_eq!(snapshot_auth_json("bearer raw-token"), REDACTED_VALUE);
        assert_eq!(snapshot_auth_json(r#""raw-token""#), REDACTED_VALUE);
        assert_eq!(restore_auth_json(REDACTED_VALUE, Some(basic)), basic);
        assert_eq!(restore_auth_json(REDACTED_VALUE, None), DEFAULT_AUTH_JSON);
    }

    #[test]
    fn form_body_key_value_list_redacts_and_restores_by_field_key() {
        let body = r#"[{"key":"password","value":"hunter2","enabled":true},{"key":"page","value":"1","enabled":true}]"#;
        let snapshot = snapshot_body(Some(body), "form-urlencoded").unwrap();
        assert!(!snapshot.contains("hunter2"));
        let items: Vec<KeyValue> = serde_json::from_str(&snapshot).unwrap();
        assert_eq!(items[0].value, REDACTED_VALUE);
        assert_eq!(items[1].value, "1");

        let restored = restore_body(Some(snapshot), Some(body), "form-urlencoded").unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&restored).unwrap(),
            serde_json::from_str::<Value>(body).unwrap()
        );

        let injected = r#"[{"key":"password","value":"attacker","enabled":true}]"#;
        let restored =
            restore_body(Some(injected.to_string()), Some(body), "form-urlencoded").unwrap();
        let items: Vec<KeyValue> = serde_json::from_str(&restored).unwrap();
        assert_eq!(items[0].value, "");
    }

    #[test]
    fn raw_form_body_redacts_and_restores_sensitive_pairs() {
        let body = "password=hunter2&x=1";
        let snapshot = snapshot_body(Some(body), "form-urlencoded").unwrap();
        assert_eq!(snapshot, "password=%3Credacted%3E&x=1");
        assert_eq!(
            restore_body(Some(snapshot), Some(body), "form-urlencoded").unwrap(),
            body
        );

        let json_body = r#"{"token":"body-secret","name":"Ada"}"#;
        let snapshot = snapshot_body(Some(json_body), "json").unwrap();
        assert!(!snapshot.contains("body-secret"));
        assert_eq!(
            serde_json::from_str::<Value>(
                &restore_body(Some(snapshot), Some(json_body), "json").unwrap()
            )
            .unwrap(),
            serde_json::from_str::<Value>(json_body).unwrap()
        );
    }

    #[test]
    fn url_userinfo_passwords_redact_and_restore() {
        let url = "https://alice:s3cret@host.test/path?x=1";
        let snapshot = snapshot_url(url);
        assert_eq!(snapshot, "https://alice:<redacted>@host.test/path?x=1");
        assert_eq!(restore_url(&snapshot, Some(url)), url);

        let bare = "https://alice:s3cret@host.test/path";
        let snapshot = snapshot_url(bare);
        assert_eq!(snapshot, "https://alice:<redacted>@host.test/path");
        assert_eq!(restore_url(&snapshot, Some(bare)), bare);

        let relative = "//alice:s3cret@host.test/path";
        let snapshot = snapshot_url(relative);
        assert_eq!(snapshot, "//alice:<redacted>@host.test/path");
        assert_eq!(restore_url(&snapshot, Some(relative)), relative);

        assert_eq!(
            snapshot_url("{{scheme}}://bob:pw@{{host}}/x"),
            "{{scheme}}://bob:<redacted>@{{host}}/x"
        );
        assert_eq!(
            restore_url("https://alice:injected@host.test/path", Some(bare)),
            "https://alice:@host.test/path",
            "remote-supplied userinfo password must never be accepted"
        );
        assert_eq!(
            snapshot_url("https://host.test/a?b=c"),
            "https://host.test/a?b=c"
        );
    }

    #[test]
    fn url_secret_helpers_preserve_templates_encoding_order_and_fragments() {
        let url = "{{base_url}}/users/%7Bid%7D?access_token=device%2Bsecret&page=1&access_token=second#result";
        let redacted = snapshot_url(url);
        assert_eq!(
            redacted,
            "{{base_url}}/users/%7Bid%7D?access_token=%3Credacted%3E&page=1&access_token=%3Credacted%3E#result"
        );
        assert_eq!(restore_url(&redacted, Some(url)), url);
        assert_eq!(
            snapshot_url("{{base_url}}/users/%7Bid%7D"),
            "{{base_url}}/users/%7Bid%7D"
        );
    }
}
