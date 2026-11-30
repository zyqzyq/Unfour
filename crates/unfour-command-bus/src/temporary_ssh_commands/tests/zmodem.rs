//! The test peer accepts only "rz" and "pwd", never arbitrary shell input.
use super::*;
use russh::{Channel, ChannelMsg};
use std::{path::PathBuf, process::Stdio};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use unfour_core::models::{
    SshConnectInput, SshConnectionInput, SshZmodemSessionInput, SshZmodemStartInput,
    SshZmodemTransfer,
};

pub(super) const PROMPT: &[u8] = b"fixture@asset:~/receive$ ";

pub(super) async fn serve(mut channel: Channel<Msg>, destination: PathBuf) {
    while let Some(message) = channel.wait().await {
        let ChannelMsg::Data { data } = message else {
            continue;
        };
        match data.trim_ascii() {
            b"pwd" => {
                channel
                    .data_bytes([b"/fixture/receive\r\n".as_slice(), PROMPT].concat())
                    .await
                    .unwrap();
                continue;
            }
            b"rz" => {}
            other => panic!("unexpected test shell command {other:?}"),
        }
        let mut child =
            tokio::process::Command::new(std::env::var_os("UNFOUR_TEST_RZ").expect("path to rz"))
                .args(["-q", "-p", "-e"])
                .current_dir(&destination)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .kill_on_drop(true)
                .spawn()
                .unwrap();
        let mut stdin = child.stdin.take().unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let mut buffer = [0u8; 8192];
        let mut aborted = false;
        loop {
            tokio::select! {
                read = stdout.read(&mut buffer) => {
                    let size = read.unwrap();
                    if size == 0 { break }
                    // Fragment the receiving handshake at a real SSH packet boundary.
                    for part in buffer[..size].chunks(7) {
                        channel.data_bytes(part.to_vec()).await.unwrap();
                    }
                }
                message = channel.wait() => match message {
                    Some(ChannelMsg::Data {data}) => {
                        aborted |= data.windows(5).any(|part| part == [0x18; 5]);
                        stdin.write_all(&data).await.unwrap();
                    }
                    None | Some(ChannelMsg::Eof | ChannelMsg::Close) => return,
                    _ => {}
                },
            }
        }
        let exit = child.wait().await.unwrap();
        assert!(exit.success() || aborted, "rz exited with {exit}");
        channel
            .data_bytes([b"\r\n".as_slice(), PROMPT].concat())
            .await
            .unwrap();
    }
}

async fn snapshot(
    bus: &CommandBus,
    input: &SshZmodemSessionInput,
    ready: impl Fn(&SshZmodemTransfer) -> bool,
) -> SshZmodemTransfer {
    let mut last = None;
    tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            if let Some(state) = bus.ssh_zmodem_state(input.clone()).unwrap() {
                if ready(&state) {
                    return state;
                }
                last = Some(state);
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("ZMODEM state timed out: {last:?}"))
}

