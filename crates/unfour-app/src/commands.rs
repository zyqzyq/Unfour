pub mod flow;
pub use flow::*;
pub mod api;
pub mod app;
pub mod database;
pub mod redis;
pub use redis::*;
pub mod diagnostics;
pub mod environment_exchange;
pub mod mcp;
pub mod secret_store;
pub mod ssh;
pub mod ssh_zmodem;
pub use ssh_zmodem::*;
pub mod temporary_ssh;
pub use temporary_ssh::*;
pub mod workspace;
pub use environment_exchange::*;

pub use api::*;
pub use app::*;
pub use database::*;
pub use diagnostics::*;
pub use mcp::*;
pub use secret_store::*;
pub use ssh::*;
pub use workspace::*;

use std::future::Future;
use std::time::Instant;
use unfour_core::AppResult;

pub(crate) async fn trace_command<T>(
    command_name: &'static str,
    future: impl Future<Output = AppResult<T>>,
) -> AppResult<T> {
    let command_id = unfour_diag::new_command_id();
    let started = Instant::now();
    unfour_diag::log_command_started(command_name, &command_id);
    let result = future.await;
    match &result {
        Ok(_) => unfour_diag::log_command_completed(
            command_name,
            &command_id,
            started.elapsed().as_millis(),
        ),
        Err(error) => unfour_diag::log_command_failed(
            command_name,
            &command_id,
            started.elapsed().as_millis(),
            unfour_diag::app_error_kind(error),
        ),
    }
    result
}
pub mod workspace_bundle;
pub use workspace_bundle::*;
