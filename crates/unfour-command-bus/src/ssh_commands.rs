mod sftp;
mod tasks;

use super::*;
use crate::transaction::CommandActivity;
use unfour_core::domain::CommandContext;
use unfour_core::AppError;

impl CommandBus {
    pub async fn list_ssh_connections(
        &self,
        workspace_id: String,
    ) -> AppResult<Vec<SshConnection>> {
        self.ssh.list_connections(workspace_id).await
    }

    /// Run a read-only SSH diagnostic command against a saved connection. The
    /// command is allowlist-validated and output line-redacted by the SSH
    /// engine; this records an activity event (command + exit status only, never
    /// the captured output).
    pub async fn run_ssh_diagnostic(
        &self,
        input: SshDiagnosticInput,
    ) -> AppResult<SshDiagnosticResult> {
        let workspace_id = input.workspace_id.clone();
        let mut result = self.ssh.run_diagnostic(input).await?;
        result.warnings.extend(
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(workspace_id),
                    action: "ssh.diagnostic",
                    target: Some(result.connection_id.clone()),
                    details: serde_json::json!({
                        "command": result.command,
                        "exitStatus": result.exit_status,
                        "truncated": result.truncated,
                    }),
                },
                "ssh",
                "run_diagnostic",
            )
            .await,
        );
        Ok(result)
    }

    /// Run a one-shot SSH command through the SSH engine. Callers must perform
    /// environment policy and high-risk confirmation before invoking this
    /// method; this boundary records only a redacted/truncated command preview.
    pub async fn run_ssh_command(
        &self,
        input: SshDiagnosticInput,
    ) -> AppResult<SshDiagnosticResult> {
        let workspace_id = input.workspace_id.clone();
        let connection_id = input.connection_id.clone();
        let (command_kind, command_redacted) = command_activity_kind(&input.command);
        let mut result = self.ssh.run_command(input).await?;
        result.warnings.extend(
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(workspace_id),
                    action: "ssh.command",
                    target: Some(connection_id),
                    details: serde_json::json!({
                        "commandKind": command_kind,
                        "commandRedacted": command_redacted,
                        "exitStatus": result.exit_status,
                        "truncated": result.truncated,
                    }),
                },
                "ssh",
                "run_command",
            )
            .await,
        );
        Ok(result)
    }

    pub async fn save_ssh_connection(&self, input: SshConnectionInput) -> AppResult<SshConnection> {
        self.save_ssh_connection_checked(input, None).await
    }

    pub async fn save_ssh_connection_checked(
        &self,
        mut input: SshConnectionInput,
        expected_snapshot: Option<SshConnection>,
    ) -> AppResult<SshConnection> {
        let _credential_guard = self.credential_stage_guard().await?;
        self.track_connection_credential_edit(&input.workspace_id, input.id.as_deref(), "ssh")
            .await?;
        let staged = self.stage_ssh_secret_edit(&mut input).await?;
        let context = CommandContext::local("ssh.connection.save");
        let executor_context = context.clone();
        let service = self.ssh.clone();
        let mut prepared = match service.prepare_connection_save(input).await {
            Ok(prepared) => prepared,
            Err(error) => {
                return self
                    .finish_bundle_credential_edits(&staged, Err(error))
                    .await
            }
        };
        let transaction_input = prepared.take_transaction_input();
        let executor_service = service.clone();
        let result = self
            .execute_domain_command_with_activity_even_without_mutation(
                context,
                |connection: &SshConnection| CommandActivity {
                    workspace_id: Some(connection.workspace_id.clone()),
                    action: "ssh.connection.save",
                    target: Some(connection.id.clone()),
                    details: serde_json::json!({
                        "name": connection.name,
                        "host": connection.host,
                        "authKind": connection.auth_kind,
                        "credentialRef": connection.credential_ref.is_some()
                    }),
                },
                move |connection| {
                    Box::pin(async move {
                        executor_service
                            .save_connection_checked_on(
                                connection,
                                &executor_context,
                                transaction_input,
                                expected_snapshot,
                            )
                            .await
                    })
                },
            )
            .await;
        let result = match result {
            Ok(connection) => Ok(connection),
            Err(error) => {
                if let Err(rollback_error) = service.rollback_connection_save(prepared).await {
                    return Err(AppError::Config(format!(
                        "ssh connection save failed ({error}); secret rollback failed ({rollback_error})"
                    )));
                }
                Err(error)
            }
        };
        self.finish_bundle_credential_edits(&staged, result).await
    }

    pub async fn test_ssh_connection(&self, input: SshConnectionInput) -> AppResult<SshTestResult> {
        self.test_ssh_connection_via(input, None).await
    }

    pub async fn test_ssh_connection_via(
        &self,
        input: SshConnectionInput,
        temporary_handle: Option<&str>,
    ) -> AppResult<SshTestResult> {
        let result = self
            .ssh
            .test_connection_via(input.clone(), temporary_handle)
            .await?;
        // The probe has already been closed. Retrying it does not repeat a
        // committed workspace mutation, so a missing audit record stays an error.
        self.activity_log
            .record(
                Some(&input.workspace_id),
                "ssh.connection.test",
                None,
                serde_json::json!({
                    "host": input.host,
                    "authKind": input.auth_kind,
                    "ok": result.ok
                }),
            )
            .await?;
        Ok(result)
    }

    pub async fn delete_ssh_connection(
        &self,
        workspace_id: String,
        connection_id: String,
    ) -> AppResult<Vec<SshConnection>> {
        let context = CommandContext::local("ssh.connection.delete");
        let executor_context = context.clone();
        let service = self.ssh.clone();
        let executor_service = service.clone();
        let (connections, cleanup) = self
            .execute_domain_command(
                context,
                Some(CommandActivity {
                    workspace_id: Some(workspace_id.clone()),
                    action: "ssh.connection.delete",
                    target: Some(connection_id.clone()),
                    details: serde_json::json!({ "softDelete": true }),
                }),
                move |connection| {
                    Box::pin(async move {
                        executor_service
                            .delete_connection_on(
                                connection,
                                &executor_context,
                                workspace_id,
                                connection_id,
                            )
                            .await
                    })
                },
            )
            .await?;
        service.cleanup_connection_changes(vec![cleanup]).await;
        Ok(connections)
    }

    pub async fn connect_ssh_session(
        &self,
        input: SshConnectInput,
    ) -> AppResult<SshSessionSummary> {
        self.connect_ssh_session_via(input, None).await
    }

    pub async fn connect_ssh_session_via(
        &self,
        input: SshConnectInput,
        temporary_handle: Option<&str>,
    ) -> AppResult<SshSessionSummary> {
        self.connect_ssh_session_from(input, temporary_handle, None)
            .await
    }

    pub async fn connect_ssh_session_from(
        &self,
        input: SshConnectInput,
        temporary_handle: Option<&str>,
        source_session_id: Option<&str>,
    ) -> AppResult<SshSessionSummary> {
        let mut session = self
            .ssh
            .connect_from_session(input.clone(), temporary_handle, source_session_id)
            .await?;
        session.warnings.extend(
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(input.workspace_id),
                    action: "ssh.session.connect",
                    target: Some(session.session_id.clone()),
                    details: serde_json::json!({
                        "connectionId": input.connection_id,
                        "authKind": session.auth_kind,
                        "host": session.host,
                        "pty": {
                            "cols": session.cols,
                            "rows": session.rows
                        }
                    }),
                },
                "ssh",
                "session_connect",
            )
            .await,
        );
        Ok(session)
    }

    pub async fn list_ssh_sessions(
        &self,
        workspace_id: String,
    ) -> AppResult<Vec<SshSessionSummary>> {
        self.ssh.list_sessions(workspace_id).await
    }

    pub async fn ssh_session_history(
        &self,
        input: SshCloseInput,
    ) -> AppResult<Vec<SshSessionEvent>> {
        self.ssh.session_history(input).await
    }

    pub async fn list_ssh_command_history(
        &self,
        query: SshCommandHistoryQuery,
    ) -> AppResult<Vec<SshCommandHistoryEntry>> {
        self.ssh.list_command_history(query).await
    }

    pub async fn send_ssh_input(&self, input: SshSessionInput) -> AppResult<SshSessionEvent> {
        self.ssh.send_input(input).await
    }

    pub async fn resize_ssh_session(&self, input: SshResizeInput) -> AppResult<SshSessionEvent> {
        self.ssh.resize(input).await
    }

    pub async fn close_ssh_session(&self, input: SshCloseInput) -> AppResult<SshSessionSummary> {
        let mut session = self.ssh.close_session(input.clone()).await?;
        session.warnings.extend(
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(input.workspace_id),
                    action: "ssh.session.close",
                    target: Some(input.session_id),
                    details: serde_json::json!({ "status": session.status }),
                },
                "ssh",
                "session_close",
            )
            .await,
        );
        Ok(session)
    }

    pub async fn cancel_ssh_reconnect(
        &self,
        input: SshReconnectCancelInput,
    ) -> AppResult<SshSessionSummary> {
        self.ssh.cancel_reconnect(input).await
    }

    pub async fn export_ssh_log(&self, input: SshLogExportInput) -> AppResult<SshLogExport> {
        let export = self.ssh.export_log(input.clone()).await?;
        // Export only reads session history. Retrying it does not repeat a
        // committed mutation, so a missing audit record stays an error.
        self.activity_log
            .record(
                Some(&input.workspace_id),
                "ssh.session.log_export",
                Some(&input.session_id),
                serde_json::json!({
                    "lineCount": export.line_count,
                    "redacted": export.redacted
                }),
            )
            .await?;
        Ok(export)
    }

    pub async fn get_ssh_host_fingerprint(
        &self,
        input: SshHostKeyInput,
    ) -> AppResult<Option<SshHostFingerprintInfo>> {
        self.ssh.get_host_fingerprint(input).await
    }

    pub async fn reset_ssh_host_fingerprint(
        &self,
        input: SshHostKeyInput,
    ) -> AppResult<SshHostKeyResetResult> {
        let workspace_id = input.workspace_id.clone();
        let host = input.host.clone();
        let port = input.port;
        let deleted = self.ssh.reset_host_fingerprint(input).await?;
        let warnings = if deleted {
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(workspace_id),
                    action: "ssh.host_key.reset",
                    target: Some(format!("{host}:{port}")),
                    details: serde_json::json!({ "host": host, "port": port }),
                },
                "ssh",
                "host_key_reset",
            )
            .await
        } else {
            Vec::new()
        };
        Ok(SshHostKeyResetResult { deleted, warnings })
    }

    pub async fn list_all_ssh_fingerprints(
        &self,
        workspace_id: String,
    ) -> AppResult<Vec<SshHostFingerprintInfo>> {
        self.ssh.list_all_host_fingerprints(workspace_id).await
    }

    pub async fn import_ssh_known_hosts(
        &self,
        input: SshKnownHostsImportInput,
    ) -> AppResult<SshKnownHostsImportResult> {
        let workspace_id = input.workspace_id.clone();
        let mut result = self.ssh.import_known_hosts(input).await?;
        result.warnings.extend(
            self.record_completion_activity(
                CommandActivity {
                    workspace_id: Some(workspace_id),
                    action: "ssh.known_hosts.import",
                    target: None,
                    details: serde_json::json!({
                        "imported": result.imported,
                        "skipped": result.skipped,
                        "errors": result.errors.len(),
                    }),
                },
                "ssh",
                "known_hosts_import",
            )
            .await,
        );
        Ok(result)
    }

    pub async fn export_ssh_known_hosts(
        &self,
        input: SshKnownHostsExportInput,
    ) -> AppResult<SshKnownHostsExportResult> {
        self.ssh.export_known_hosts(input).await
    }

    pub fn reserved_status(&self) -> serde_json::Value {
        serde_json::json!({
            "ssh": self.ssh.capability_summary(),
            "database": self.database.capability_summary(),
            "secrets": self.secret_store.capability_summary()
        })
    }
}
