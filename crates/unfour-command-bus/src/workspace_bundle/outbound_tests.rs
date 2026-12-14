use super::*;

async fn source() -> (CommandBus, String, String, ApiSavedRequest) {
    let bus = CommandBus::ephemeral().await.unwrap();
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let env = bus
        .workspace_environment_create(ws.clone(), "Fixtures".into())
        .await
        .unwrap()
        .id;
    for (key, value, is_secret) in [
        ("display", "sentinel-hidden", true),
        ("max_tokens", "250", false),
        ("session_cookie", "sentinel-cookie", false),
        ("normal", "visible", false),
    ] {
        bus.workspace_environment_variable_create(
            ws.clone(),
            env.clone(),
            WorkspaceVariableInput {
                id: None,
                key: key.into(),
                value: value.into(),
                is_secret,
                is_enabled: true,
                description: None,
                sort_order: 0,
            },
        )
        .await
        .unwrap();
    }
    let input = json!({
        "workspaceId":ws,"method":"POST","url":"https://example.invalid/check?token=sentinel-url",
        "headers":[{"key":"Authorization","value":"Bearer {{templateVar}}","enabled":true},
                   {"key":"client_secret","value":"sentinel-field","enabled":false}],
        "query":[{"key":"token","value":"sentinel-a","enabled":true},{"key":"token","value":"sentinel-b","enabled":false}],
        "body":r#"{"max_tokens":250,"token_count":12,"secret_enabled":false,"password_length":8,"public":"visible"}"#,
        "bodyKind":"json","preRequestScript":"const token = 'sentinel-script';",
        "postResponseScript":"const max_tokens = 250;"
    });
    let saved = bus
        .save_api_request(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
    (bus, ws, env, saved)
}

#[tokio::test]
async fn outbound_safety_exchange_files() {
    let (bus, ws, env, saved) = source().await;
    for f in ["unfour", "postman"] {
        let doc = bus
            .workspace_environment_export(ws.clone(), env.clone(), f.into())
            .await
            .unwrap();
        assert!(!doc.content.contains("sentinel-"), "{f}");
        assert!(doc.content.contains("250") && doc.content.contains("visible"));
    }
    for format in [
        ApiCollectionExportFormat::Unfour,
        ApiCollectionExportFormat::Postman,
        ApiCollectionExportFormat::Json,
        ApiCollectionExportFormat::Yaml,
    ] {
        let doc = bus
            .api_collection_export(ws.clone(), saved.collection_id.clone(), format.clone())
            .await
            .unwrap();
        assert!(
            !doc.content.contains("sentinel-"),
            "{format:?} {}",
            doc.content
        );
        assert!(doc.content.contains("250") && doc.content.contains("visible"));
        if matches!(
            format,
            ApiCollectionExportFormat::Unfour | ApiCollectionExportFormat::Postman
        ) {
            assert!(doc.content.contains("Bearer {{templateVar}}"));
        }
    }
    let plain = bus
        .workspace_bundle_export_with_options(ws.clone(), Default::default())
        .await
        .unwrap();
    assert!(!plain.content.contains("sentinel-"));
    assert!(plain.content.contains("Bearer {{templateVar}}"));
    assert!(!saved.name.contains("sentinel-"));
    assert!(saved.headers_json.contains("sentinel-field"));
    assert!(saved
        .pre_request_script
        .unwrap()
        .contains("sentinel-script"));
}

#[tokio::test]
async fn outbound_safety_backup_preserves_types_and_flags() {
    let (bus, ws, _, saved) = source().await;
    let options = || WorkspaceBundleOptions {
        password: Some("fixture-only-4876".into()),
        include_secrets: true,
        ..Default::default()
    };
    let backup = bus
        .workspace_bundle_export_with_options(ws, options())
        .await
        .unwrap();
    assert!(!backup.content.contains("sentinel-"));
    let copy = bus
        .workspace_bundle_import_with_options(backup.content, "Restored".into(), options())
        .await
        .unwrap();
    let rows = bus.list_saved_api_requests(copy.id.clone()).await.unwrap();
    let row = &rows[0];
    let body =
        |r: &ApiSavedRequest| serde_json::from_str::<Value>(r.body.as_deref().unwrap()).unwrap();
    assert_eq!(body(row), body(&saved));
    assert_eq!(row.url, saved.url);
    let rows = |json: &str| serde_json::from_str::<Value>(json).unwrap();
    assert_eq!(rows(&row.query_json), rows(&saved.query_json));
    assert_eq!(rows(&row.headers_json), rows(&saved.headers_json));
    assert_eq!(row.post_response_script, saved.post_response_script);
    let environments = bus.workspace_environments_list(copy.id).await.unwrap();
    let variables = &environments[0].variables;
    let max = variables.iter().find(|v| v.key == "max_tokens").unwrap();
    assert_eq!(max.value, "250");
    assert!(!max.is_secret);
    assert!(variables
        .iter()
        .any(|v| v.key == "display" && v.is_secret && v.value == "sentinel-hidden"));
}

#[tokio::test]
async fn outbound_safety_share_round_trip_preserves_raw_form_and_url_templates() {
    let bus = CommandBus::ephemeral().await.unwrap();
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let input = json!({
        "workspaceId": ws, "method": "POST",
        "url": "https://example.invalid/?token={{first}}&token=sentinel-url",
        "headers": [], "query": [], "bodyKind": "form-urlencoded",
        "body": "token={{first}}&token=sentinel-form&max_tokens=250&token=%7B%7Bnext%7D%7D"
    });
    bus.save_api_request(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
    let file = bus
        .workspace_bundle_export_with_options(ws, Default::default())
        .await
        .unwrap();
    assert!(!file.content.contains("sentinel-"));
    let copy = bus
        .workspace_bundle_import_with_options(file.content, "Templates".into(), Default::default())
        .await
        .unwrap();
    let requests = bus.list_saved_api_requests(copy.id).await.unwrap();
    assert_eq!(
        requests[0].url,
        "https://example.invalid/?token={{first}}&token="
    );
    assert_eq!(
        requests[0].body.as_deref(),
        Some("token={{first}}&token=&max_tokens=250&token=%7B%7Bnext%7D%7D")
    );
}

#[tokio::test]
async fn outbound_safety_external_apply_matches_repeated_rows_in_order() {
    let (bus, ws, _, saved) = source().await;
    let DomainSnapshot::ApiRequest(snapshot) = bus
        .read_domain_snapshot(&DomainEntityKey::new(
            DomainEntityType::ApiRequest,
            &ws,
            &saved.id,
        ))
        .await
        .unwrap()
    else {
        panic!()
    };
    let mut value = serde_json::to_value(&snapshot).unwrap();
    value["name"] = json!("Changed");
    let upsert = serde_json::from_value(value).unwrap();
    bus.apply_external_page(ExternalApplyPage {
        api_requests: vec![ExternalApiRequestApply::Upsert(Box::new(upsert))],
        ..Default::default()
    })
    .await
    .unwrap();
    let rows = bus.list_saved_api_requests(ws).await.unwrap();
    assert_eq!(rows[0].pre_request_script, saved.pre_request_script);
    assert_eq!(rows[0].query_json, saved.query_json);
    assert_eq!(rows[0].headers_json, saved.headers_json);
    assert_eq!(snapshot.headers[0].value, "Bearer {{templateVar}}");
    assert!(!serde_json::to_string(&snapshot)
        .unwrap()
        .contains("sentinel-"));
}
