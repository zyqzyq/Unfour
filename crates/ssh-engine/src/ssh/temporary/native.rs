use super::*;
use tokio::sync::watch;

mod trust;
pub(crate) use trust::TrustPrompt;

impl SshService {
    pub fn trust_temporary(
        &self,
        _workspace: &str,
        _handle: &str,
        _fingerprint: &str,
    ) -> AppResult<()> {
        // Retain the command contract for old clients, without offering a way
        // to override a mismatch after automatic first-use verification.
        Err(failure("TEMPORARY_TRUST_STATE"))
    }

    pub fn start_temporary(&self, workspace: &str, handle: &str) -> AppResult<()> {
        let runtime = tokio::runtime::Handle::try_current()
            .map_err(|_| failure("TEMPORARY_RUNTIME_REQUIRED"))?;
        let (request, cancel_rx) = {
            let mut queue = self
                .temporary
                .0
                .lock()
                .map_err(|_| failure("TEMPORARY_UNAVAILABLE"))?;
            queue.sweep(Instant::now());
            let entry = queue.owned(workspace, handle)?;
            if entry.summary.status != "claimed" {
                return Err(failure("TEMPORARY_CONSUMED"));
            }
            let request = entry
                .request
                .take()
                .ok_or_else(|| failure("TEMPORARY_EXPIRED"))?;
            let (tx, rx) = watch::channel(false);
            entry.cancel = Some(tx);
            entry.summary.status = "connecting".into();
            (request, rx)
        };
        let service = self.clone();
        let workspace = workspace.to_owned();
        let handle = handle.to_owned();
        runtime.spawn(async move {
            service
                .run_temporary(workspace, handle, request, cancel_rx)
                .await;
        });
        Ok(())
    }

    async fn run_temporary(
        &self,
        workspace: String,
        id: String,
        request: TemporaryRequest,
        mut cancel: watch::Receiver<bool>,
    ) {
        // Transport is retained outside the setup future so cancellation during
        // auth/PTY setup can explicitly disconnect it, including late success.
        let mut transport: Option<russh::client::Handle<SshClientHandler>> = None;
        let setup = self.setup_temporary(&workspace, &id, &request, &mut transport);
        let result = tokio::select! {
            biased;
            _ = cancel.changed() => Err(failure("TEMPORARY_CANCELLED")),
            result = setup => result,
        };
        drop(request);
        let result = match result {
            Ok(native) => {
                let accepted = if let Ok(mut queue) = self.temporary.0.lock() {
                    if let Ok(entry) = queue.owned(&workspace, &id) {
                        entry.curl_context = None;
                        entry.short_curl_setup = false;
                        entry.native = Some(native.clone());
                        entry.summary.status = "connected".into();
                        entry.summary.fingerprint = None;
                        true
                    } else {
                        false
                    }
                } else {
                    false
                };
                if accepted {
                    let mut reader = native.reader.lock().await;
                    loop {
                        let message = tokio::select! {
                            biased;
                            _ = cancel.changed() => break,
                            _ = native.zmodem.wait_display() => {
                                let bytes = native.zmodem.take_display();
                                if let Ok(mut queue) = self.temporary.0.lock() {
                                    if let Ok(entry) = queue.owned(&workspace, &id) {
                                        append_pending_output(&mut entry.output, &String::from_utf8_lossy(&bytes));
                                    }
                                }
                                continue;
                            }
                            message = reader.wait() => message,
                        };
                        match message {
                            Some(message) => {
                                if let Ok(mut queue) = self.temporary.0.lock() {
                                    if let Ok(entry) = queue.owned(&workspace, &id) {
                                        if !super::terminal::route(entry, &message) {
                                            if let Some(raw) =
                                                native_supervisor::channel_bytes(&message)
                                            {
                                                let visible = native.zmodem.route(raw);
                                                if entry.curl_context.is_some()
                                                    && native.zmodem.busy()
                                                {
                                                    entry.curl_context = None;
                                                }
                                                entry.login_prompt.observe(&visible);
                                                append_pending_output(
                                                    &mut entry.output,
                                                    &String::from_utf8_lossy(&visible),
                                                );
                                            }
                                        }
                                    }
                                }
                                if matches!(
                                    message,
                                    russh::ChannelMsg::Eof | russh::ChannelMsg::Close
                                ) {
                                    keepalive::record_channel_close(
                                        self,
                                        &workspace,
                                        &id,
                                        "TEMPORARY_REMOTE_SHELL_CLOSED",
                                    );
                                    break;
                                }
                            }
                            None => {
                                keepalive::record_channel_close(
                                    self,
                                    &workspace,
                                    &id,
                                    "TEMPORARY_TRANSPORT_CLOSED",
                                );
                                break;
                            }
                        }
                    }
                }
                let tail = native.zmodem.close();
                // Stop forwarding on shell EOF before awaiting SSH-level cleanup.
                if let Ok(mut queue) = self.temporary.0.lock() {
                    if let Ok(entry) = queue.owned(&workspace, &id) {
                        append_pending_output(&mut entry.output, &String::from_utf8_lossy(&tail));
                        if let Some(cancel) = &entry.cancel {
                            cancel.send_replace(true);
                        }
                    }
                }
                let _ = tokio::time::timeout(Duration::from_secs(2), native.writer.close()).await;
                let _ = tokio::time::timeout(
                    Duration::from_secs(2),
                    native
                        .handle
                        .disconnect(russh::Disconnect::ByApplication, "closed", "en"),
                )
                .await;
                Ok(())
            }
            Err(error) => Err(error),
        };
        if let Some(transport) = transport {
            let _ = tokio::time::timeout(Duration::from_secs(2), async {
                transport
                    .disconnect(russh::Disconnect::ByApplication, "closed", "en")
                    .await
            })
            .await;
        }
        let deadline = Instant::now() + RETENTION;
        if let Ok(mut queue) = self.temporary.0.lock() {
            if let Ok(entry) = queue.owned(&workspace, &id) {
                entry.native = None;
                entry.cancel = None;
                entry.trusted_fingerprint = None;
                entry.summary.fingerprint = None;
                entry.summary.status = "disconnected".into();
                // All setup errors below are fixed codes, never driver text.
                if entry.summary.error_code.is_none() {
                    entry.summary.error_code = result.err().map(|error| match error {
                        AppError::Validation(code) => code,
                        _ => "TEMPORARY_FAILED".into(),
                    });
                }
                entry.deadline = deadline;
            }
        }
        self.temporary
            .schedule_sweep(&tokio::runtime::Handle::current(), deadline);
    }

