use super::super::{build_url, AppError};
use super::{execution::request, support::service};
use serde_json::json;
use unfour_core::models::OpenApiTargetSource as Source;

#[tokio::test]
async fn openapi_preview_and_saved_urls_use_the_same_most_specific_server() {
    let service = service().await;
    let document = r#"
openapi: 3.0.3
info: { title: Orders, version: "1" }
servers: [{url: "https://prod.example.test/api/"}]
security: [{ bearerAuth: [] }]
paths:
  /:
    get: { operationId: root, x-unfour-pre-request-script: "pm.request.url += '/api'" }
  /orders/{id}:
    servers:
      - {url: "https://test.example.test:8443/v2/"}
      - {url: "https://alt.example.test"}
    parameters:
      - { name: id, in: path, required: true, example: 1001 }
    get: { operationId: read }
    post:
      operationId: update
      security: []
      servers: [{url: "https://write.example.test"}]
    delete:
      operationId: remove
      servers: [{url: "https://delete.example.test"}]
      x-unfour-original-url: "https://user:SECRET@original.example.test/orders/42?token=SECRET"
"#;
    let preview = service
        .preview_collection_import("workspace-a".into(), document)
        .await
        .unwrap();
    assert_eq!(preview.targets.len(), 4);
    assert!(!serde_json::to_string(&preview).unwrap().contains("SECRET"));
    let target = |source| {
        preview
            .targets
            .iter()
            .find(|target| target.source == source)
            .unwrap()
    };
    let read = target(Source::Path);
    assert_eq!(read.method, "GET");
    assert_eq!(
        read.origin.as_deref(),
        Some("https://test.example.test:8443")
    );
    assert_eq!(read.server_count, 2);
    assert_eq!(read.path_parameters, ["id"]);
    assert!(read.review_auth);
    assert!(!target(Source::Operation).review_auth);
    assert!(!target(Source::Operation).review_scripts);
    assert!(target(Source::Root).review_scripts);
    assert_eq!(
        target(Source::Operation).origin.as_deref(),
        Some("https://write.example.test")
    );
    assert_eq!(
        target(Source::Root).origin.as_deref(),
        Some("https://prod.example.test")
    );
    assert_eq!(
        target(Source::Original).origin.as_deref(),
        Some("https://original.example.test")
    );
    assert!(target(Source::Original).path_parameters.is_empty());
    service
        .import_collection_openapi("workspace-a".into(), document.into())
        .await
        .unwrap();
    let saved = service
        .list_saved_requests("workspace-a".into())
        .await
        .unwrap();
    let url = |name| {
        saved
            .iter()
            .find(|request| request.name == name)
            .unwrap()
            .url
            .as_str()
    };
    assert_eq!(url("read"), "https://test.example.test:8443/v2/orders/{id}");
    assert_eq!(url("update"), "https://write.example.test/orders/{id}");
    assert_eq!(url("root"), "https://prod.example.test/api/");
    assert_eq!(
        url("remove"),
        "https://user:SECRET@original.example.test/orders/42?token=SECRET"
    );
}

#[tokio::test]
async fn incomplete_or_relative_targets_remain_editable_and_never_inherit_production() {
    let service = service().await;
    let document = json!({
        "openapi":"3.1.0", "info":{"title":"Partial"},
        "servers":[{"url":"https://prod.example.test"}],
        "paths":{
            "/a":{"servers":[], "get":{}},
            "/b":{"get":{"servers":[{"url":"/v1"}]}},
            "/c":{"servers":[{"url":"https://{tenant}.example.test"}], "get":{}},
            "/d":{"servers":[{"url":"https://test.example.test/v{version}"}], "get":{}},
            "/e":{"get":{"servers":null,"x-unfour-original-url":"{{baseUrl}}/orders/{order+id}"}}
        }
    })
    .to_string();
    let preview = service
        .preview_collection_import("workspace-a".into(), &document)
        .await
        .unwrap();
    for target in &preview.targets {
        if target.path == "/e" {
            assert_eq!(target.source, Source::Original);
            assert_eq!(target.path_parameters, ["order+id"]);
        }
        if target.path == "/d" {
            assert_eq!(target.origin.as_deref(), Some("https://test.example.test"));
            assert_eq!(target.path_parameters, ["version"]);
        } else {
            assert!(target.origin.is_none());
        }
    }
    service
        .import_collection_openapi("workspace-a".into(), document)
        .await
        .unwrap();
    let saved = service
        .list_saved_requests("workspace-a".into())
        .await
        .unwrap();
    for url in [
        "/a",
        "/v1/b",
        "https://{tenant}.example.test/c",
        "https://test.example.test/v{version}/d",
        "{{baseUrl}}/orders/{order+id}",
    ] {
        assert!(saved.iter().any(|request| request.url == url));
        assert!(build_url(url, &[]).is_err());
    }
}

#[tokio::test]
async fn invalid_explicit_overrides_fail_preview_and_import_without_any_writes() {
    let service = service().await;
    for path in [
        json!({"servers":null, "get":{}}),
        json!({"servers":[{}, {"url":"https://other.example.test"}], "get":{}}),
        json!({"get":{"servers":[{"url":" "}]}}),
        json!({"get":{"servers":[{"url":"https:///"}]}}),
        json!({"get":{"x-unfour-original-url":""}}),
        json!({"get":{"x-unfour-original-url":"https:///orders"}}),
    ] {
        let document = json!({
            "openapi":"3.0.3", "info":{"title":"Broken"},
            "servers":[{"url":"https://prod.example.test"}],
            "paths":{"/good":{"get":{}}, "/invalid":path}
        })
        .to_string();
        assert!(service
            .preview_collection_import("workspace-a".into(), &document)
            .await
            .is_err());
        assert!(service
            .import_collection_openapi("workspace-a".into(), document)
            .await
            .is_err());
    }
    assert!(service
        .list_saved_requests("workspace-a".into())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn unresolved_path_parameters_stop_before_connecting_without_blocking_literal_braces() {
    let service = service().await;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let url = format!("{base}/orders/{{order-id}}.json");
    let error = service.send(request(&url, Some(500))).await.unwrap_err();
    assert!(matches!(error, AppError::Validation(code) if code == "API_URL_PARAMETER_UNRESOLVED"));
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );

    for url in [
        "https://{tenant}.example.test",
        "https://{{missing}}.example.test",
        "https:///orders",
        "https://example.test/{order+id}",
        "https://example.test/{order:id}",
    ] {
        assert!(build_url(url, &[]).is_err(), "{url}");
    }
    for path in [
        "/orders/1001",
        "/%7Bid%7D",
        "/{{workspaceVar}}",
        "/orders?filter={id}#other",
        "/{\"id\":1}",
    ] {
        assert!(build_url(&format!("{base}{path}"), &[]).is_ok(), "{path}");
    }
}

#[tokio::test]
async fn send_validation_does_not_drop_preexisting_normalized_history() {
    use super::openapi_history::{exported, input, insert_history};
    let service = service().await;
    let collection = service
        .create_collection("workspace-a".into(), "Examples".into())
        .await
        .unwrap();
    let mut input = input(&collection.id, false);
    input.url = "https://example.test/orders/{id}".into();
    input.body_kind = "text".into();
    service.save_request(input.clone()).await.unwrap();
    input.url = "https://example.test/orders/%7Bid%7D".into();
    insert_history(&service, &input, "matching", false).await;
    let document = exported(&service, &collection.id).await;
    assert_eq!(
        document["paths"]["/orders/{id}"]["post"]["responses"]["201"]["x-unfour-history-id"],
        "matching",
    );
}
