//! User-authorized ZMODEM uploads over the existing interactive PTY.
use super::*;
use unfour_core::models::{
    SshZmodemCancelInput, SshZmodemSessionInput, SshZmodemStartInput, SshZmodemTransfer,
};

#[cfg(feature = "ssh-native")]
mod driver;
#[cfg(feature = "ssh-native")]
mod prompt;
#[cfg(feature = "ssh-native")]
mod pty;
#[cfg(feature = "ssh-native")]
pub(super) use pty::Pty;

fn error(code: &str) -> AppError {
    AppError::Validation(code.into())
}

impl SshService {
    #[cfg(feature = "ssh-native")]
    fn with_zmodem<T>(
        &self,
        workspace: &str,
        session: &str,
        action: impl FnOnce(&NativeSshHandle, bool) -> AppResult<T>,
    ) -> AppResult<Option<T>> {
        {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| error("SSH_ZMODEM_UNAVAILABLE"))?;
            if let Some(entry) = sessions.get(session) {
                if entry.summary.workspace_id != workspace
                    || entry.intentional_close
                    || entry.summary.status != "connected"
                {
                    return Ok(None);
                }
                return entry
                    .native_handle
                    .as_ref()
                    .map(|native| action(native, true))
                    .transpose();
            }
        }
        self.temporary_zmodem(workspace, session, action)
    }

    pub fn zmodem_state(
        &self,
        input: SshZmodemSessionInput,
    ) -> AppResult<Option<SshZmodemTransfer>> {
        validate_workspace_id(&input.workspace_id)?;
        #[cfg(feature = "ssh-native")]
        return self.with_zmodem(
            &input.workspace_id,
            &input.session_id,
            |native, writable| {
                Ok(native
                    .zmodem
                    .snapshot(&input.workspace_id, &input.session_id, writable))
            },
        );
        #[cfg(not(feature = "ssh-native"))]
        Ok(None)
    }

    pub fn zmodem_start(&self, input: SshZmodemStartInput) -> AppResult<SshZmodemTransfer> {
        validate_workspace_id(&input.workspace_id)?;
        #[cfg(feature = "ssh-native")]
        {
            let workspace = input.workspace_id.clone();
            let session = input.session_id.clone();
            return self
                .with_zmodem(&workspace, &session, |native, writable| {
                    if !writable {
                        return Err(error("SSH_ZMODEM_BUSY"));
                    }
                    native.zmodem.start(native.writer.clone(), input)
                })?
                .ok_or_else(|| error("SSH_ZMODEM_STALE"));
        }
        #[cfg(not(feature = "ssh-native"))]
        Err(error("SSH_ZMODEM_UNAVAILABLE"))
    }

    pub fn zmodem_cancel(&self, input: SshZmodemCancelInput) -> AppResult<SshZmodemTransfer> {
        validate_workspace_id(&input.workspace_id)?;
        #[cfg(feature = "ssh-native")]
        return self
            .with_zmodem(&input.workspace_id, &input.session_id, |native, _| {
                native.zmodem.cancel(&input)
            })?
            .ok_or_else(|| error("SSH_ZMODEM_STALE"));
        #[cfg(not(feature = "ssh-native"))]
        Err(error("SSH_ZMODEM_UNAVAILABLE"))
    }
}
