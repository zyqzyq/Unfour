use super::*;
use unfour_core::models::{
    SshTask, SshTaskCancelInput, SshTaskCleanupInput, SshTaskCleanupResult, SshTaskCommandConfig,
    SshTaskDetail, SshTaskDownloadConfig, SshTaskLocalBinding, SshTaskRun, SshTaskRunInput,
    SshTaskSaveInput, SshTaskStep, SshTaskStepInput, SshTaskUploadConfig, SshTasksReorderInput,
};
#[cfg(any(feature = "ssh-native", test))]
use unfour_core::models::{SshTaskRunEvent, SSH_TASK_OUTCOME_UNCERTAIN};

#[cfg(any(feature = "ssh-native", test))]
mod command_step;
#[cfg(feature = "ssh-native")]
pub(in crate::ssh) use command_step::stream::StreamBuffer as TaskOutputBuffer;
mod context;
#[cfg(any(feature = "ssh-native", test))]
mod diagnostics;
#[cfg(any(feature = "ssh-native", test))]
use diagnostics::{redact_driver_output, redact_task_error};
mod domain;
#[cfg(feature = "ssh-native")]
mod download_step;
#[cfg(feature = "ssh-native")]
pub(in crate::ssh) mod ephemeral;
#[cfg(any(feature = "ssh-native", test))]
mod events;
mod log_format;
#[cfg(feature = "ssh-native")]
mod native;
mod owner;
#[cfg(any(feature = "ssh-native", test))]
mod runner;
#[cfg(feature = "ssh-native")]
pub(in crate::ssh) mod shared;
mod storage;
mod template;
#[cfg(feature = "ssh-native")]
pub(in crate::ssh) mod terminal;
#[cfg(feature = "ssh-native")]
mod upload_step;

#[cfg(any(feature = "ssh-native", test))]
use events::*;
#[cfg(feature = "ssh-native")]
use native::*;
#[cfg(any(feature = "ssh-native", test))]
use runner::*;
use template::*;
#[cfg(feature = "ssh-native")]
use upload_step::{io_step_error, sftp_step_error};

#[cfg(feature = "ssh-native")]
pub(super) struct TaskRunRuntime {
    workspace_id: String,
    cancel_tx: tokio::sync::watch::Sender<bool>,
}

impl SshService {
    /// The same enabled template fields used by task execution, for preflight.
    pub fn detected_task_inputs(steps: &[SshTaskStep]) -> AppResult<Vec<String>> {
        detected_inputs(
            &steps
                .iter()
                .filter(|step| step.enabled)
                .cloned()
                .collect::<Vec<_>>(),
        )
    }

    pub async fn run_task(&self, input: SshTaskRunInput) -> AppResult<SshTaskRun> {
        self.run_task_via(input, None).await
    }

    #[cfg(not(feature = "ssh-native"))]
    pub async fn run_temporary_task(
        &self,
        _input: SshTaskRunInput,
        _handle: &str,
    ) -> AppResult<SshTaskRun> {
        Err(AppError::Validation("TEMPORARY_NATIVE_REQUIRED".into()))
    }

    #[cfg(not(feature = "ssh-native"))]
    pub async fn run_temporary_task_with_mode(
        &self,
        _input: SshTaskRunInput,
        _handle: &str,
        _mode: &str,
    ) -> AppResult<SshTaskRun> {
        Err(AppError::Validation("TEMPORARY_NATIVE_REQUIRED".into()))
    }

    #[cfg(not(feature = "ssh-native"))]
    pub fn is_temporary_task_run(&self, _workspace: &str, _id: &str) -> bool {
        false
    }

