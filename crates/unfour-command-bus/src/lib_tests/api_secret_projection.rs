use super::*;

#[derive(Clone, Default)]
struct CapturedDiagnostics(std::sync::Arc<std::sync::Mutex<String>>);

impl CapturedDiagnostics {
    fn install(&self) -> (tracing::subscriber::DefaultGuard, tracing::Dispatch) {
        // With only one registered dispatch, tracing caches the interest of
        // whichever thread hits a callsite first. Keep the silent dispatcher
        // registered too, so tracing checks the current thread on every hit.
        let silent = tracing::Dispatch::new(tracing::subscriber::NoSubscriber::new());
        (tracing::subscriber::set_default(self.clone()), silent)
    }
}

impl tracing::field::Visit for CapturedDiagnostics {
    fn record_debug(&mut self, _: &tracing::field::Field, value: &dyn std::fmt::Debug) {
        use std::fmt::Write;
        write!(self.0.lock().unwrap(), "{value:?}\n").unwrap();
    }
}

impl tracing::Subscriber for CapturedDiagnostics {
    fn enabled(&self, _: &tracing::Metadata<'_>) -> bool {
        true
    }
    fn new_span(&self, _: &tracing::span::Attributes<'_>) -> tracing::span::Id {
        tracing::span::Id::from_u64(1)
    }
    fn record(&self, _: &tracing::span::Id, values: &tracing::span::Record<'_>) {
        values.record(&mut self.clone());
    }
    fn record_follows_from(&self, _: &tracing::span::Id, _: &tracing::span::Id) {}
    fn event(&self, event: &tracing::Event<'_>) {
        event.record(&mut self.clone());
    }
    fn enter(&self, _: &tracing::span::Id) {}
    fn exit(&self, _: &tracing::span::Id) {}
}

#[test]
fn diagnostics_capture_is_local_even_when_another_thread_registers_the_event_first() {
    fn emit(marker: &str) {
        tracing::info!(event = marker);
    }

    let diagnostics = CapturedDiagnostics::default();
    let _subscriber = diagnostics.install();
    std::thread::spawn(|| emit("unrelated-thread"))
        .join()
        .unwrap();
    emit("local-test");
    let logs = diagnostics.0.lock().unwrap();
    assert!(logs.contains("local-test"));
    assert!(!logs.contains("unrelated-thread"));
}

fn variable(key: &str, value: &str, secret: bool, enabled: bool) -> WorkspaceVariableInput {
    WorkspaceVariableInput {
        id: None,
        key: key.into(),
        value: value.into(),
        is_secret: secret,
        is_enabled: enabled,
        description: None,
        sort_order: 0,
    }
}

#[tokio::test]
async fn secret_projection_scripted_method_validation_keeps_errors_safe() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let sentinel = format!("mcp-method-{}", unfour_core::id::new_id());
    let environment = bus
        .workspace_environment_create(workspace.clone(), "Method".into())
        .await
        .unwrap();
    bus.workspace_environment_variable_create(
        workspace.clone(),
        environment.id.clone(),
        variable("ordinary", &sentinel, true, true),
    )
    .await
    .unwrap();
    let mut input = api_script_test_input(workspace, "http://127.0.0.1:1/".into());
    input.pre_request_script =
        Some("pm.request.method = pm.environment.get('ordinary') + ' invalid';".into());
    let result = bus
        .send_api_request_with_scripts_in_environment(input, Some(environment.id))
        .await
        .unwrap();
    assert!(result.response.is_none());
    assert!(result
        .http_error
        .as_ref()
        .unwrap()
        .contains("invalid HTTP method"));
    assert!(
        !serde_json::to_string(&result).unwrap().contains(&sentinel),
        "secret method leaked through validation error"
    );
}

#[tokio::test]
async fn secret_projection_scripted_method_is_hidden_in_history_and_activity() {
    check_secret_method(
        "pm.request.method = pm.environment.get('ordinary');",
        Source::Environment,
    )
    .await;
}

