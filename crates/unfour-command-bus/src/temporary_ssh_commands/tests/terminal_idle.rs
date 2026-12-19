use super::*;
use unfour_core::models::{SshCloseInput, SshConnectInput, SshConnectionInput};

/// An isolated current-thread runtime owns both ends of two real PTYs.
/// The park counter measures scheduler activity, including persistence and the
/// loopback peers. It does not measure process CPU or count IPC messages.
#[tokio::test]
async fn saved_terminals_stay_idle_and_resume_output_independently() {
    let (address, _, server) = forwarding::fixture_server(Server::default()).await;
    let bus = CommandBus::ephemeral().await.unwrap();
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let connection = bus
        .save_ssh_connection(SshConnectionInput {
            id: None,
            workspace_id: workspace.clone(),
            name: "idle PTY fixture".into(),
            host: address.ip().to_string(),
            port: Some(address.port()),
            username: "synthetic-ticket-user".into(),
            auth_kind: "password".into(),
            key_path: None,
            credential_ref: None,
            secret: Some("synthetic-password".into()),
        })
        .await
        .unwrap();
    let (sender, mut output) = tokio::sync::mpsc::unbounded_channel();
    bus.set_terminal_output_callback(Arc::new(move |data| {
        sender
            .send(serde_json::from_str::<serde_json::Value>(&data).unwrap())
            .unwrap();
    }));
    let mut sessions = Vec::new();
    for _ in 0..2 {
        let session = bus
            .connect_ssh_session(SshConnectInput {
                workspace_id: workspace.clone(),
                connection_id: connection.id.clone(),
                cols: None,
                rows: None,
                secret: None,
            })
            .await
            .unwrap();
        sessions.push(session.session_id);
    }

    // Let the banners reach the callback and SQLite before sampling.
    tokio::time::sleep(Duration::from_millis(650)).await;
    while output.try_recv().is_ok() {}
    let metrics = tokio::runtime::Handle::current().metrics();
    let parks = metrics.worker_park_count(0);
    tokio::time::sleep(Duration::from_secs(1)).await;
    let idle_parks = metrics.worker_park_count(0) - parks;
    eprintln!("two idle saved PTYs, 1 s, runtime worker parks: {idle_parks}");
    assert!(output.try_recv().is_err(), "idle PTYs emitted a frame");

    for (index, session_id) in sessions.into_iter().enumerate() {
        let marker = format!("after-idle-{index}");
        let input = if index == 0 {
            marker.clone()
        } else {
            format!("{}{}", "x".repeat(16 * 1024), marker)
        };
        bus.send_ssh_input(SshSessionInput {
            workspace_id: workspace.clone(),
            session_id: session_id.clone(),
            data: input.clone(),
        })
        .await
        .unwrap();
        let echoed = tokio::time::timeout(Duration::from_secs(3), async {
            let mut received = String::new();
            while !received.ends_with(&marker) {
                let frame = output.recv().await.unwrap();
                assert_eq!(frame["sessionId"], session_id);
                received.push_str(frame["data"].as_str().unwrap());
            }
            received
        })
        .await
        .expect("terminal stopped emitting after idle");
        assert_eq!(echoed, input);
        let key = SshCloseInput {
            workspace_id: workspace.clone(),
            session_id,
        };
        bus.close_ssh_session(key.clone()).await.unwrap();
        // Closing one PTY reports a final status even when another is active.
        // Account for it separately so the next echo must still match exactly.
        let closed = output.try_recv().expect("missing terminal close status");
        assert_eq!(closed["workspaceId"], workspace);
        assert_eq!(closed["sessionId"], key.session_id);
        assert_eq!(closed["status"], "disconnected");
        assert_eq!(closed["data"], "");
        let history = bus.ssh_session_history(key).await.unwrap();
        assert!(
            history.iter().any(|event| event.data.contains(&marker)),
            "session {index} lost echoed marker on close"
        );
    }
    server.abort();
    // Allow ample room for the two history flush timers and incidental I/O.
    // Polling empty output buffers at the frame interval exceeds this budget.
    assert!(
        idle_parks < 32,
        "unexpected idle scheduler activity: {idle_parks}"
    );
}