    pub async fn run_task_via(
        &self,
        input: SshTaskRunInput,
        temporary_handle: Option<&str>,
    ) -> AppResult<SshTaskRun> {
        validate_workspace_id(&input.workspace_id)?;
        let temporary = temporary_handle
            .map(|id| self.temporary_tunnel(&input.workspace_id, id))
            .transpose()?;
        let detail = self.get_task(&input.workspace_id, &input.task_id).await?;
        let mut secret_values = task_secret_values(&input.inputs, &input.secret_input_names)?;
        let connection_id = input
            .connection_id
            .clone()
            .or_else(|| {
                detail
                    .local_binding
                    .as_ref()
                    .and_then(|binding| binding.default_connection_id.clone())
            })
            .or_else(|| {
                detail
                    .local_binding
                    .as_ref()
                    .and_then(|binding| binding.last_used_connection_id.clone())
            })
            .ok_or_else(|| {
                AppError::Validation("SSH task run requires a connection".to_string())
            })?;
        let connection = self
            .get_connection(&input.workspace_id, &connection_id)
            .await?;
        if input.context.is_some() {
            if let Some(reference) = &connection.credential_ref {
                secret_values.push(reference.clone());
                match self
                    .secret_store
                    .read_secret(input.workspace_id.clone(), reference.clone())
                    .await
                {
                    Ok(secret) if !secret.is_empty() => secret_values.push(secret),
                    Ok(_) => {}
                    // Fail closed for recall without changing background authentication semantics.
                    Err(_) => secret_values.extend(
                        input
                            .inputs
                            .values()
                            .filter(|value| !value.is_empty())
                            .cloned(),
                    ),
                }
            }
        }
        let context = context::run_context(&input, &detail, &secret_values)?;
        prepare_output_secrets(&mut secret_values);
        let steps = resolve_enabled_steps(&detail.steps, &input.inputs)?;
        if steps.is_empty() {
            return Err(AppError::Validation(
                "SSH task has no enabled steps".to_string(),
            ));
        }

        #[cfg(not(feature = "ssh-native"))]
        {
            let _ = (connection, steps, secret_values, context, temporary);
            return Err(AppError::Unsupported(
                "SSH task execution requires a build with the ssh-native feature".to_string(),
            ));
        }

        #[cfg(feature = "ssh-native")]
        {
            // Validate every transfer before the first remote command can have side effects.
            ephemeral::validate_task_transfer_paths(&steps)?;
            self.record_task_connection_use(&input.workspace_id, &detail.task.id, &connection_id)
                .await?;
            let run_id = unfour_core::id::new_id();
            let log_path = self.task_log_path(&run_id)?;
            let owner = owner::RunOwner::acquire(self.task_owner_file(&run_id)?)?;
            let mut log = TaskLogWriter::create(&log_path)?;
            let run = SshTaskRun {
                legacy_recovery_available: false,
                context,
                warnings: Vec::new(),
                id: run_id.clone(),
                workspace_id: input.workspace_id.clone(),
                task_id: detail.task.id.clone(),
                connection_id: Some(connection_id),
                status: "running".to_string(),
                started_at: Utc::now().to_rfc3339(),
                finished_at: None,
                error_message: None,
                log_path: log_path.to_string_lossy().to_string(),
            };
            self.insert_task_run(&run).await?;
            let started_event = run_event(&run.id, &run.task_id, "running", None);
            log.write_event(&started_event);
            self.emit_task_run_event(&run.workspace_id, false, &started_event);

            let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
            self.task_runs
                .lock()
                .map_err(|_| AppError::Config("SSH task run lock poisoned".to_string()))?
                .insert(
                    run_id.clone(),
                    TaskRunRuntime {
                        workspace_id: input.workspace_id.clone(),
                        cancel_tx,
                    },
                );

            let service = self.clone();
            let run_for_task = run.clone();
            tokio::spawn(async move {
                let _owner = owner;
                service
                    .execute_task_background(
                        run_for_task,
                        connection,
                        temporary,
                        steps,
                        secret_values,
                        cancel_rx,
                        log,
                    )
                    .await;
            });
            Ok(run)
        }
    }

    pub async fn cancel_task_run(&self, input: SshTaskCancelInput) -> AppResult<SshTaskRun> {
        validate_workspace_id(&input.workspace_id)?;
        #[cfg(feature = "ssh-native")]
        if let Some(run) = self.cancel_temporary_task(&input.workspace_id, &input.run_id)? {
            return Ok(run);
        }
        #[cfg(not(feature = "ssh-native"))]
        {
            let _ = input;
            return Err(AppError::Unsupported(
                "SSH task execution requires a build with the ssh-native feature".to_string(),
            ));
        }
        #[cfg(feature = "ssh-native")]
        {
            let cancel_tx = {
                let runs = self
                    .task_runs
                    .lock()
                    .map_err(|_| AppError::Config("SSH task run lock poisoned".to_string()))?;
                runs.get(&input.run_id)
                    .filter(|runtime| runtime.workspace_id == input.workspace_id)
                    .map(|runtime| runtime.cancel_tx.clone())
            };
            if let Some(sender) = &cancel_tx {
                let _ = sender.send(true);
            }
            let run = self
                .get_task_run(&input.workspace_id, &input.run_id)
                .await?;
            if cancel_tx.is_none() && run.status == "running" {
                return Err(AppError::NotFound(
                    "running SSH task in this process".into(),
                ));
            }
            Ok(run)
        }
    }