#[tokio::test]
async fn secret_projection_keeps_redacting_a_secret_replaced_before_send() {
    check_secret_method(
        "pm.request.method = pm.environment.get('ordinary'); pm.environment.set('ordinary', 'replacement');",
        Source::Environment,
    )
    .await;
}

#[tokio::test]
async fn secret_projection_keeps_redacting_a_method_trimmed_by_the_client() {
    check_secret_method(
        "pm.request.method = pm.environment.get('ordinary'); pm.environment.unset('ordinary');",
        Source::PaddedEnvironment,
    )
    .await;
}

#[tokio::test]
async fn secret_projection_keeps_redacting_a_temporary_value_removed_before_send() {
    check_secret_method(
        "pm.request.method = pm.variables.get('ordinary'); pm.variables.unset('ordinary');",
        Source::Temporary,
    )
    .await;
}

enum Source {
    Environment,
    PaddedEnvironment,
    Temporary,
}

async fn check_secret_method(script: &str, source: Source) {
    let diagnostics = CapturedDiagnostics::default();
    let _subscriber = diagnostics.install();
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let sentinel = format!("MCP-METHOD-{}", unfour_core::id::new_id()).to_uppercase();
    let environment = bus
        .workspace_environment_create(workspace.clone(), "Method".into())
        .await
        .unwrap();
    let (url, receiver) = spawn_api_test_server();
    let mut input = api_script_test_input(workspace.clone(), url);
    if matches!(source, Source::Temporary) {
        input.temporary_variables.push(KeyValue {
            key: "ordinary".into(),
            value: sentinel.clone(),
            enabled: true,
        });
    } else {
        let value = if matches!(source, Source::PaddedEnvironment) {
            format!(" {sentinel} ")
        } else {
            sentinel.clone()
        };
        bus.workspace_environment_variable_create(
            workspace.clone(),
            environment.id.clone(),
            variable("ordinary", &value, true, true),
        )
        .await
        .unwrap();
    }
    input.pre_request_script = Some(script.into());
    input.post_response_script = Some("console.log('after', pm.request.method);".into());
    let result = bus
        .send_api_request_with_scripts_in_environment(input, Some(environment.id))
        .await
        .unwrap();
    let wire = receiver
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap();
    assert!(wire.starts_with(&sentinel));
    let post = serde_json::to_string(&result.post_response.console).unwrap();
    assert!(post.contains("after"));
    assert!(!post.contains(&sentinel));
    let response = result.response.unwrap();
    let history = bus
        .api_history_detail(workspace.clone(), response.history_id)
        .await
        .unwrap();
    let activity: Vec<String> =
        sqlx::query_scalar("SELECT details_json FROM activity_events WHERE workspace_id=?")
            .bind(&workspace)
            .fetch_all(bus.db.pool())
            .await
            .unwrap();
    let observable =
        serde_json::to_string(&(response.request_snapshot, history, activity)).unwrap();
    assert!(
        !observable.contains(&sentinel),
        "secret method leaked through snapshot/history/activity"
    );
    let logs = diagnostics.0.lock().unwrap();
    assert!(logs.contains("api_request_completed"));
    assert!(
        !logs.contains(&sentinel),
        "secret method leaked through diagnostics"
    );
}

#[tokio::test]
async fn normalized_secret_path_survives_execution_only() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    bus.workspace_variable_create(
        workspace.clone(),
        variable("segment", "opaque+path value=@here", true, true),
    )
    .await
    .unwrap();
    let (url, receiver) = spawn_api_test_server_with_body(|_| {
        r#"{"copy":"opaque+path%20value=@here","plain":"visible-field"}"#.into()
    });
    let input = api_script_test_input(workspace.clone(), url + "/{{segment}}/after");
    let response = bus.send_api_request(input).await.unwrap();
    let wire = receiver
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap();
    assert!(wire.contains("/echo/opaque+path%20value=@here/after"));
    assert!(response.body.contains("opaque+path%20value=@here"));
    let history = bus
        .api_history_detail(workspace, response.history_id.clone())
        .await
        .unwrap();
    let projected = serde_json::to_string(&(
        history,
        response.clone().into_diagnostic_projection(),
        response.request_snapshot,
    ))
    .unwrap();
    assert!(!projected.contains("opaque+path"));
    assert!(projected.contains("visible-field"));
}