#[tokio::test]
#[ignore = "set UNFOUR_TEST_RZ to an installed lrzsz rz executable and run with --ignored"]
async fn zmodem_real_rz_saved_and_temporary_drop_and_offer() {
    let bus = CommandBus::ephemeral().await.unwrap();
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let source = tempfile::tempdir().unwrap();
    let binary = (0..=255u8).cycle().take(131_073).collect::<Vec<_>>();
    std::fs::write(source.path().join("binary.dat"), &binary).unwrap();
    std::fs::write(source.path().join("空 文件.txt"), []).unwrap();
    std::fs::write(source.path().join("existing.txt"), b"new").unwrap();
    let files = ["existing.txt", "binary.dat", "空 文件.txt"]
        .map(|name| source.path().join(name).to_str().unwrap().to_owned());

    for (temporary, manual) in [(false, false), (false, true), (true, false), (true, true)] {
        let destination = tempfile::tempdir().unwrap();
        std::fs::write(destination.path().join("existing.txt"), b"original").unwrap();
        let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = socket.local_addr().unwrap().port();
        let mut server = Server {
            rz_directory: Some(destination.path().to_path_buf()),
            ..Default::default()
        };
        let config = Arc::new(russh::server::Config {
            keys: vec![russh::keys::PrivateKey::random(
                &mut rand::rng(),
                russh::keys::Algorithm::Ed25519,
            )
            .unwrap()],
            ..Default::default()
        });
        let task =
            tokio::spawn(async move { server.run_on_socket(config, &socket).await.unwrap() });
        let user = "synthetic-ticket-user".to_owned();
        let password = "synthetic-password".to_owned();
        let session_id = if temporary {
            let request =
                TemporaryRequest::password("127.0.0.1".into(), port, user, password).unwrap();
            let id = bus
                .receive_temporary_ssh(&LaunchReceipt::default(), request)
                .unwrap();
            bus.claim_temporary_ssh(&workspace, &id).await.unwrap();
            bus.start_temporary_ssh(&workspace, &id).unwrap();
            wait_for(&bus, &workspace, "connected").await;
            id
        } else {
            let saved = bus
                .save_ssh_connection(SshConnectionInput {
                    id: None,
                    workspace_id: workspace.clone(),
                    name: "rz fixture".into(),
                    host: "127.0.0.1".into(),
                    port: Some(port),
                    username: user,
                    auth_kind: "password".into(),
                    key_path: None,
                    credential_ref: None,
                    secret: Some(password),
                })
                .await
                .unwrap();
            bus.connect_ssh_session(SshConnectInput {
                workspace_id: workspace.clone(),
                connection_id: saved.id,
                cols: Some(80),
                rows: Some(24),
                secret: None,
            })
            .await
            .unwrap()
            .session_id
        };
        let key = SshZmodemSessionInput {
            workspace_id: workspace.clone(),
            session_id: session_id.clone(),
        };
        let idle = snapshot(&bus, &key, |s| s.can_drop).await;
        let input = |data: &str| SshSessionInput {
            workspace_id: workspace.clone(),
            session_id: session_id.clone(),
            data: data.into(),
        };
        let transfer_id = if manual {
            if temporary {
                bus.temporary_ssh_input(input("rz\r")).await.unwrap();
            } else {
                bus.send_ssh_input(input("rz\r")).await.unwrap();
            }
            Some(
                snapshot(&bus, &key, |s| s.status == "offered")
                    .await
                    .transfer_id,
            )
        } else {
            None
        };
        let start = SshZmodemStartInput {
            workspace_id: workspace.clone(),
            session_id: session_id.clone(),
            generation: idle.generation,
            transfer_id,
            local_paths: files.to_vec(),
        };
        let mut stale = start.clone();
        stale.generation.push_str("-expired");
        assert!(bus.ssh_zmodem_start(stale).is_err());
        bus.ssh_zmodem_start(start).unwrap();
        let done = snapshot(&bus, &key, |s| {
            matches!(
                s.status.as_str(),
                "completed" | "failed" | "recovery_required"
            )
        })
        .await;
        assert_eq!(done.status, "completed", "{done:?}");
        assert_eq!(done.skipped_files, 1);
        assert_eq!(
            std::fs::read(destination.path().join("existing.txt")).unwrap(),
            b"original"
        );
        assert_eq!(
            std::fs::read(destination.path().join("binary.dat")).unwrap(),
            binary
        );
        assert_eq!(
            std::fs::read(destination.path().join("空 文件.txt")).unwrap(),
            Vec::<u8>::new()
        );
        snapshot(&bus, &key, |s| s.can_drop).await;
        if temporary {
            bus.temporary_ssh_input(input("pwd\r")).await.unwrap();
        } else {
            bus.send_ssh_input(input("pwd\r")).await.unwrap();
        }
        let mut transcript = String::new();
        tokio::time::timeout(Duration::from_secs(3), async {
            while !transcript.contains("/fixture/receive") {
                let events = if temporary {
                    bus.temporary_ssh_output(&workspace, &session_id).unwrap()
                } else {
                    transcript.clear();
                    bus.ssh_session_history(key.clone()).await.unwrap()
                };
                for e in events {
                    transcript.push_str(&e.data);
                }
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
        })
        .await
        .unwrap();
        assert!(!transcript.contains('\u{18}'));
        if temporary && !manual {
            let idle = snapshot(&bus, &key, |s| s.can_drop).await;
            let slow = source.path().join("cancel.bin");
            std::fs::File::create(&slow)
                .unwrap()
                .set_len(32 * 1024 * 1024)
                .unwrap();
            let transfer = bus
                .ssh_zmodem_start(SshZmodemStartInput {
                    workspace_id: workspace.clone(),
                    session_id: session_id.clone(),
                    generation: idle.generation,
                    transfer_id: None,
                    local_paths: vec![slow.to_str().unwrap().to_owned()],
                })
                .unwrap();
            snapshot(&bus, &key, |s| s.status == "transferring").await;
            assert!(bus.temporary_ssh_input(input("pwd\r")).await.is_err());
            bus.ssh_zmodem_cancel(unfour_core::models::SshZmodemCancelInput {
                workspace_id: workspace.clone(),
                session_id: session_id.clone(),
                transfer_id: transfer.transfer_id,
            })
            .unwrap();
            let stopped = snapshot(&bus, &key, |s| {
                s.status == "cancelled" || s.status == "recovery_required"
            })
            .await;
            assert_eq!(stopped.status, "cancelled", "{stopped:?}");
            assert!(stopped.can_drop);
        }
        if temporary {
            bus.cancel_temporary_ssh(&workspace, &session_id).unwrap();
        } else {
            bus.close_ssh_session(key).await.unwrap();
        }
        task.abort();
    }
}
