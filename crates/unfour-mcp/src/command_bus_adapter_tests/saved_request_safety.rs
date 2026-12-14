use super::*;
use crate::tools::ToolRegistry;
use serde_json::{json, Value};

fn check(result: &Value) {
    assert_eq!(result["isError"], false, "{result}");
    for field in ["content", "structuredContent"] {
        assert!(!result[field].is_null());
        assert!(
            !result[field].to_string().contains("sentinel-"),
            "{field}: {result}"
        );
    }
}

#[test]
fn outbound_safety_saved_request_all_channels() {
    let adapter = LocalCommandBusAdapter::ephemeral().unwrap();
    let tools = ToolRegistry::with_command_bus(adapter.clone());
    for (kind, body) in [
        (
            "form-urlencoded",
            r#"[{"key":"password","value":"sentinel-form","enabled":false},{"key":"page","value":"normal","enabled":true}]"#,
        ),
        ("form-urlencoded", "password=sentinel-form&page=normal"),
        (
            "multipart-form-data",
            r#"[{"id":"part","type":"text","key":"client_secret","value":"sentinel-text","enabled":true},{"id":"part2","type":"text","key":"page","value":"normal","enabled":true}]"#,
        ),
        (
            "json",
            r#"{"password":"sentinel-json","max_tokens":250,"page":"normal"}"#,
        ),
    ] {
        let create = json!({
            "name":"Probe","method":"POST","url":"https://user:sentinel-pass@example.invalid/?%74oken=sentinel-query&auth=sentinel-auth&X-Amz-Signature=sentinel-signature&page=1",
            "auth":{"type":"api-key","addTo":"header","key":"X-Example","value":"sentinel-auth"},
            "headers":{"x-example":"sentinel-custom","Authorization":"Bearer sentinel-header"},
            "bodyKind":kind,"body":body
        });
        let created = tools.call("unfour.api.create_request", create).unwrap();
        check(&created);
        let id = &created["structuredContent"]["request"]["id"];
        let detail = tools
            .call("unfour.api.get_request", json!({"requestId":id}))
            .unwrap();
        check(&detail);
        let no_body = tools
            .call(
                "unfour.api.get_request",
                json!({"requestId":id,"includeBody":false}),
            )
            .unwrap();
        check(&no_body);
        assert_eq!(no_body["structuredContent"]["request"]["bodyPreview"], "");
        let preview = detail["structuredContent"]["request"]["bodyPreview"]
            .as_str()
            .unwrap();
        assert!(preview.contains("normal"));
        if kind == "json" {
            assert_eq!(
                serde_json::from_str::<Value>(preview).unwrap()["max_tokens"],
                250
            );
        }
        let update = json!({
            "requestId":id,"auth":{"type":"api-key","addTo":"query","key":"accessCode","value":"sentinel-key"},
            "url":format!("https://example.invalid/?accessCode=sentinel-url{}","a".repeat(220)),
            "query":{"accessCode":"sentinel-row"},"headers":{"plain":"normal"}
        });
        let updated = tools.call("unfour.api.update_request", update).unwrap();
        check(&updated);
        check(&tools.call("unfour.api.list_requests", json!({})).unwrap());
        check(
            &tools
                .call("unfour.api.get_request", json!({"requestId":id}))
                .unwrap(),
        );
        let ReadCommandResult::ApiRequest(result) = adapter
            .execute_read(ReadCommand::ApiGetRequest {
                request_id: id.as_str().unwrap().into(),
            })
            .unwrap()
        else {
            panic!()
        };
        assert_eq!(result.request.body.as_deref(), Some(body));
        assert!(result.request.url.contains("sentinel-url"));
    }
}
