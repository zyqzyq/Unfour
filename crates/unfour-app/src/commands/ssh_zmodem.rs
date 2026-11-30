use crate::AppState;
use tauri::State;
use unfour_core::{
    models::{SshZmodemCancelInput, SshZmodemSessionInput, SshZmodemStartInput, SshZmodemTransfer},
    AppResult,
};

#[tauri::command]
pub async fn ssh_zmodem_state(
    input: SshZmodemSessionInput,
    state: State<'_, AppState>,
) -> AppResult<Option<SshZmodemTransfer>> {
    state.command_bus.ssh_zmodem_state(input)
}

#[tauri::command]
pub async fn ssh_zmodem_start(
    input: SshZmodemStartInput,
    state: State<'_, AppState>,
) -> AppResult<SshZmodemTransfer> {
    state.command_bus.ssh_zmodem_start(input)
}

#[tauri::command]
pub async fn ssh_zmodem_cancel(
    input: SshZmodemCancelInput,
    state: State<'_, AppState>,
) -> AppResult<SshZmodemTransfer> {
    state.command_bus.ssh_zmodem_cancel(input)
}
