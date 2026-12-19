use super::super::portable::portable_name;
use super::*;

fn json(s: &str) -> Value {
    serde_json::from_str(s).unwrap()
}

#[test]
fn outbound_safety_duplicate_rows_consume_each_occurrence_including_templates_and_disabled() {
    let headers = r#"[
        {"key":"Authorization","value":"Bearer {{first}}","enabled":true},
        {"key":"authorization","value":"sentinel-a","enabled":false},
        {"key":"Authorization","value":"","enabled":true},
        {"key":"Authorization","value":"sentinel-b","enabled":true}
    ]"#;
    let projected = snapshot_request_key_values(headers, "{}", false).unwrap();
    assert_eq!(projected[0].value, "Bearer {{first}}");
    assert_eq!(projected[2].value, "");
    assert!(!serde_json::to_string(&projected)
        .unwrap()
        .contains("sentinel-"));
    let restored = restore_request_key_values(projected, Some(headers), "{}", false);
    assert_eq!(serde_json::to_value(restored).unwrap(), json(headers));

    let form = r#"[
        {"key":"token","value":"{{first}}","enabled":false},
        {"key":"Token","value":"sentinel-A","enabled":true},
        {"key":"token","value":"sentinel-b","enabled":true}
    ]"#;
    let projected = snapshot_body(Some(form), "form-urlencoded").unwrap();
    let restored = restore_body(Some(projected), Some(form), "form-urlencoded").unwrap();
    assert_eq!(json(&restored), json(form));

    let raw = "token={{first}}&token=&Token=sentinel-A&%74oken=sentinel%2Bb&token=%7B%7Bnext%7D%7D&token=sentinel-z";
    let projected = snapshot_body(Some(raw), "form-urlencoded").unwrap();
    assert!(!projected.contains("sentinel"));
    assert!(projected.contains("token=%7B%7Bnext%7D%7D"));
    assert_eq!(
        restore_body(Some(projected), Some(raw), "form-urlencoded").unwrap(),
        raw
    );
}

#[test]
fn outbound_safety_pure_references_survive_but_mixed_literals_do_not() {
    let url = "https://user:{{pwd}}@example.invalid/?token={{ref}}&token={{ref}}sentinel";
    let projection = snapshot_url(url);
    assert_eq!(
        projection,
        "https://user:{{pwd}}@example.invalid/?token={{ref}}&token=%3Credacted%3E"
    );
    assert_eq!(restore_url(&projection, Some(url)), url);
    assert!(!restore_url(url, None).contains("sentinel"));
    let body = r#"{"password":"{{pass}}","token":"Bearer {{ref}}","nested":[{"secret":"{{ref}}sentinel"}],"token_count":2}"#;
    let projected = snapshot_body(Some(body), "json").unwrap();
    assert_eq!(json(&projected)["token"], "Bearer {{ref}}");
    assert!(!projected.contains("sentinel"));
    assert_eq!(
        json(&restore_body(Some(projected), Some(body), "json").unwrap()),
        json(body)
    );
    let auth = r#"{"type":"bearer","token":"{{ref}}","extra":["sentinel","{{name}}"]}"#;
    let projected = snapshot_auth_json(auth);
    assert!(!projected.contains("sentinel"));
    assert_eq!(json(&restore_auth_json(&projected, Some(auth))), json(auth));
    assert_eq!(json(&restore_auth_json(auth, None))["extra"][0], "");
    for (kind, invalid) in [
        ("json", "{\"password\":\n\"sentinel\",}"),
        (
            "form-urlencoded",
            r#"[{"key":"token","value":"sentinel","enabled":2}]"#,
        ),
    ] {
        let safe = snapshot_body(Some(invalid), kind).unwrap();
        assert_eq!(safe, REDACTED_VALUE);
        assert_eq!(
            restore_body(Some(safe), Some(invalid), kind).as_deref(),
            Some(invalid)
        );
    }
    let body = "password=sentinel\noriginal";
    let edited = "<redacted>\nchanged";
    assert_eq!(restore_definition_text(edited.into(), Some(body)), edited);
}

#[test]
fn outbound_safety_legacy_name_is_projected_before_truncation() {
    let auth = r#"{"type":"api-key","addTo":"query","key":"code","value":"<redacted>"}"#;
    let next = "https://example.invalid/new";
    for old in [
        "GET https://example.invalid/old?%63ode=sentinel&page=2",
        "GET {{base}}/old?code=sentinel",
        "GET /old?code=sentinel Copy",
    ] {
        assert!(!portable_name(old, "POST", next, next, auth).contains("sentinel"));
    }
    let prefix = "https://example.invalid/old?code=first";
    let projected = snapshot_request_url(prefix, auth);
    assert!(!portable_name(
        &format!("GET {prefix}sentinel"),
        "GET",
        prefix,
        &projected,
        auth
    )
    .contains("sentinel"));
    for title in [
        "GET weekly report",
        "GET https://example.invalid/?Code=visible",
        "List code=200",
    ] {
        assert_eq!(portable_name(title, "GET", next, next, auth), title);
    }
    let raw = format!(
        "https://user:sentinel:pw@example.invalid/?%74oken=sentinel{}",
        "x".repeat(200)
    );
    let safe = snapshot_url(&raw);
    let name = format!("GET {raw}").chars().take(120).collect::<String>();
    assert!(!portable_name(&name, "GET", &raw, &safe, "{}").contains("sentinel"));
    assert_eq!(portable_name("GET", "GET", &raw, &safe, "{}"), "GET");
}

#[test]
fn review_regression_truncated_authority_keeps_user_titles_and_host_ports() {
    let url = "https://example.invalid/new";
    let project = |s: &str| portable_name(s, "GET", url, url, "{}");
    let relative = format!("GET //user:{}", "x".repeat(120 - "GET //user:".len()));
    assert_eq!(project(&relative), "GET //<redacted>");
    for suffix in ["", " Copy"] {
        let stem: String = format!(
            "GET https://user:sentinel{}@example.invalid",
            "x".repeat(120)
        )
        .chars()
        .take(120 - suffix.len())
        .collect();
        let safe = project(&format!("{stem}{suffix}"));
        assert!(!safe.contains("sentinel"));
        assert_eq!(project(&safe), safe);
    }
    let numeric = format!(
        "GET https://user:{}",
        "0".repeat(120 - "GET https://user:".len())
    );
    assert!(!project(&numeric).contains("000000"));
    for title in [
        "GET https://localhost:8080",
        "GET https://user:notes",
        "GET release: credentials",
        "GET https://[::1]:4443",
    ] {
        assert_eq!(project(title), title);
    }
    for suffix in [":8080", "/orders:pending", "?status=job:pending"] {
        let title = format!(
            "GET https://{}{suffix}",
            "a".repeat(120 - "GET https://".len() - suffix.len())
        );
        assert_eq!(project(&title), title);
    }
}

#[test]
fn review_regression_fresh_snapshot_drops_shadowed_values_before_repair() {
    let text = r#"{"a":[{"secret":"sentinel","s\u0065cret":"{{allowed}}"}],"b":1}"#;
    let projected = snapshot_body(Some(text), "json").unwrap();
    assert!(!projected.contains("sentinel"));
    assert_eq!(json(&projected), json(text));
    let unique = r#"{ "b": 1, "a": [{ "b": 2 }] }"#;
    assert_eq!(snapshot_body(Some(unique), "json").as_deref(), Some(unique));
}