#[tokio::test]
async fn secret_projection_preserves_classification_when_scripts_copy_credentials() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let environment = bus
        .workspace_environment_create(workspace.clone(), "Script".into())
        .await
        .unwrap();
    let marker = "local-script-copy-canary";
    let header = "workspace-script-copy-canary";
    bus.workspace_variable_create(workspace.clone(), variable("shared", header, true, true))
        .await
        .unwrap();
    for item in [
        variable("source", marker, true, true),
        variable("before", "old", false, true),
        // An older client stored the same response value under an ordinary key.
        variable("renewed", "response-script-copy-canary", false, true),
        variable("unrelated", "https://example.test/v2", false, true),
    ] {
        bus.workspace_environment_variable_create(workspace.clone(), environment.id.clone(), item)
            .await
            .unwrap();
    }
    let (url, _receiver) = spawn_api_test_server_with_body(|_| {
        r#"{"data":[{"access_token":"response-script-copy-canary","token_count":3,"api_key":"v2"}]}"#.into()
    });
    let mut input = api_script_test_input(workspace.clone(), url);
    input.temporary_variables.push(KeyValue {
        key: "page".into(),
        value: "1".into(),
        enabled: true,
    });
    input.headers.push(KeyValue {
        key: "X-Note".into(),
        value: "{{shared}}".into(),
        enabled: true,
    });
    input.pre_request_script = Some(
        r#"
        pm.environment.set('before', pm.environment.get('source'));
        pm.environment.unset('source');
        pm.environment.set('visible', 'public-value');
        pm.environment.set('base', 'https://example.test/v1');
    "#
        .into(),
    );
    input.post_response_script = Some(
        r#"
        pm.environment.set('after', pm.environment.get('before'));
        pm.environment.set('fromHeader', pm.request.headers.get('X-Note'));
        pm.environment.set('visibleAfter', pm.environment.get('visible'));
        pm.environment.set('baseAfter', pm.environment.get('base'));
        pm.environment.set('session', 'Bearer ' + pm.response.json().data[0].access_token);
        pm.environment.set('renewed', pm.response.json().data[0].access_token);
        pm.environment.set('count', String(pm.response.json().data[0].token_count));
    "#
        .into(),
    );
    let result = bus
        .send_api_request_with_scripts_in_environment(input, Some(environment.id.clone()))
        .await
        .unwrap();
    assert!(result
        .response
        .unwrap()
        .body
        .contains("response-script-copy-canary"));
    let active = bus
        .workspace_environments_list(workspace.clone())
        .await
        .unwrap()
        .into_iter()
        .find(|row| row.id == environment.id)
        .unwrap();
    for (name, value) in [
        ("before", marker),
        ("after", marker),
        ("fromHeader", header),
        ("session", "Bearer response-script-copy-canary"),
        ("renewed", "response-script-copy-canary"),
    ] {
        let stored = active.variables.iter().find(|row| row.key == name).unwrap();
        assert_eq!(stored.value, value);
        assert!(stored.is_secret, "{name}");
        use unfour_core::domain::{
            DomainEntityKey, DomainEntityType, DomainSnapshot, SnapshotVariableValue,
        };
        let key = DomainEntityKey::new(
            DomainEntityType::WorkspaceEnvironmentVariable,
            &workspace,
            &stored.id,
        );
        let DomainSnapshot::WorkspaceEnvironmentVariable(outbound) =
            bus.read_domain_snapshot(&key).await.unwrap()
        else {
            panic!("missing Cloud Sync snapshot");
        };
        assert_eq!(outbound.value, SnapshotVariableValue::SecretRedacted);
    }
    assert!(active
        .variables
        .iter()
        .any(|v| v.key == "count" && !v.is_secret));
    let exported = bus
        .workspace_environment_export(workspace, environment.id, "unfour".into())
        .await
        .unwrap();
    assert_eq!(exported.content.matches("public-value").count(), 2);
    assert!(exported.content.contains("https://example.test/v2"));
    assert_eq!(
        exported.content.matches("https://example.test/v1").count(),
        2
    );
    assert!(
        !exported.content.contains("script-copy-canary"),
        "script copy leaked in environment export"
    );
}

