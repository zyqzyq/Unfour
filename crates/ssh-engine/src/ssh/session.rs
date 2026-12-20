use super::*;

impl SshService {
    pub async fn connect(&self, input: SshConnectInput) -> AppResult<SshSessionSummary> {
        self.connect_via(input, None).await
    }

    pub async fn connect_via(
        &self,
        input: SshConnectInput,
        temporary_handle: Option<&str>,
    ) -> AppResult<SshSessionSummary> {
        self.connect_from_session(input, temporary_handle, None)
            .await
    }

    pub async fn connect_from_session(
        &self,
        input: SshConnectInput,
        selected_parent: Option<&str>,
        source_session_id: Option<&str>,
    ) -> AppResult<SshSessionSummary> {
        validate_workspace_id(&input.workspace_id)?;
        validate_connection_id(&input.connection_id)?;
        let source_parent;
        let temporary_handle = if let Some(source) = source_session_id {
            validate_session_id(source)?;
            let routed = self
                .terminal_history
                .requires_temporary_route(&input.workspace_id, &input.connection_id, source)
                .await?;
            source_parent = if routed {
                Some(self.temporary_parent_for_child(&input.workspace_id, source)?)
            } else {
                None
            };
            source_parent.as_deref()
        } else {
            selected_parent
        };
        let connection = self
            .get_connection(&input.workspace_id, &input.connection_id)
            .await?;
        validate_connection_ready_for_session(&connection)?;
        let temporary = temporary_handle
            .map(|id| self.temporary_tunnel(&input.workspace_id, id))
            .transpose()?;
        let started = Instant::now();
        let fields = serde_json::json!({
            "auth_method": &connection.auth_kind,
            "host": &connection.host,
            "port": connection.port,
        });
        unfour_diag::log_operation_event(
            "ssh_connect_started",
            "ssh",
            "connect",
            "started",
            None,
            None,
            fields.clone(),
        );

        #[cfg(feature = "ssh-native")]
        let result = self
            .connect_native(&connection, &input, temporary.as_ref())
            .await;
        #[cfg(not(feature = "ssh-native"))]
        let result = {
            let _ = temporary;
            self.connect_simulated(&connection, &input).await
        };
        let summary = match result {
            Ok(summary) => summary,
            Err(error) => {
                unfour_diag::log_operation_event(
                    "ssh_connect_failed",
                    "ssh",
                    "connect",
                    "error",
                    Some(started.elapsed().as_millis()),
                    Some(unfour_diag::app_error_kind(&error)),
                    fields,
                );
                return Err(error);
            }
        };

        // The native transport, in-memory session, and supervisor already exist.
        // A terminal-history failure cannot be reported as a successful connect,
        // and it must not leave that session alive or eligible to reconnect.
        if let Some(parent) = temporary_handle {
            if let Err(error) =
                self.attach_temporary_child(&input.workspace_id, parent, &summary.session_id)
            {
                self.discard_unpersisted_session(&input.workspace_id, &summary.session_id)
                    .await;
                return Err(error);
            }
        }
        let summary = match self
            .start_session_history(&summary, temporary_handle.is_some())
            .await
        {
            Ok(current) => current,
            Err(error) => {
                self.discard_unpersisted_session(&input.workspace_id, &summary.session_id)
                    .await;
                unfour_diag::log_operation_event(
                    "ssh_connect_failed",
                    "ssh",
                    "connect",
                    "error",
                    Some(started.elapsed().as_millis()),
                    Some(unfour_diag::app_error_kind(&error)),
                    fields,
                );
                return Err(error);
            }
        };
        unfour_diag::log_operation_event(
            "ssh_connect_succeeded",
            "ssh",
            "connect",
            "ok",
            Some(started.elapsed().as_millis()),
            None,
            fields,
        );
        Ok(summary)
    }

    pub(super) async fn start_session_history(
        &self,
        summary: &SshSessionSummary,
        temporary: bool,
    ) -> AppResult<SshSessionSummary> {
        // The supervisor is already running. Keep the insert and first append
        // ahead of any pending output or final flush for this session.
        #[cfg(feature = "ssh-native")]
        let _writer = self
            .lock_history_writer(&summary.session_id)
            .await?
            .ok_or_else(|| AppError::NotFound("ssh session".into()))?;
        self.terminal_history
            .save_session_with_route(summary, temporary)
            .await?;
        let connected_line = format!(
            "Connected to {}@{}. PTY {}x{} allocated.\r\n",
            summary.username, summary.host, summary.cols, summary.rows
        );
        self.terminal_history
            .append_output(
                &summary.workspace_id,
                &summary.session_id,
                &summary.connection_id,
                &connected_line,
            )
            .await?;
        // While SQLite was busy the transport may have exited or started
        // reconnecting. Do not revive it with the original connected snapshot.
        self.sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .get(&summary.session_id)
            .map(|state| state.summary.clone())
            .ok_or_else(|| AppError::NotFound("ssh session".into()))
    }