    #[cfg(feature = "ssh-native")]
    async fn execute_task_background(
        &self,
        run: SshTaskRun,
        connection: SshConnection,
        temporary: Option<TemporarySshTunnel>,
        steps: Vec<SshTaskStep>,
        secret_values: Vec<String>,
        mut cancel_rx: tokio::sync::watch::Receiver<bool>,
        mut log: TaskLogWriter,
    ) {
        let connection = tokio::select! {
            biased;
            _ = cancel_rx.changed() => None,
            result = NativeTaskDriver::connect(self, &connection, temporary.as_ref()) => Some(result),
        };
        let outcome = match connection {
            Some(Ok(mut driver)) => {
                let run_id = run.id.clone();
                let task_id = run.task_id.clone();
                let outcome = execute_serial(steps, &mut driver, &mut cancel_rx, |runner_event| {
                    let event =
                        task_run_event_from_runner(&run_id, &task_id, runner_event, &secret_values);
                    log.write_event(&event);
                    self.emit_task_run_event(&run.workspace_id, false, &event);
                })
                .await;
                driver.disconnect().await;
                outcome
            }
            Some(Err(message)) => TaskRunOutcome {
                status: "failed".to_string(),
                error: Some(message),
            },
            None => TaskRunOutcome {
                status: "cancelled".into(),
                error: None,
            },
        };

        let outcome = redact_task_run_outcome(outcome, &secret_values);
        let persisted = self.persist_task_outcome(&run, &outcome).await;
        if let Ok(mut runs) = self.task_runs.lock() {
            runs.remove(&run.id);
        }
        if !persisted {
            // The workspace may have been deleted while the task was running.
            return;
        }
        let final_event = run_event(&run.id, &run.task_id, &outcome.status, outcome.error);
        log.write_event(&final_event);
        self.emit_task_run_event(&run.workspace_id, false, &final_event);
        let _ = self
            .cleanup_task_retention(&run.workspace_id, &run.task_id)
            .await;
    }

    #[cfg(any(feature = "ssh-native", test))]
    async fn persist_task_outcome(&self, run: &SshTaskRun, outcome: &TaskRunOutcome) -> bool {
        let finished_at = Utc::now().to_rfc3339();
        let mut delay = std::time::Duration::from_millis(100);
        loop {
            match self.finish_task_run(run, outcome, &finished_at).await {
                Ok(updated) => return updated,
                Err(_) if self.db.pool().is_closed() => return false,
                Err(error) => {
                    // Keep ownership and retry the write only. Reexecuting a
                    // task here could duplicate remote side effects.
                    if delay == std::time::Duration::from_millis(100) {
                        unfour_diag::log_operation_event(
                            "ssh_task_outcome_commit_deferred",
                            "ssh",
                            "finish_task_run",
                            "failed",
                            None,
                            Some(error.code()),
                            serde_json::json!({"run_id":run.id}),
                        );
                    }
                    tokio::time::sleep(delay).await;
                    delay = (delay * 2).min(std::time::Duration::from_secs(5));
                }
            }
        }
    }
}

#[cfg(any(feature = "ssh-native", test))]
fn task_run_event_from_runner(
    run_id: &str,
    task_id: &str,
    runner_event: RunnerEvent,
    secret_values: &[String],
) -> SshTaskRunEvent {
    match runner_event {
        RunnerEvent::StepStarted(step) => {
            step_event(run_id, task_id, &step, "running", None, None, None)
        }
        RunnerEvent::Driver(step, DriverEvent::Output { stream, data }) => output_event(
            run_id,
            task_id,
            &step,
            &stream,
            redact_driver_output(&stream, data, secret_values),
        ),
        RunnerEvent::Driver(step, DriverEvent::Terminal(screen)) => {
            // Only settled stdout enters the task log.
            let mut event = output_event(
                run_id,
                task_id,
                &step,
                "stdout",
                redact_task_secret_values(&screen, secret_values),
            );
            event.kind = "terminal".into();
            event
        }
        RunnerEvent::Driver(step, DriverEvent::Transfer(progress)) => {
            transfer_event(run_id, task_id, &step, &progress)
        }
        RunnerEvent::StepFinished {
            step,
            status,
            duration_ms,
            exit_code,
            error,
        } => step_event(
            run_id,
            task_id,
            &step,
            &status,
            Some(duration_ms),
            exit_code,
            error.map(|value| redact_task_error(value, secret_values)),
        ),
    }
}

#[cfg(any(feature = "ssh-native", test))]
fn redact_task_run_outcome(outcome: TaskRunOutcome, secret_values: &[String]) -> TaskRunOutcome {
    TaskRunOutcome {
        status: outcome.status,
        error: outcome
            .error
            .map(|value| redact_task_error(value, secret_values)),
    }
}

#[cfg(test)]
#[path = "../task_tests/mod.rs"]
mod task_tests;
