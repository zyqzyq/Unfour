use super::*;

#[tokio::test]
async fn flow_api_secrets_reach_the_wire_but_neither_history_nor_activity() {
    for schema in [true, false] {
        let bus = test_bus().await;
        let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
        let marker = "custom+code/with space=42";
        let encoded = "custom%2Bcode%2Fwith+space%3D42";
        let (url, rx) = spawn_api_test_server_with_body(move |_| {
            json!({"echo":marker, "encoded":encoded, "ordinary":"visible"}).to_string()
        });
        let saved = bus
            .save_api_request(api_script_test_input(ws.clone(), url))
            .await
            .unwrap();
        let mut draft = definition(
            &ws,
            json!([action(
                "emit",
                "api",
                &saved.id,
                json!({
                    "headersPatch":[{"enabled":true,"key":"X-Deploy-Code","value":{"$ref":"/inputs/value/code"}}],
                    "queryPatch":[{"enabled":true,"key":"release","value":"${/inputs/value/code}"}]
                })
            )]),
        );
        draft.inputs[0].secret = schema;
        let flow = bus.save_flow(draft).await.unwrap();
        let mut input = request(&ws, &flow.id);
        input.inputs = json!({"value":{"code":marker}});
        if !schema {
            input.secret_input_names.push("value".to_owned());
        }
        let started = bus
            .run_flow_at_revision(input, Some(flow.revision))
            .await
            .unwrap();
        let run = finished(&bus, &started).await;
        assert_eq!(run.status, FlowRunStatus::Succeeded, "{:?}", run.error);
        let wire = rx.recv_timeout(Duration::from_secs(1)).unwrap();
        assert!(wire.contains(marker));
        assert!(wire.contains(encoded));
        let record: String = sqlx::query_scalar("SELECT run_json FROM flow_runs WHERE id=?")
            .bind(&run.id)
            .fetch_one(bus.db.pool())
            .await
            .unwrap();
        let history_id = run.steps[0].output.as_ref().unwrap()["historyId"]
            .as_str()
            .unwrap();
        let (headers, query, echo): (String, String, String) = sqlx::query_as(
            "SELECT request_headers_json, request_query_json, response_body_preview
             FROM api_history WHERE id=? AND workspace_id=?",
        )
        .bind(history_id)
        .bind(&ws)
        .fetch_one(bus.db.pool())
        .await
        .unwrap();
        let detail = bus
            .api_history_detail(ws.clone(), history_id.into())
            .await
            .unwrap();
        let detail = serde_json::to_string(&detail).unwrap();
        let events: Vec<String> = sqlx::query_scalar(
            "SELECT details_json FROM activity_events WHERE workspace_id=? AND target=? AND action='api.send_request'"
        ).bind(&ws).bind(history_id).fetch_all(bus.db.pool()).await.unwrap();
        assert_eq!(events.len(), 1);
        let activity: Value = serde_json::from_str(&events[0]).unwrap();
        assert_eq!(activity["status"], 200);
        assert_eq!(activity["flowRunId"], run.id);
        assert_eq!(activity["flowStepId"], "emit");
        assert!(echo.contains("visible"));
        assert!(detail.contains("visible"));
        for text in [&record, &headers, &query, &echo, &detail, &events[0]] {
            assert!(!text.contains(marker));
            assert!(!text.contains(encoded));
        }
    }
}

#[tokio::test]
async fn flow_api_activity_failure_preserves_the_confirmed_result() {
    let bus = test_bus().await;
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let (url, rx) = spawn_api_test_server();
    let saved = bus
        .save_api_request(api_script_test_input(ws.clone(), url))
        .await
        .unwrap();
    let flow = bus
        .save_flow(definition(
            &ws,
            json!([action("emit", "api", &saved.id, json!({}))]),
        ))
        .await
        .unwrap();
    sqlx::query(
        "CREATE TRIGGER fail_flow_activity BEFORE INSERT ON activity_events
        WHEN NEW.action = 'api.send_request' BEGIN SELECT RAISE(FAIL, 'activity unavailable'); END",
    )
    .execute(bus.db.pool())
    .await
    .unwrap();
    let started = bus.run_flow(request(&ws, &flow.id)).await.unwrap();
    let run = finished(&bus, &started).await;
    assert_eq!(run.status, FlowRunStatus::Succeeded);
    assert_eq!(rx.try_iter().count(), 1);
    let output = run.steps[0].output.as_ref().unwrap();
    assert_eq!(output["warnings"], json!(["ACTIVITY_RECORD_FAILED"]));
    assert_eq!(output["status"], 200);
}

