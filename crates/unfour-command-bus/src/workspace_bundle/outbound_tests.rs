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
async fn review_regression_truncated_password_is_local_only_after_url_edit() {
    let bus = CommandBus::ephemeral().await.unwrap();
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let name: String = format!(
        "GET https://alice:sentinel-old{}@host.invalid",
        "密".repeat(120)
    )
    .chars()
    .take(120)
    .collect();
    let input = json!({"workspaceId":ws,"method":"GET","url":"https://example.invalid/new","name":name,"headers":[],"query":[],"bodyKind":"none"});
    let saved = bus
        .save_api_request(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
    let snapshot = bus
        .read_domain_snapshot(&DomainEntityKey::new(
            DomainEntityType::ApiRequest,
            &ws,
            &saved.id,
        ))
        .await
        .unwrap();
    assert!(!serde_json::to_string(&snapshot)
        .unwrap()
        .contains("sentinel-"));
    for format in [
        ApiCollectionExportFormat::Unfour,
        ApiCollectionExportFormat::Postman,
        ApiCollectionExportFormat::Json,
        ApiCollectionExportFormat::Yaml,
    ] {
        let file = bus
            .api_collection_export(ws.clone(), saved.collection_id.clone(), format.clone())
            .await
            .unwrap();
        assert!(!file.content.contains("sentinel-"), "{format:?}");
    }
    let bundle = bus
        .workspace_bundle_export_with_options(ws.clone(), Default::default())
        .await
        .unwrap();
    assert!(!bundle.content.contains("sentinel-"));
    assert_eq!(bus.list_saved_api_requests(ws).await.unwrap()[0].name, name);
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

async fn apply_request(bus: &CommandBus, snapshot: &ApiRequestSnapshot) {
    let upsert = serde_json::from_value(serde_json::to_value(snapshot).unwrap()).unwrap();
    bus.apply_external_page(ExternalApplyPage {
        api_requests: vec![ExternalApiRequestApply::Upsert(Box::new(upsert))],
        ..Default::default()
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn review_regression_scripts_on_new_and_diverged_devices() {
    let (bus, ws, _, saved) = source().await;
    let DomainSnapshot::ApiRequest(mut remote) = bus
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
    let id = remote.id.clone();
    let read = |id: String| {
        let ws = ws.clone();
        let bus = &bus;
        async move {
            bus.list_saved_api_requests(ws)
                .await
                .unwrap()
                .into_iter()
                .find(|r| r.id == id)
                .unwrap()
        }
    };
    // A device with no source must not persist a mask or execute a fragment.
    remote.id = unfour_core::id::new_id();
    remote.pre_request_script = Some("<redacted>\nchanged();".into());
    apply_request(&bus, &remote).await;
    assert_eq!(read(remote.id.clone()).await.pre_request_script, None);

    // An incomplete remote edit must never borrow local lines or replace them with markers.
    remote.id = id.clone();
    remote.post_response_script =
        Some("pm.environment.set('token', pm.response.json().access_token);".into());
    apply_request(&bus, &remote).await;
    let after = read(id.clone()).await;
    assert_eq!(after.pre_request_script, saved.pre_request_script);
    assert_eq!(after.post_response_script, remote.post_response_script);
    // A complete replacement and explicit removal still apply.
    remote.pre_request_script = Some("const token = pm.variables.get('next');".into());
    remote.post_response_script = None;
    apply_request(&bus, &remote).await;
    let after = read(id).await;
    assert_eq!(after.pre_request_script, remote.pre_request_script);
    assert_eq!(after.post_response_script, None);
}

#[tokio::test]
async fn review_regression_request_projection_keeps_dynamic_source_and_hides_old_query_auth() {
    let bus = CommandBus::ephemeral().await.unwrap();
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let pre = "const token = pm.variables.get('session');\npm.environment.set('token', token);";
    let post = "pm.environment.set('token', pm.response.json().access_token);";
    let input = json!({
        "workspaceId":ws, "name":"GET https://example.invalid/old?code=sentinel-legacy&page=2",
        "method":"GET","url":"https://example.invalid/new","query":[], "headers":[],
        "authJson":r#"{"type":"api-key","addTo":"query","key":"code","value":"sentinel-auth"}"#,
        "bodyKind":"none","preRequestScript":pre, "postResponseScript":post
    });
    let saved = bus
        .save_api_request(serde_json::from_value(input).unwrap())
        .await
        .unwrap();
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
    assert!(!snapshot.name.contains("sentinel-"));
    assert!(snapshot.name.contains("page=2"));
    assert_eq!(snapshot.pre_request_script.as_deref(), Some(pre));
    assert_eq!(snapshot.post_response_script.as_deref(), Some(post));
    for format in [
        ApiCollectionExportFormat::Unfour,
        ApiCollectionExportFormat::Postman,
        ApiCollectionExportFormat::Json,
        ApiCollectionExportFormat::Yaml,
    ] {
        let file = bus
            .api_collection_export(ws.clone(), saved.collection_id.clone(), format.clone())
            .await
            .unwrap();
        assert!(!file.content.contains("sentinel-"), "{format:?}");
        if matches!(
            format,
            ApiCollectionExportFormat::Unfour | ApiCollectionExportFormat::Postman
        ) {
            assert!(file.content.contains("access_token"));
        }
    }
    let file = bus
        .workspace_bundle_export_with_options(ws.clone(), Default::default())
        .await
        .unwrap();
    assert!(!file.content.contains("sentinel-"));
    let copy = bus
        .workspace_bundle_import_with_options(file.content, "Copy".into(), Default::default())
        .await
        .unwrap();
    let restored = bus.list_saved_api_requests(copy.id).await.unwrap();
    assert_eq!(restored[0].pre_request_script.as_deref(), Some(pre));
    assert_eq!(restored[0].post_response_script.as_deref(), Some(post));
    assert_eq!(
        bus.list_saved_api_requests(ws).await.unwrap()[0].name,
        saved.name
    );
}