    /// Drop a session whose terminal history could not be saved.
    ///
    /// This path must not write terminal history again: the store is already
    /// failing. It only stops the supervisor, closes the transport, and removes
    /// the in-memory entry so a failed connect cannot reconnect in the background.
    async fn discard_unpersisted_session(&self, workspace_id: &str, session_id: &str) {
        #[cfg(feature = "ssh-native")]
        let native_handle = self
            .detach_native_session(workspace_id, session_id)
            .ok()
            .flatten();
        #[cfg(feature = "ssh-native")]
        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(state) = sessions.get_mut(session_id) {
                state.summary.status = "disconnected".to_string();
                state.summary.reconnect_attempt = 0;
            }
        }
        #[cfg(feature = "ssh-native")]
        if let Some(native) = native_handle {
            let _ = native.writer.close().await;
            let handle = native.handle;
            let _ = handle
                .disconnect(russh::Disconnect::ByApplication, "session closed", "en")
                .await;
        }
        #[cfg(feature = "ssh-native")]
        self.emit_terminal_payload(workspace_id, session_id, "", Some("disconnected"), 0);
        #[cfg(not(feature = "ssh-native"))]
        let _ = workspace_id;
        if let Ok(mut sessions) = self.sessions.lock() {
            sessions.remove(session_id);
        }
    }

    /// Claim shutdown only after checking ownership. Both user teardown paths
    /// invalidate SFTP and stop the supervisor before any network await.
    #[cfg(feature = "ssh-native")]
    fn detach_native_session(
        &self,
        workspace_id: &str,
        session_id: &str,
    ) -> AppResult<Option<NativeSshHandle>> {
        let native = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
            let Some(state) = sessions.get_mut(session_id) else {
                return Ok(None);
            };
            if state.summary.workspace_id != workspace_id {
                return Err(AppError::NotFound("ssh session".to_string()));
            }
            state.intentional_close = true;
            if let Some(cancel_tx) = state.cancel_tx.take() {
                let _ = cancel_tx.send(true);
            }
            state.sftp = None;
            state.sftp_generation = state.sftp_generation.saturating_add(1);
            if let Some(native) = &state.native_handle {
                native.zmodem.close();
            }
            state.native_handle.take()
        };
        // Do not acquire the transfer lock while holding the session lock.
        self.cancel_sftp_transfers_for_session(session_id);
        Ok(native)
    }

    pub async fn list_sessions(&self, workspace_id: String) -> AppResult<Vec<SshSessionSummary>> {
        validate_workspace_id(&workspace_id)?;
        // Read the live state after disk I/O, so a disconnect during the read
        // cannot be overwritten with an earlier snapshot.
        let mut sessions = self.terminal_history.list_sessions(&workspace_id).await?;
        let active_sessions = self
            .sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .values()
            .filter(|state| state.summary.workspace_id == workspace_id)
            .map(|state| {
                let summary = state.summary.clone();
                #[cfg(feature = "ssh-native")]
                let summary = SshSessionSummary {
                    zmodem_offered: state
                        .native_handle
                        .as_ref()
                        .is_some_and(|n| n.zmodem.offered()),
                    ..summary
                };
                summary
            })
            .collect::<Vec<_>>();
        for active in active_sessions {
            if let Some(stored) = sessions
                .iter_mut()
                .find(|stored| stored.session_id == active.session_id)
            {
                *stored = active;
            } else {
                sessions.push(active);
            }
        }
        sessions.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(sessions)
    }

    pub async fn session_history(&self, input: SshCloseInput) -> AppResult<Vec<SshSessionEvent>> {
        validate_workspace_id(&input.workspace_id)?;
        validate_session_id(&input.session_id)?;
        // Hydration is workspace scoped in storage; its preceding flush must
        // also avoid writing another workspace's buffered terminal output.
        let owns_live_session = self
            .sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .get(&input.session_id)
            .is_some_and(|state| state.summary.workspace_id == input.workspace_id);
        if owns_live_session {
            self.flush_session_history(&input.session_id).await?;
        }
        self.terminal_history
            .hydrate(&input.workspace_id, &input.session_id)
            .await
    }

    #[cfg(feature = "ssh-native")]
    pub(super) fn buffer_session_output(&self, session_id: &str, output: &str) -> bool {
        if output.is_empty() {
            return false;
        }
        let (should_flush, workspace_id, connection_id, confirmed) = {
            let Ok(mut sessions) = self.sessions.lock() else {
                return false;
            };
            let Some(state) = sessions.get_mut(session_id) else {
                return false;
            };
            append_history_output(&mut state.pending_output, output);
            let confirmed = state.command_line.observe_output(output);
            (
                state.pending_output.len() >= PERSIST_FLUSH_BYTES && !state.history_flush_running,
                state.summary.workspace_id.clone(),
                state.summary.connection_id.clone(),
                confirmed,
            )
        };
        self.spawn_record_executed_commands(
            workspace_id,
            connection_id,
            session_id.to_string(),
            confirmed,
        );
        should_flush
    }

    /// Flush a session's buffered output to the database on a detached task.
    ///
    /// Persistence must never run inline on the SSH read loop: awaiting the
    /// database write there stalls draining of russh's bounded channel buffer,
    /// which back-pressures the session task and blocks outgoing keystroke
    /// writes. A per-session single-flight flag ensures high-rate output cannot
    /// create an unbounded queue of detached database futures.
    #[cfg(feature = "ssh-native")]
    pub(super) fn spawn_flush_session_history(&self, session_id: &str) {
        let should_spawn = {
            let Ok(mut sessions) = self.sessions.lock() else {
                return;
            };
            let Some(state) = sessions.get_mut(session_id) else {
                return;
            };
            let has_pending = !state.pending_output.is_empty();
            claim_history_flush_slot(&mut state.history_flush_running, has_pending)
        };
        if !should_spawn {
            return;
        }
        let service = self.clone();
        let session_id = session_id.to_string();
        tokio::spawn(async move {
            service.flush_session_history_worker(&session_id).await;
        });
    }

    #[cfg(feature = "ssh-native")]
    async fn flush_session_history_worker(&self, session_id: &str) {
        loop {
            let flush_result = self.flush_session_history(session_id).await;
            let continue_flushing = {
                let Ok(mut sessions) = self.sessions.lock() else {
                    return;
                };
                let Some(state) = sessions.get_mut(session_id) else {
                    return;
                };
                if flush_result.is_err() || state.pending_output.is_empty() {
                    state.history_flush_running = false;
                    false
                } else {
                    true
                }
            };
            if !continue_flushing {
                return;
            }
        }
    }

    #[cfg(feature = "ssh-native")]
    async fn lock_history_writer(
        &self,
        session_id: &str,
    ) -> AppResult<Option<tokio::sync::OwnedMutexGuard<()>>> {
        let writer = self
            .sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .get(session_id)
            .map(|state| state.history_writer.clone());
        let Some(writer) = writer else {
            return Ok(None);
        };
        Ok(Some(writer.lock_owned().await))
    }

    pub(super) async fn flush_session_history(&self, session_id: &str) -> AppResult<()> {
        // A detached writer can already own a batch when close or hydration
        // requests another flush. Serialize taking and appending the batches
        // so those callers observe every earlier write before returning.
        #[cfg(feature = "ssh-native")]
        let Some(_writer) = self.lock_history_writer(session_id).await?
        else {
            return Ok(());
        };
        let pending = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
            let Some(state) = sessions.get_mut(session_id) else {
                return Ok(());
            };
            if state.pending_output.is_empty() {
                return Ok(());
            }
            (
                state.summary.workspace_id.clone(),
                state.summary.connection_id.clone(),
                std::mem::take(&mut state.pending_output),
            )
        };

        if let Err(error) = self
            .terminal_history
            .append_output(&pending.0, session_id, &pending.1, &pending.2)
            .await
        {
            // Re-acquire the lock only on the error path so the guard is not
            // held across the await above (a held `std::sync::MutexGuard` across
            // an await makes the future non-`Send`).
            if let Ok(mut sessions) = self.sessions.lock() {
                if let Some(state) = sessions.get_mut(session_id) {
                    let mut restored = pending.2;
                    restored.push_str(&state.pending_output);
                    state.pending_output.clear();
                    append_history_output(&mut state.pending_output, &restored);
                }
            }
            return Err(error);
        }
        Ok(())
    }

    pub(super) async fn persist_session_summary(&self, session_id: &str) -> AppResult<()> {
        let summary = self
            .sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .get(session_id)
            .map(|state| state.summary.clone());
        if let Some(summary) = summary {
            self.terminal_history.update_session(&summary).await?;
        }
        Ok(())
    }

    pub async fn send_input(&self, input: SshSessionInput) -> AppResult<SshSessionEvent> {
        validate_workspace_id(&input.workspace_id)?;
        validate_session_id(&input.session_id)?;
        if input.data.is_empty() {
            return Err(AppError::Validation(
                "ssh input cannot be empty".to_string(),
            ));
        }

        // Write to native channel if available.
        #[cfg(feature = "ssh-native")]
        {
            let native_handle: Option<NativeSshHandle> = {
                let sessions = self
                    .sessions
                    .lock()
                    .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
                let state =
                    session_for_workspace(&sessions, &input.workspace_id, &input.session_id)?;
                ensure_session_active(state)?;
                state.native_handle.clone()
            };
            if let Some(native) = native_handle {
                native
                    .zmodem
                    .write_input(&native.writer, input.data.clone().into_bytes())
                    .await?;
            }
        }

        let (event, connection_id, executed_commands, executed_at) = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
            let state =
                session_for_workspace_mut(&mut sessions, &input.workspace_id, &input.session_id)?;
            ensure_session_active(state)?;

            let now = Utc::now().to_rfc3339();
            let executed_commands = state.command_line.accept(&input.data);
            // PTY input may be an unechoed password or a single keystroke.
            // Only output belongs in the log, including on the mock transport.
            let event = SshSessionEvent {
                session_id: input.session_id.clone(),
                kind: "output".to_string(),
                data: "Input accepted by SSH PTY stream.\r\n".to_string(),
                created_at: now.clone(),
            };
            #[cfg(not(feature = "ssh-native"))]
            {
                record_session_event(state, event.clone());
                append_history_output(&mut state.pending_output, &event.data);
            }
            state.summary.updated_at = now.clone();
            (
                event,
                state.summary.connection_id.clone(),
                executed_commands,
                now,
            )
        };
        self.record_executed_commands(
            &input.workspace_id,
            &connection_id,
            &input.session_id,
            executed_commands,
            &executed_at,
        )
        .await;
        #[cfg(not(feature = "ssh-native"))]
        self.flush_session_history(&input.session_id).await?;
        Ok(event)
    }

    pub async fn resize(&self, input: SshResizeInput) -> AppResult<SshSessionEvent> {
        validate_workspace_id(&input.workspace_id)?;
        validate_session_id(&input.session_id)?;
        validate_pty_size(input.cols, input.rows)?;
        let started = Instant::now();
        let fields = serde_json::json!({
            "cols": input.cols,
            "rows": input.rows,
        });

        // Propagate resize to native channel.
        #[cfg(feature = "ssh-native")]
        {
            let native_handle: Option<NativeSshHandle> = {
                let sessions = self
                    .sessions
                    .lock()
                    .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
                let state =
                    session_for_workspace(&sessions, &input.workspace_id, &input.session_id)?;
                ensure_session_active(state)?;
                state.native_handle.clone()
            };
            if let Some(native) = native_handle {
                let _ = native
                    .writer
                    .window_change(input.cols as u32, input.rows as u32, 0, 0)
                    .await;
            }
        }

        let event = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
            let state =
                session_for_workspace_mut(&mut sessions, &input.workspace_id, &input.session_id)?;
            ensure_session_active(state)?;

            let now = Utc::now().to_rfc3339();
            state.summary.cols = input.cols;
            state.summary.rows = input.rows;
            state.summary.updated_at = now.clone();
            let event = SshSessionEvent {
                session_id: input.session_id.clone(),
                kind: "resize".to_string(),
                data: format!("PTY resized to {}x{}.\r\n", input.cols, input.rows),
                created_at: now,
            };
            record_session_event(state, event.clone());
            event
        };
        self.persist_session_summary(&input.session_id).await?;
        unfour_diag::log_operation_event(
            "ssh_pty_resize",
            "ssh",
            "resize",
            "ok",
            Some(started.elapsed().as_millis()),
            None,
            fields,
        );
        Ok(event)
    }

    // Return the persisted, disconnected summary for a session that was already
    // closed and dropped from memory, so a repeated close is idempotent.
    pub(super) async fn persisted_disconnected_summary(
        &self,
        workspace_id: &str,
        session_id: &str,
    ) -> AppResult<SshSessionSummary> {
        match self
            .terminal_history
            .get_session(workspace_id, session_id)
            .await?
        {
            Some(mut summary) => {
                summary.status = "disconnected".to_string();
                summary.reconnect_attempt = 0;
                Ok(summary)
            }
            None => Err(AppError::NotFound("ssh session".to_string())),
        }
    }

    pub async fn close_session(&self, input: SshCloseInput) -> AppResult<SshSessionSummary> {
        validate_workspace_id(&input.workspace_id)?;
        validate_session_id(&input.session_id)?;
        let started = Instant::now();
        unfour_diag::log_operation_event(
            "ssh_disconnect_started",
            "ssh",
            "close_session",
            "started",
            None,
            None,
            serde_json::json!({}),
        );

        #[cfg(feature = "ssh-native")]
        let native_handle = self.detach_native_session(&input.workspace_id, &input.session_id)?;

        // Close the native transport outside the mutex lock.
        #[cfg(feature = "ssh-native")]
        if let Some(native) = native_handle {
            let _ = native.writer.close().await;
            let handle = native.handle;
            let _ = handle
                .disconnect(russh::Disconnect::ByApplication, "session closed", "en")
                .await;
        }

        // Mark the session disconnected and read back its summary. The lock block
        // ends (releasing the guard) before any await, keeping the future `Send`.
        let found: Option<SshSessionSummary> = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
            match sessions.get_mut(&input.session_id) {
                Some(state) if state.summary.workspace_id == input.workspace_id => {
                    if state.summary.status != "disconnected" {
                        let now = Utc::now().to_rfc3339();
                        state.intentional_close = true;
                        state.summary.status = "disconnected".to_string();
                        state.summary.reconnect_attempt = 0;
                        state.summary.updated_at = now;
                        append_history_output(&mut state.pending_output, "SSH session closed.\r\n");
                    }
                    Some(state.summary.clone())
                }
                _ => None,
            }
        };

        // Idempotent path: the entry was already closed and dropped from memory,
        // so return the persisted disconnected summary. The lock is already
        // released here, so this await does not hold a `std::sync::MutexGuard`.
        let mut summary = match found {
            Some(summary) => summary,
            None => {
                return self
                    .persisted_disconnected_summary(&input.workspace_id, &input.session_id)
                    .await;
            }
        };

        #[cfg(feature = "ssh-native")]
        self.emit_terminal_payload(
            &input.workspace_id,
            &input.session_id,
            "",
            Some("disconnected"),
            0,
        );
        // The transport is already gone and intentional_close is set. Persist
        // the transcript, then drop memory even when that write fails. The
        // history failure is a response warning; it cannot undo the disconnect
        // or turn a completed close into an apparent connection failure.
        let flush_result = self.flush_session_history(&input.session_id).await;
        let update_result = self.terminal_history.update_session(&summary).await;
        self.sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .remove(&input.session_id);
        if let Err(error) = flush_result.and(update_result) {
            unfour_diag::log_operation_event(
                "ssh_disconnect_history_failed",
                "ssh",
                "close_session",
                "error",
                Some(started.elapsed().as_millis()),
                Some(unfour_diag::app_error_kind(&error)),
                serde_json::json!({ "status": &summary.status }),
            );
            summary.warnings.push("SSH_HISTORY_RECORD_FAILED".into());
        }
        unfour_diag::log_operation_event(
            "ssh_disconnected",
            "ssh",
            "close_session",
            "ok",
            Some(started.elapsed().as_millis()),
            None,
            serde_json::json!({ "status": &summary.status }),
        );
        Ok(summary)
    }

    pub async fn cancel_reconnect(
        &self,
        input: SshReconnectCancelInput,
    ) -> AppResult<SshSessionSummary> {
        validate_workspace_id(&input.workspace_id)?;
        validate_session_id(&input.session_id)?;

        #[cfg(feature = "ssh-native")]
        let native_handle = self.detach_native_session(&input.workspace_id, &input.session_id)?;

        // Close the native transport outside the mutex lock. Match
        // `close_session`: shut the channel writer, then send an SSH-level
        // disconnect so the transport is torn down gracefully instead of being
        // dropped mid-stream (#11).
        #[cfg(feature = "ssh-native")]
        if let Some(native) = native_handle {
            let _ = native.writer.close().await;
            let handle = native.handle;
            let _ = handle
                .disconnect(russh::Disconnect::ByApplication, "session closed", "en")
                .await;
        }

        // Mark disconnected, persist terminal output, then drop the in-memory
        // entry so the session map cannot grow without bound (#4). The entry is
        // removed unconditionally even when persistence fails, so a persistence
        // error cannot leak the session.
        let mut summary = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?;
            let state =
                session_for_workspace_mut(&mut sessions, &input.workspace_id, &input.session_id)?;
            let now = Utc::now().to_rfc3339();
            state.intentional_close = true;
            state.summary.status = "disconnected".to_string();
            state.summary.reconnect_attempt = 0;
            state.summary.updated_at = now.clone();
            append_history_output(&mut state.pending_output, "SSH reconnect cancelled.\r\n");
            state.summary.clone()
        };
        #[cfg(feature = "ssh-native")]
        self.emit_terminal_payload(
            &input.workspace_id,
            &input.session_id,
            "",
            Some("disconnected"),
            0,
        );
        let flush_result = self.flush_session_history(&input.session_id).await;
        let update_result = self.terminal_history.update_session(&summary).await;
        self.sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .remove(&input.session_id);
        if flush_result.and(update_result).is_err() {
            summary.warnings.push("SSH_HISTORY_RECORD_FAILED".into());
        }
        Ok(summary)
    }

    pub async fn export_log(&self, input: SshLogExportInput) -> AppResult<SshLogExport> {
        validate_workspace_id(&input.workspace_id)?;
        validate_session_id(&input.session_id)?;
        // Fast path: a live session still holds its structured event log in
        // memory, so export directly from there.
        if let Some(state) = self
            .sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .get(&input.session_id)
        {
            if state.summary.workspace_id == input.workspace_id {
                return Ok(build_ssh_log_export(
                    &state.summary.session_id,
                    &state.events,
                ));
            }
        }
        // Closed session: the in-memory entry was dropped to bound memory, so
        // export the persisted, redacted terminal output instead.
        let history = self
            .terminal_history
            .hydrate(&input.workspace_id, &input.session_id)
            .await?;
        if history.is_empty() {
            return Err(AppError::NotFound("ssh session".to_string()));
        }
        Ok(build_ssh_log_export(&input.session_id, &history))
    }

    pub fn capability_summary(&self) -> serde_json::Value {
        let transport = if cfg!(feature = "ssh-native") {
            "russh-native"
        } else {
            "simulated"
        };
        serde_json::json!({
            "status": "terminal-streaming",
            "transport": transport,
            "features": [
                "connection-metadata-crud",
                "credential-ref-boundary",
                "password-auth-session",
                "private-key-auth-session",
                "no-auth-session",
                "host-key-tofu",
                "host-key-fingerprint-management",
                "graceful-close",
                "session-close",
                "redacted-log-export",
                "pty-channel",
                "terminal-streaming",
                "resize-propagation"
            ]
        })
    }
    // -----------------------------------------------------------------------
    // Simulated connect (non ssh-native path)
    // -----------------------------------------------------------------------

    #[cfg(not(feature = "ssh-native"))]
    pub(super) async fn connect_simulated(
        &self,
        connection: &SshConnection,
        input: &SshConnectInput,
    ) -> AppResult<SshSessionSummary> {
        let now = Utc::now().to_rfc3339();
        let session_id = unfour_core::id::new_id();
        let cols = input.cols.unwrap_or(120).clamp(20, 300);
        let rows = input.rows.unwrap_or(32).clamp(8, 100);
        let summary = SshSessionSummary {
            zmodem_offered: false,
            warnings: Vec::new(),
            session_id: session_id.clone(),
            workspace_id: connection.workspace_id.clone(),
            connection_id: connection.id.clone(),
            status: "connected".to_string(),
            reconnect_attempt: 0,
            auth_kind: connection.auth_kind.clone(),
            host: connection.host.clone(),
            username: connection.username.clone(),
            cols,
            rows,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        let state = SshSessionState {
            summary: summary.clone(),
            events: vec![SshSessionEvent {
                session_id: session_id.clone(),
                kind: "output".to_string(),
                data: format!(
                    "Connected to {}@{} with {} auth. PTY {}x{} allocated.\r\n",
                    summary.username, summary.host, summary.auth_kind, cols, rows
                ),
                created_at: now,
            }],
            command_line: SshCommandLineTracker::new(),
            pending_output: String::new(),
            intentional_close: false,
        };

        self.sessions
            .lock()
            .map_err(|_| AppError::Config("ssh session lock poisoned".to_string()))?
            .insert(session_id, state);

        Ok(summary)
    }
}
