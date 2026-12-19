use super::*;

#[tokio::test]
async fn task_pty_renders_before_exit_and_only_settled_rows_enter_history() {
    let f = fixture().await;
    let done = Arc::new(tokio::sync::Notify::new());
    f.state.lock().unwrap().progress_done = Some(done.clone());
    let frames = Arc::new(Mutex::new(Vec::new()));
    let observed = frames.clone();
    let owner = f.workspace.clone();
    f.service.set_task_run_callback(Arc::new(move |payload| {
        let live: serde_json::Value = serde_json::from_str(&payload).unwrap();
        assert_eq!(live["workspaceId"], owner);
        assert_eq!(live["temporary"], true);
        let event: SshTaskRunEvent = serde_json::from_str(&payload).unwrap();
        if event.kind == "terminal" {
            observed.lock().unwrap().push(event.data.unwrap());
        }
    }));
    let mut step = command("progress-fixture");
    step.config_json["terminalOutput"] = true.into();
    let mut input = input(&f, vec![step]).await;
    input.inputs.insert(
        "credential".into(),
        "fixture-first-line\r\nfixture-last-line".into(),
    );
    input.secret_input_names.push("credential".into());
    let run = f
        .service
        .run_temporary_task(input, &f.handle)
        .await
        .unwrap();
    until(|| {
        frames
            .lock()
            .unwrap()
            .iter()
            .any(|frame| frame.ends_with("pulling\nlayer: 20/100 MB"))
    })
    .await;
    done.notify_one();
    assert_eq!(finished(&f, &run).await.status, "success");
    let log = f
        .service
        .read_task_run_log(f.workspace.clone(), run.id)
        .await
        .unwrap();
    assert!(log.contains("layer: complete") && log.contains("done"));
    assert!(!log.contains("20/100") && !log.contains('\x1b'));
    for part in ["fixture-first-line", "fixture-last-line"] {
        assert!(frames
            .lock()
            .unwrap()
            .iter()
            .all(|frame| !frame.contains(part)));
        assert!(!log.contains(part));
    }
    assert!(log.contains(unfour_core::redaction::REDACTED_VALUE));
}

#[tokio::test]
async fn refused_pty_falls_back_and_only_dispatches_exec_once() {
    let f = fixture().await;
    f.state.lock().unwrap().deny_pty = true;
    let mut step = command("fail");
    step.config_json["terminalOutput"] = true.into();
    let input = input(&f, vec![step]).await;
    let run = f
        .service
        .run_temporary_task(input, &f.handle)
        .await
        .unwrap();
    let ended = finished(&f, &run).await;
    assert_eq!(ended.status, "failed");
    assert!(ended.error_message.unwrap().contains("23"));
    let log = f
        .service
        .read_task_run_log(f.workspace.clone(), run.id)
        .await
        .unwrap();
    assert!(log.contains("SSH_TASK_PLAIN_OUTPUT") && log.contains("stderr-marker"));
    assert_eq!(f.state.lock().unwrap().commands, ["fail"]);
}
