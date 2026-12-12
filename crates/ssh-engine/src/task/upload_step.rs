use super::*;
use crate::ssh::publish::{mutation_error, publish_upload, PublishError};

#[cfg(feature = "ssh-native")]
impl NativeTaskDriver {
    pub(super) async fn run_upload_step(
        &mut self,
        step: &SshTaskStep,
        cancel_rx: &mut tokio::sync::watch::Receiver<bool>,
        emit: &mut (dyn FnMut(DriverEvent) + Send),
    ) -> Result<TaskStepResult, TaskStepError> {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let config =
            parse_upload_config(step.config_version, &step.config_json).map_err(|error| {
                TaskStepError::Failed {
                    message: error.to_string(),
                    exit_code: None,
                }
            })?;
        let remote_path = normalize_task_remote_path(&config.remote_path)?;
        unfour_core::local_path::check_runtime(&config.local_path, false).map_err(|code| {
            TaskStepError::Failed {
                message: format!("LOCAL_PATH_UNAVAILABLE:{code}"),
                exit_code: None,
            }
        })?;
        emit(DriverEvent::Output {
            stream: "command".to_string(),
            data: format!("$ upload {} -> {remote_path}\n", config.local_path),
        });
        let mut local = tokio::fs::File::open(&config.local_path)
            .await
            .map_err(|error| TaskStepError::Failed {
                message: format!("open local upload file failed: {error}"),
                exit_code: None,
            })?;
        let total = local
            .metadata()
            .await
            .map_err(|error| TaskStepError::Failed {
                message: format!("read local upload metadata failed: {error}"),
                exit_code: None,
            })?
            .len();
        let sftp = self.sftp().await?;
        if !config.overwrite
            && sftp
                .try_exists(remote_path.clone())
                .await
                .map_err(sftp_step_error("check remote upload target"))?
        {
            return Err(TaskStepError::Failed {
                message: "remote target already exists".to_string(),
                exit_code: None,
            });
        }
        // A definition step ID is shared by concurrent runs. Each attempt owns
        // its staging and backup names, including cleanup after cancellation.
        let attempt_id = uuid::Uuid::new_v4().to_string();
        let temp_path = format!("{remote_path}.unfour-task-uploading-{attempt_id}");
        let mut remote = sftp
            .open_with_flags(
                temp_path.clone(),
                russh_sftp::protocol::OpenFlags::WRITE
                    | russh_sftp::protocol::OpenFlags::CREATE
                    | russh_sftp::protocol::OpenFlags::EXCLUDE,
            )
            .await
            .map_err(|error| {
                task_publish_error(mutation_error("create remote upload file", error))
            })?;
        let started = std::time::Instant::now();
        let mut progress_throttle = TransferProgressThrottle::new();
        let mut transferred = 0_u64;
        let mut buffer = vec![0_u8; 256 * 1024];
        let copy_result = async {
            loop {
                let read = tokio::select! {
                    changed = cancel_rx.changed() => {
                        let _ = changed;
                        return Err(TaskStepError::Cancelled);
                    }
                    result = local.read(&mut buffer) => result.map_err(io_step_error("read local upload file"))?,
                };
                if read == 0 {
                    break;
                }
                tokio::select! {
                    changed = cancel_rx.changed() => {
                        let _ = changed;
                        return Err(TaskStepError::Cancelled);
                    }
                    result = remote.write_all(&buffer[..read]) => {
                        result.map_err(io_step_error("write remote upload file"))?;
                    }
                }
                transferred = transferred.saturating_add(read as u64);
                if progress_throttle.should_emit(std::time::Instant::now()) {
                    emit(transfer_progress("upload", transferred, total, started));
                }
            }
            remote.flush().await.map_err(io_step_error("flush remote upload file"))?;
            remote.shutdown().await.map_err(io_step_error("close remote upload file"))?;
            if transferred != total {
                return Err(TaskStepError::Failed {
                    message: "local upload size changed during transfer".into(),
                    exit_code: None,
                });
            }
            Ok::<(), TaskStepError>(())
        }
        .await;
        if let Err(error) = copy_result {
            // Drop queues the handle close before removing owned staging. A
            // failed cleanup leaves its state unknown; it does not prove that
            // no remote temporary write occurred.
            drop(remote);
            if sftp.remove_file(temp_path).await.is_err() {
                return Err(TaskStepError::OutcomeUncertain {
                    cancelled: matches!(error, TaskStepError::Cancelled),
                });
            }
            return Err(error);
        }
        replace_remote_file(
            &sftp,
            &temp_path,
            &remote_path,
            &attempt_id,
            config.overwrite,
            cancel_rx,
        )
        .await?;
        emit(transfer_progress("upload", total, total, started));
        Ok(TaskStepResult { exit_code: None })
    }
}

#[cfg(feature = "ssh-native")]
async fn replace_remote_file(
    sftp: &russh_sftp::client::SftpSession,
    temp_path: &str,
    target_path: &str,
    attempt_id: &str,
    overwrite: bool,
    cancel: &tokio::sync::watch::Receiver<bool>,
) -> Result<(), TaskStepError> {
    let backup = format!("{target_path}.unfour-task-backup-{attempt_id}");
    let result = publish_upload(sftp, temp_path, target_path, &backup, overwrite, cancel).await;
    if matches!(
        &result,
        Err(PublishError::Cancelled | PublishError::Rejected(_))
    ) && sftp.remove_file(temp_path).await.is_err()
    {
        return Err(TaskStepError::OutcomeUncertain {
            cancelled: matches!(result, Err(PublishError::Cancelled)),
        });
    }
    result.map_err(task_publish_error)
}

pub(super) fn task_publish_error(error: PublishError) -> TaskStepError {
    match error {
        PublishError::Cancelled => TaskStepError::Cancelled,
        PublishError::Uncertain => TaskStepError::OutcomeUncertain { cancelled: false },
        PublishError::Rejected(message) => TaskStepError::Failed {
            message,
            exit_code: None,
        },
    }
}

#[cfg(feature = "ssh-native")]
pub(super) fn sftp_step_error(
    operation: &'static str,
) -> impl FnOnce(russh_sftp::client::error::Error) -> TaskStepError {
    move |error| TaskStepError::Failed {
        message: format!("{operation} failed: {error}"),
        exit_code: None,
    }
}

#[cfg(feature = "ssh-native")]
pub(super) fn io_step_error(
    operation: &'static str,
) -> impl FnOnce(std::io::Error) -> TaskStepError {
    move |error| TaskStepError::Failed {
        message: format!("{operation} failed: {error}"),
        exit_code: None,
    }
}

#[cfg(test)]
#[path = "upload_step_tests.rs"]
mod tests;