#[tokio::test]
async fn flow_api_uses_the_prepared_environment_even_after_a_wait() {
    let bus = test_bus().await;
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let env = bus
        .workspace_environment_create(ws.clone(), "selected".into())
        .await
        .unwrap();
    let (url, rx) = spawn_api_test_server();
    let update = |value: &'static str| {
        bus.workspace_environment_update(
            ws.clone(),
            env.id.clone(),
            env.name.clone(),
            vec![
                serde_json::from_value(json!({"key":"TARGET","value":value,"isSecret":true}))
                    .unwrap(),
            ],
        )
    };
    update("original-route").await.unwrap();
    let saved = bus
        .save_api_request(api_script_test_input(
            ws.clone(),
            format!("{url}/{{{{TARGET}}}}"),
        ))
        .await
        .unwrap();
    let flow = bus
        .save_flow(definition(
            &ws,
            json!([
                {"id":"delay","name":"delay","kind":"wait","durationMs":350,"timeoutMs":5000},
                action("emit","api",&saved.id, json!({}))
            ]),
        ))
        .await
        .unwrap();
    let mut input = request(&ws, &flow.id);
    input.environment_id = Some(env.id.clone());
    let started = bus
        .run_flow_at_revision(input, Some(flow.revision))
        .await
        .unwrap();
    assert_eq!(started.status, FlowRunStatus::Running);
    assert!(!serde_json::to_string(&started)
        .unwrap()
        .contains("original-route"));
    update("changed-route").await.unwrap();
    let run = finished(&bus, &started).await;
    assert_eq!(run.status, FlowRunStatus::Succeeded, "{:?}", run.error);
    let wire = rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(wire.contains("/echo/original-route"));
    assert!(!serde_json::to_string(&run)
        .unwrap()
        .contains("original-route"));
}

#[tokio::test]
async fn flow_api_missing_static_variable_stops_before_an_earlier_post() {
    let bus = test_bus().await;
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let mut first = api_script_test_input(ws.clone(), url.clone());
    first.method = "POST".into();
    let first = bus.save_api_request(first).await.unwrap();
    let second = bus
        .save_api_request(api_script_test_input(
            ws.clone(),
            format!("{url}/{{{{MISSING}}}}"),
        ))
        .await
        .unwrap();
    let flow = bus
        .save_flow(definition(
            &ws,
            json!([
                action("first", "api", &first.id, json!({})),
                action("second", "api", &second.id, json!({}))
            ]),
        ))
        .await
        .unwrap();
    let mut input = request(&ws, &flow.id);
    input.initiator = FlowInitiator::Mcp;
    let started = bus
        .run_flow_at_revision(input, Some(flow.revision))
        .await
        .unwrap();
    assert_eq!(started.status, FlowRunStatus::ValidationFailed);
    assert!(started.steps.iter().all(|step| step.attempts.is_empty()));
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[tokio::test]
async fn flow_api_preflight_checks_only_static_variables_after_overrides() {
    let bus = test_bus().await;
    let ws = bus.list_workspaces().await.unwrap().active_workspace_id;
    let input = request(&ws, "unused");
    let executor = bus.flow_executor(&input).await.unwrap();
    let mut saved = api_script_test_input(ws, "http://127.0.0.1:1/{{MISSING}}".into());
    saved.headers =
        serde_json::from_value(json!([{"key":"X-Mode","value":"{{MISSING}}","enabled":true}]))
            .unwrap();
    saved.query = serde_json::from_value(json!([
        {"key":"tag","value":"kept","enabled":true},
        {"key":"tag","value":"{{MISSING}}","enabled":true}
    ]))
    .unwrap();
    let saved = bus.save_api_request(saved).await.unwrap();
    let mut api = FlowAction {
        capability: FlowCapability::Api,
        resource_id: saved.id,
        connection_id: None,
        arguments: json!({
            "url": "http://127.0.0.1:1/{{${/inputs/value}}}",
            "headersPatch":[{"key":"x-mode","value":{"$ref":"/inputs/value"},"enabled":true}],
            "queryPatch":[{"key":"tag","value":"{{MISSING}}","enabled":false,"occurrence":1}]
        }),
    };
    executor.prepare(&api, &input, false).await.unwrap();
    api.arguments["queryPatch"][0]["occurrence"] = json!(0);
    assert!(executor.prepare(&api, &input, false).await.is_err());
    api.arguments = json!({"url":{"$ref":"/inputs/value"}, "headers":[], "queryPatch":{"$ref":"/inputs/value"}});
    executor.prepare(&api, &input, false).await.unwrap();
    api.arguments["body"] = json!("{{${/inputs/value}}} ${/inputs/value} {{MISSING}}");
    assert!(executor.prepare(&api, &input, false).await.is_err());
    api.arguments["body"] = Value::Null;
    api.arguments["headers"] = json!([{"key":"X-Mode","value":"{{MISSING}}","enabled":false}]);
    assert!(executor.prepare(&api, &input, false).await.is_err());
}
