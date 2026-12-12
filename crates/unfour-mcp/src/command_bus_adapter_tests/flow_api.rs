use super::*;

#[test]
fn flow_mcp_preflight_and_history_use_the_shared_execution_context() {
    use std::io::{BufRead, BufReader, Write};
    let (adapter, registry, ws) = setup();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/test", listener.local_addr().unwrap());
    let marker = "private-workflow-marker";
    let api = adapter.save_api_request(serde_json::from_value(json!({
        "workspaceId":ws,"name":"Flow echo","url":url,"method":"POST","headers":[],"query":[],"bodyKind":"none"
    })).unwrap()).unwrap();
    let mut draft = definition(&ws);
    draft.steps = serde_json::from_value(json!([
        {"id":"send","name":"Send","kind":"action","timeoutMs":5000,
         "action":{"capability":"api","resourceId":api.id,"arguments":{
             "headersPatch":[{"key":"X-Workflow-ID","value":{"$ref":"/inputs/value"},"enabled":true}]
         }}},
        {"id":"later","name":"Later","kind":"action","timeoutMs":5000,
         "action":{"capability":"api","resourceId":api.id,"arguments":{"body":"{{MISSING}}"}}}
    ])).unwrap();
    let mut saved = success(&registry, "save", json!({"definition":draft}))["flow"].clone();
    let start = |flow: &Value| {
        let mut args = json!({"flowId":flow["id"],"inputs":{"value":marker}});
        args["confirmationText"] = json!(confirmation(&registry, args.clone()));
        args["confirm"] = json!(true);
        success(&registry, "run", args)["run"].clone()
    };
    let blocked = start(&saved);
    assert_eq!(blocked["status"], "validationFailed");
    assert!(!blocked.to_string().contains(marker));
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
    listener.set_nonblocking(false).unwrap();

    saved["steps"].as_array_mut().unwrap().pop();
    let updated = success(&registry, "save", json!({"definition":saved}))["flow"].clone();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(std::time::Duration::from_secs(3)))
            .unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut request = String::new();
        while !request.ends_with("\r\n\r\n") {
            assert!(reader.read_line(&mut request).unwrap() > 0);
        }
        assert!(request.contains(marker));
        let body = json!({"echo":marker,"ordinary":"visible"}).to_string();
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
    });
    let run = start(&updated);
    let finished = finished_run(&registry, run["id"].as_str().unwrap());
    assert_eq!(finished["status"], "succeeded");
    server.join().unwrap();
    let id = &finished["steps"][0]["output"]["historyId"];
    let history = registry
        .call(
            "unfour.api.get_history",
            json!({"historyId":id,"workspaceId":ws}),
        )
        .unwrap();
    assert_ne!(history["isError"], true);
    assert!(
        history["structuredContent"]["history"]["responseBodyPreview"]
            .to_string()
            .contains("visible")
    );
    for response in [run, finished, history] {
        assert!(!response.to_string().contains(marker));
    }
}
