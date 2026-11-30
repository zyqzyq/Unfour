use crate::CommandBus;
use unfour_core::{
    models::{SshZmodemCancelInput, SshZmodemSessionInput, SshZmodemStartInput, SshZmodemTransfer},
    AppResult,
};

impl CommandBus {
    pub fn ssh_zmodem_state(
        &self,
        input: SshZmodemSessionInput,
    ) -> AppResult<Option<SshZmodemTransfer>> {
        self.ssh.zmodem_state(input)
    }

    /// Local paths come from a desktop drop or picker for this live PTY.
    pub fn ssh_zmodem_start(&self, input: SshZmodemStartInput) -> AppResult<SshZmodemTransfer> {
        self.ssh.zmodem_start(input)
    }

    pub fn ssh_zmodem_cancel(&self, input: SshZmodemCancelInput) -> AppResult<SshZmodemTransfer> {
        self.ssh.zmodem_cancel(input)
    }
}