#[tokio::test]
async fn script_credential_bindings_survive_composite_headers_and_source_removal() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let env = bus
        .workspace_environment_create(workspace.clone(), "Login".into())
        .await
        .unwrap();
    let sid = "login-1-canary";
    bus.workspace_environment_variables_replace(
        workspace.clone(),
        env.id.clone(),
        vec![
            variable(
                "login",
                r#"{"sid":"login-1-canary","sessions":[{"id":"direct-1-canary"}],"page":1}"#,
                true,
                true,
            ),
            // An older version saved this same session ID without the flag.
            variable("cache", sid, false, true),
        ],
    )
    .await
    .unwrap();
    let (url, receiver) = spawn_api_test_server();
    let mut input = api_script_test_input(workspace.clone(), url);
    input.headers = vec![
        KeyValue {
            key: "Cookie".into(),
            value: "v=1; sid={{ part }}".into(),
            enabled: true,
        },
        KeyValue {
            key: "X-Page".into(),
            value: "{{page}}".into(),
            enabled: true,
        },
        KeyValue {
            key: "Authorization".into(),
            value: "Bearer {{page}}".into(),
            enabled: false,
        },
    ];
    input.pre_request_script = Some(
        r#"
        const login = JSON.parse(pm.environment.get('login'));
        pm.variables.set('part', login.sid);
        pm.variables.set('second', login.sessions[0].id);
        pm.variables.set('page', login.page);
        pm.environment.unset('login');
        pm.environment.set('before', pm.variables.get('part'));
        pm.variables.set('extra', 'another-1-canary');
        pm.request.headers.upsert({key: 'X-API-Key', value: 'prefix-{{extra}}'});
        pm.request.headers.upsert({key: 'X-Auth', value: 'session=' + pm.variables.get('second')});
    "#
        .into(),
    );
    input.post_response_script = Some(
        r#"
        pm.environment.set('cache', pm.variables.get('part'));
        pm.environment.set('alias', 'wrapped-' + pm.variables.get('extra'));
        pm.environment.set('other', pm.variables.get('second'));
        pm.environment.set('page', pm.variables.get('page'));
        pm.environment.set('base', 'https://example.test/v1');
    "#
        .into(),
    );
    let result = bus
        .send_api_request_with_scripts_in_environment(input, Some(env.id.clone()))
        .await
        .unwrap();
    assert_eq!(result.post_response.status, ScriptExecutionStatus::Success);
    let wire = receiver
        .recv_timeout(std::time::Duration::from_secs(2))
        .unwrap();
    assert!(wire.contains("v=1; sid=login-1-canary"));
    assert!(wire.contains("prefix-another-1-canary"));
    assert!(wire.contains("session=direct-1-canary"));
    let active = bus
        .workspace_environments_list(workspace.clone())
        .await
        .unwrap()
        .into_iter()
        .find(|row| row.id == env.id)
        .unwrap();
    for (key, value, secret) in [
        ("cache", sid, true),
        ("before", sid, true),
        ("alias", "wrapped-another-1-canary", true),
        ("other", "direct-1-canary", true),
        ("page", "1", false),
        ("base", "https://example.test/v1", false),
    ] {
        let row = active.variables.iter().find(|row| row.key == key).unwrap();
        assert_eq!(row.value, value);
        assert_eq!(row.is_secret, secret, "{key}");
    }
    let exported = bus
        .workspace_environment_export(workspace, env.id, "unfour".into())
        .await
        .unwrap();
    assert!(!exported.content.contains("canary"));
    assert!(exported.content.contains("https://example.test/v1"));
}