    async fn setup_temporary(
        &self,
        workspace: &str,
        id: &str,
        request: &TemporaryRequest,
        transport: &mut Option<russh::client::Handle<SshClientHandler>>,
    ) -> AppResult<NativeSshHandle> {
        let handler = SshClientHandler {
            pinned_fingerprint: None,
            verified_fingerprint: None,
            host_key_store: HostKeyStore::new(self.db.pool().clone()),
            workspace_id: workspace.into(),
            host: request.host.to_string(),
            port: request.port,
            temporary_trust: Some(TrustPrompt::new(
                Arc::downgrade(&self.temporary.0),
                id.into(),
            )),
        };
        // Key exchange, authentication and PTY + shell setup have independent
        // bounds. First-use verification no longer waits for a UI response.
        // The temporary connection owns a less aggressive, protocol-only
        // keepalive policy; setup deadlines remain independent. No reconnect.
        let config = keepalive::client_config();
        let handle = tokio::time::timeout(
            Duration::from_secs(30),
            native_transport::connect_transport(
                request.host.as_str(),
                request.port,
                Arc::new(config),
                handler,
            ),
        )
        .await
        .map_err(|_| failure("TEMPORARY_TRANSPORT_TIMEOUT"))?
        .map_err(|_| failure("TEMPORARY_TRANSPORT_OR_TRUST_FAILED"))?;
        let handle = transport.insert(handle);
        let authenticated = tokio::time::timeout(Duration::from_secs(30), async {
            handle
                .authenticate_password(request.username.to_string(), request.password.to_string())
                .await
        })
        .await
        .map_err(|_| failure("TEMPORARY_AUTH_TIMEOUT"))?
        .map_err(|_| failure("TEMPORARY_AUTH_FAILED"))?;
        if !authenticated.success() {
            return Err(failure("TEMPORARY_AUTH_FAILED"));
        }
        let zmodem = Arc::new(zmodem::Pty::default());
        let (channel, prelude) = tokio::time::timeout(Duration::from_secs(15), async {
            use super::super::native_transport::{open_terminal_channel, Prelude};
            open_terminal_channel(handle, 120, 32, Some(Prelude::Temporary), &zmodem).await
        })
        .await
        .map_err(|_| failure("TEMPORARY_CHANNEL_TIMEOUT"))?
        .map_err(|_| failure("TEMPORARY_CHANNEL_FAILED"))?;
        {
            let mut queue = self
                .temporary
                .0
                .lock()
                .map_err(|_| failure("TEMPORARY_UNAVAILABLE"))?;
            let entry = queue.owned(workspace, id)?;
            entry.login_prompt.observe(prelude.as_bytes());
            append_pending_output(&mut entry.output, &prelude);
        }
        let (reader, writer) = channel.split();
        Ok(NativeSshHandle {
            zmodem,
            handle: Arc::new(
                transport
                    .take()
                    .expect("authenticated transport is owned until handoff"),
            ),
            reader: Arc::new(tokio::sync::Mutex::new(reader)),
            writer: Arc::new(writer),
        })
    }

