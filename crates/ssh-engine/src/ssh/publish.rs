//! Shared publication rules for SSH task and interactive SFTP transfers.
use russh_sftp::client::{error::Error, SftpSession};
use russh_sftp::protocol::StatusCode;
use tokio::sync::watch;

#[derive(Debug)]
pub(super) enum PublishError {
    Cancelled,
    Rejected(String),
    Uncertain,
}

fn check_cancel(cancel: &watch::Receiver<bool>) -> Result<(), PublishError> {
    if *cancel.borrow() {
        Err(PublishError::Cancelled)
    } else {
        Ok(())
    }
}

pub(super) async fn publish_download(
    staging: tempfile::TempPath,
    target: std::path::PathBuf,
    overwrite: bool,
    cancel: &watch::Receiver<bool>,
) -> Result<(), PublishError> {
    check_cancel(cancel)?;
    let cancel = cancel.clone();
    tokio::task::spawn_blocking(move || {
        // Queueing work can itself take time. Commit to publication here,
        // immediately before persist enforces the actual overwrite policy.
        check_cancel(&cancel)?;
        if overwrite {
            staging.persist(target)
        } else {
            staging.persist_noclobber(target)
        }
        .map_err(|error| {
            PublishError::Rejected(format!("finalize local download failed: {}", error.error))
        })
    })
    .await
    .map_err(|_| PublishError::Uncertain)?
}

pub(super) fn mutation_error(operation: &str, error: Error) -> PublishError {
    match error {
        Error::Status(ref status)
            if !matches!(
                status.status_code,
                StatusCode::NoConnection | StatusCode::ConnectionLost
            ) =>
        {
            PublishError::Rejected(format!("{operation} failed: {error}"))
        }
        _ => PublishError::Uncertain,
    }
}

async fn regular_target(sftp: &SftpSession, path: &str) -> Result<bool, PublishError> {
    match sftp.symlink_metadata(path).await {
        Ok(attrs) if attrs.file_type().is_file() => Ok(true),
        Ok(_) => Err(PublishError::Rejected(
            "remote upload target must be a regular file".into(),
        )),
        Err(Error::Status(status)) if status.status_code == StatusCode::NoSuchFile => Ok(false),
        Err(error) => Err(PublishError::Rejected(format!(
            "inspect remote upload target failed: {error}"
        ))),
    }
}

pub(super) async fn publish_upload(
    sftp: &SftpSession,
    staging: &str,
    target: &str,
    backup: &str,
    overwrite: bool,
    cancel: &watch::Receiver<bool>,
) -> Result<(), PublishError> {
    check_cancel(cancel)?;
    // SFTP v3 RENAME is no-replace. If the target is absent, do not move
    // anything that another writer might create before our final rename.
    let moved = overwrite && regular_target(sftp, target).await?;
    // LSTAT may have blocked. The first rename starts publication. After
    // that, finish the sequence or preserve any unconfirmed mutation.
    check_cancel(cancel)?;
    if moved {
        sftp.rename(target, backup)
            .await
            .map_err(|error| mutation_error("backup remote upload target", error))?;
        // A directory or symlink could have replaced the file after LSTAT.
        // Never publish over it or remove it as though it were a file.
        if !matches!(regular_target(sftp, backup).await, Ok(true)) {
            restore(sftp, backup, target).await?;
            return Err(PublishError::Rejected(
                "remote upload target changed before publication".into(),
            ));
        }
    }
    if let Err(error) = sftp.rename(staging, target).await {
        let outcome = mutation_error("finalize remote upload", error);
        // A lost acknowledgement can follow a successful rename. Keep the
        // backup and do not issue any further mutation in that case.
        if moved && matches!(outcome, PublishError::Rejected(_)) {
            restore(sftp, backup, target).await?;
        }
        return Err(outcome);
    }
    if moved && sftp.remove_file(backup).await.is_err() {
        unfour_diag::log_operation_event(
            "sftp_upload_backup_cleanup_failed",
            "ssh",
            "remove_upload_backup",
            "error",
            None,
            Some("SFTP_BACKUP_CLEANUP_FAILED"),
            serde_json::json!({}),
        );
    }
    Ok(())
}

async fn restore(sftp: &SftpSession, backup: &str, target: &str) -> Result<(), PublishError> {
    sftp.rename(backup, target)
        .await
        .map_err(|_| PublishError::Uncertain)
}