#[tokio::test]
async fn secret_projection_multipart_errors_hide_resolved_field_names() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let sentinel = format!("mcp-field-{}", unfour_core::id::new_id());
    bus.workspace_variable_create(
        workspace.clone(),
        variable("ordinary", &sentinel, true, true),
    )
    .await
    .unwrap();
    let mut input = api_script_test_input(workspace.clone(), "http://127.0.0.1:1/".into());
    input.method = "POST".into();
    input.body_kind = "multipart-form-data".into();
    input.body =
        Some(r#"[{"id":"file","enabled":true,"key":"{{ordinary}}","type":"file"}]"#.into());
    let direct = bus.send_api_request(input.clone()).await.unwrap_err();
    let saved = bus.save_api_request(input).await.unwrap();
    let scripted = bus
        .execute_saved_api_request_with_scripts_in_workspace(
            Some(workspace.clone()),
            &saved.id,
            None,
            None,
        )
        .await
        .unwrap();
    assert!(direct
        .to_string()
        .contains("requires a local file selection"));
    assert!(scripted.response.is_none());
    let observable = format!("{}{}", direct, serde_json::to_string(&scripted).unwrap());
    assert!(
        !observable.contains(&sentinel),
        "resolved secret field name leaked through an execution error"
    );
    let history = bus.list_api_history(workspace.clone(), None).await.unwrap();
    let activity: Vec<String> =
        sqlx::query_scalar("SELECT details_json FROM activity_events WHERE workspace_id=?")
            .bind(workspace)
            .fetch_all(bus.db.pool())
            .await
            .unwrap();
    assert!(history.is_empty());
    assert!(!activity.join("").contains(&sentinel));
}