    pub(in crate::ssh) fn temporary_forward_source(
        &self,
        workspace: &str,
        handle: &str,
    ) -> AppResult<(
        Arc<russh::client::Handle<SshClientHandler>>,
        watch::Receiver<bool>,
        Arc<tokio::sync::Semaphore>,
    )> {
        let unavailable = || failure("SSH_TUNNEL_TEMPORARY_UNAVAILABLE");
        let mut queue = self.temporary.0.lock().map_err(|_| unavailable())?;
        let entry = queue.owned(workspace, handle).map_err(|_| unavailable())?;
        let cancel = entry.cancel.as_ref().ok_or_else(unavailable)?;
        if entry.summary.status != "connected"
            || entry.summary.error_code.is_some()
            || *cancel.borrow()
        {
            return Err(unavailable());
        }
        Ok((
            entry
                .native
                .as_ref()
                .ok_or_else(unavailable)?
                .handle
                .clone(),
            cancel.subscribe(),
            entry.pending_forwards.clone(),
        ))
    }

    fn temporary_native(&self, workspace: &str, handle: &str) -> AppResult<NativeSshHandle> {
        let mut queue = self
            .temporary
            .0
            .lock()
            .map_err(|_| failure("TEMPORARY_UNAVAILABLE"))?;
        queue
            .owned(workspace, handle)?
            .native
            .clone()
            .ok_or_else(|| failure("TEMPORARY_NOT_CONNECTED"))
    }
    pub async fn temporary_input(&self, input: SshSessionInput) -> AppResult<SshSessionEvent> {
        if input.data.len() > 64 * 1024 {
            return Err(failure("TEMPORARY_INPUT_TOO_LARGE"));
        }
        let (_input_guard, native, epoch) = self
            .terminal_input_guard(&input.workspace_id, &input.session_id, input.data == "\x03")
            .await?;
        tokio::time::timeout(Duration::from_secs(5), async {
            let bytes = input.data.into_bytes();
            let _protocol_guard = native.zmodem.claim_input_at(&bytes, epoch).await?;
            native
                .writer
                .data_bytes(bytes)
                .await
                .map_err(|_| failure("TEMPORARY_IO_FAILED"))
        })
        .await
        .map_err(|_| failure("TEMPORARY_IO_TIMEOUT"))??;
        Ok(SshSessionEvent {
            session_id: input.session_id,
            kind: "input".into(),
            data: String::new(),
            created_at: Utc::now().to_rfc3339(),
        })
    }
    pub async fn temporary_resize(&self, input: SshResizeInput) -> AppResult<SshSessionEvent> {
        let native = self.temporary_native(&input.workspace_id, &input.session_id)?;
        tokio::time::timeout(
            Duration::from_secs(5),
            native.writer.window_change(
                input.cols.clamp(20, 300) as u32,
                input.rows.clamp(8, 100) as u32,
                0,
                0,
            ),
        )
        .await
        .map_err(|_| failure("TEMPORARY_IO_TIMEOUT"))?
        .map_err(|_| failure("TEMPORARY_IO_FAILED"))?;
        Ok(SshSessionEvent {
            session_id: input.session_id,
            kind: "resize".into(),
            data: String::new(),
            created_at: Utc::now().to_rfc3339(),
        })
    }
}