#[tokio::test]
async fn secret_projection_execution_keeps_effective_credentials_and_safe_history() {
    use std::io::{Read, Write};

    let diagnostics = CapturedDiagnostics::default();
    let _subscriber = diagnostics.install();

    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let workspace_secret = format!("mcp-workspace-{}", unfour_core::id::new_id());
    let environment_secret = format!("mcp-environment-{}", unfour_core::id::new_id());
    let temporary_secret = format!("mcp-temporary-{}", unfour_core::id::new_id());
    let disabled_secret = format!("mcp-disabled-{}", unfour_core::id::new_id());
    for entry in [
        variable("ordinary", &workspace_secret, true, true),
        variable("page", "visible-public-value", false, true),
        variable("fallback", "workspace-fallback", false, true),
    ] {
        bus.workspace_variable_create(workspace.clone(), entry)
            .await
            .unwrap();
    }
    let environment = bus
        .workspace_environment_create(workspace.clone(), "Projection".into())
        .await
        .unwrap();
    bus.workspace_environment_variables_replace(
        workspace.clone(),
        environment.id.clone(),
        vec![
            variable("ordinary", &environment_secret, true, true),
            variable("fallback", &disabled_secret, true, false),
        ],
    )
    .await
    .unwrap();

    for temporary in [false, true] {
        let effective = if temporary {
            &temporary_secret
        } else {
            &environment_secret
        };
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/echo", listener.local_addr().unwrap());
        let response_secret = effective.clone();
        let (sender, receiver) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(2)))
                .unwrap();
            let mut request = Vec::new();
            let mut chunk = [0_u8; 1024];
            while !request.windows(4).any(|part| part == b"\r\n\r\n") {
                let size = stream.read(&mut chunk).unwrap();
                if size == 0 {
                    break;
                }
                request.extend_from_slice(&chunk[..size]);
            }
            sender
                .send(String::from_utf8_lossy(&request).into_owned())
                .unwrap();
            let body = serde_json::json!({"echo": response_secret, "page": "visible-public-value"})
                .to_string();
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nX-Ordinary: {response_secret}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        });
        let mut input = api_script_test_input(workspace.clone(), url);
        input.auth_json = Some(r#"{"type":"bearer","token":"{{ordinary}}"}"#.into());
        input.headers = vec![
            KeyValue {
                key: "X-Ordinary".into(),
                value: "{{ordinary}}".into(),
                enabled: true,
            },
            KeyValue {
                key: "X-Public".into(),
                value: "{{page}}".into(),
                enabled: true,
            },
            KeyValue {
                key: "X-Fallback".into(),
                value: "{{fallback}}".into(),
                enabled: true,
            },
        ];
        if temporary {
            input.temporary_variables.push(KeyValue {
                key: "ordinary".into(),
                value: temporary_secret.clone(),
                enabled: true,
            });
        }
        let response = if temporary {
            input.post_response_script = Some(format!(
                "pm.test('raw response', () => pm.expect(pm.response.json().echo).to.equal('{effective}'));"
            ));
            let result = bus
                .send_api_request_with_scripts_in_environment(input, Some(environment.id.clone()))
                .await
                .unwrap();
            assert_eq!(result.post_response.status, ScriptExecutionStatus::Success);
            assert!(
                result.post_response.tests[0].passed,
                "post scripts must see raw response credentials"
            );
            result.response.unwrap()
        } else {
            bus.send_api_request_in_environment(input, Some(environment.id.clone()))
                .await
                .unwrap()
        };
        let wire = receiver
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        server.join().unwrap();
        assert!(wire.contains(&format!("Bearer {effective}")));
        assert!(wire.contains("visible-public-value"));
        assert!(wire.contains("workspace-fallback"));
        assert!(!wire.contains(&workspace_secret));
        assert!(!wire.contains(&disabled_secret));
        // Trusted runtime consumers still receive the actual body for post scripts.
        assert!(response.body.contains(effective));
        let diagnostic = response.clone().into_diagnostic_projection();
        let diagnostic_json = serde_json::to_string(&diagnostic).unwrap();
        assert!(!diagnostic_json.contains(effective));
        assert!(diagnostic_json.contains("visible-public-value"));
        assert!(!diagnostic_json.contains("diagnosticProjection"));
        let history = bus
            .api_history_detail(workspace.clone(), response.history_id.clone())
            .await
            .unwrap();
        let persisted: (String, String, String, String) = sqlx::query_as(
            "SELECT url, request_headers_json, response_headers_json, response_body_preview FROM api_history WHERE id=?",
        ).bind(&response.history_id).fetch_one(bus.db.pool()).await.unwrap();
        let activity: Vec<String> =
            sqlx::query_scalar("SELECT details_json FROM activity_events WHERE workspace_id=?")
                .bind(&workspace)
                .fetch_all(bus.db.pool())
                .await
                .unwrap();
        let observable =
            serde_json::to_string(&(response.request_snapshot, history, persisted, activity))
                .unwrap();
        for sentinel in [
            &workspace_secret,
            &environment_secret,
            &temporary_secret,
            &disabled_secret,
        ] {
            assert!(
                !observable.contains(sentinel),
                "secret leaked in snapshot/history/activity"
            );
        }
        assert!(observable.contains("visible-public-value"));
    }
    let logs = diagnostics.0.lock().unwrap();
    // Both the direct and scripted requests must actually reach diagnostics.
    assert_eq!(logs.matches("api_request_completed").count(), 2);
    for sentinel in [
        &workspace_secret,
        &environment_secret,
        &temporary_secret,
        &disabled_secret,
    ] {
        assert!(
            !logs.contains(sentinel),
            "secret leaked through diagnostics"
        );
    }
}
