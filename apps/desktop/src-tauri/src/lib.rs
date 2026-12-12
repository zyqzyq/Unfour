use std::sync::Arc;

use tokio::sync::mpsc;
use unfour_command_bus::{CommandBus, CommandBusExtensions, DEFAULT_SECRET_SERVICE};
use unfour_core::{AppError, AppResult};
use unfour_local_storage::LocalDb;
use unfour_secret_store::SecretStore;

mod account;
mod sync;
mod telemetry;
mod update;

pub use update::handle_build_metadata_cli;

// Tauri's resource selects Common Controls v6 before the Windows test harness starts.
#[cfg(all(test, target_os = "windows"))]
#[link(name = "resource", kind = "static")]
unsafe extern "C" {}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let config = update::app_config();

    let runtime = match tauri::async_runtime::block_on(initialize_unified_runtime()) {
        Ok(runtime) => runtime,
        Err(error) => {
            report_startup_failure(&error);
            std::process::exit(1);
        }
    };
    let UnifiedDesktopRuntime {
        command_bus,
        account_state,
        sync_state,
        sync_receiver,
        telemetry_state,
    } = runtime;

    // The worker starts only after unified migrations have completed and the
    // command bus owns the SyncOutboxHook. Its first network attempt is gated
    // by account state and entitlement, so signed-out/offline startup remains
    // fully local-first.
    let background_sync = sync_state.service.clone();
    let workspace_change_plugin = sync::workspace_change_plugin(sync_state.service.clone());
    tauri::async_runtime::spawn(async move {
        background_sync.run_background(sync_receiver).await;
    });

    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = update::configure_restart(builder, tauri::Env::default());
    let builder = unfour_app::configure_core_app_with_extensions(
        builder,
        config,
        unfour_app::UnfourAppExtensions::with_prepared_command_bus(command_bus),
    )
    .plugin(workspace_change_plugin)
    .plugin(tauri_plugin_deep_link::init())
    .manage(account_state)
    .manage(sync_state)
    .manage(telemetry_state)
    .manage(update::PendingUpdate::default());
    // Store builds never register the updater plugin. The commands remain in
    // the static handler table but independently reject Store distribution,
    // which provides defense in depth against an NSIS install path.
    let builder = if update::internal_updater_enabled() {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };
    builder
        .invoke_handler(unfour_app::generate_handlers![
            account::account_get_state,
            account::account_begin_sign_in,
            account::account_handle_deep_link,
            account::account_sign_out,
            account::account_open_upgrade,
            account::account_open_web_account,
            sync::cloud_sync_enable,
            sync::cloud_sync_disable,
            sync::cloud_sync_status,
            sync::cloud_sync_global_status,
            sync::cloud_sync_set_global_enabled,
            sync::cloud_sync_diagnostics,
            sync::cloud_sync_now,
            sync::cloud_sync_retry_dead_letter_current_local,
            sync::cloud_sync_use_remote_dead_letter,
            sync::cloud_sync_all,
            sync::cloud_sync_list_workspaces,
            sync::cloud_sync_download,
            sync::cloud_sync_conflicts,
            sync::cloud_sync_keep_local,
            sync::cloud_sync_use_remote,
            telemetry::telemetry_get_preferences,
            telemetry::telemetry_set_enabled,
            telemetry::telemetry_mark_notice_shown,
            telemetry::telemetry_record_active,
            update::get_update_info,
            update::check_for_update,
            update::install_update,
            update::restart_after_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running Unfour");
}

struct UnifiedDesktopRuntime {
    command_bus: CommandBus,
    account_state: account::AccountAppState,
    sync_state: sync::SyncAppState,
    sync_receiver: mpsc::UnboundedReceiver<String>,
    telemetry_state: telemetry::TelemetryAppState,
}

async fn initialize_unified_runtime() -> AppResult<UnifiedDesktopRuntime> {
    let paths = unfour_paths::initialize_unfour_storage()?;
    let db = LocalDb::connect_path(paths.database_path).await?;
    initialize_unified_runtime_with_db(
        db,
        env!("UNFOUR_ACCOUNT_API_URL"),
        env!("UNFOUR_ACCOUNT_WEB_URL"),
        env!("UNFOUR_ACCOUNT_ALLOW_LOOPBACK_HTTP") == "1",
        telemetry::compiled_config()?,
    )
    .await
}

async fn initialize_unified_runtime_with_db(
    db: LocalDb,
    account_api_url: &str,
    account_web_url: &str,
    allow_loopback_http: bool,
    telemetry_config: unfour_telemetry::TelemetryConfig,
) -> AppResult<UnifiedDesktopRuntime> {
    // One compatibility-aware migrator entry point owns both the historical
    // core schema and the migrated Cloud Sync schema.
    unfour_cloud_sync_storage::migrate(db.pool()).await?;

    // Service construction validates only compile-time origins. It does not
    // touch the network or require a signed-in account.
    let account_state =
        account::AccountAppState::new(account_api_url, account_web_url, allow_loopback_http)
            .map_err(|error| AppError::Config(error.code().to_string()))?;
    let account_service = account_state.service();

    let sync_access = sync::SyncAccessGate::default();
    let tokens = sync::AccountTokenProvider::new(account_service, sync_access.clone());
    let transport = unfour_cloud_sync::HttpSyncTransport::new(account_api_url, tokens)
        .map_err(|error| AppError::Config(error.code().to_string()))?;
    let (sync_service, sync_hook, sync_receiver) =
        unfour_cloud_sync::SyncRuntime::build(db.clone(), Arc::new(transport));
    let sync_execution_guard = Arc::new(unfour_cloud_sync::CloudSyncSshTaskExecutionGuard::new(
        db.clone(),
    ));
    let command_bus_extensions = CommandBusExtensions::new(vec![sync_hook])
        .with_ssh_task_execution_guards(vec![sync_execution_guard]);
    let secret_store = SecretStore::new(DEFAULT_SECRET_SERVICE);
    let telemetry_state = telemetry::TelemetryAppState::new(
        unfour_telemetry::TelemetryService::new(db.clone(), secret_store.clone(), telemetry_config),
    );
    let command_bus = CommandBus::from_db_with_secret_store_and_extensions(
        db,
        secret_store,
        command_bus_extensions,
    )
    .await?;

    let sync_service = sync_service.with_command_bus(command_bus.clone());
    Ok(UnifiedDesktopRuntime {
        command_bus,
        account_state,
        sync_state: sync::SyncAppState::new(sync_service, sync_access),
        sync_receiver,
        telemetry_state,
    })
}

fn report_startup_failure(error: &AppError) {
    let message = format!("Unfour failed to start.\n\n{error}");
    eprintln!("{message}");
    #[cfg(windows)]
    {
        fn to_wide(value: &str) -> Vec<u16> {
            use std::os::windows::ffi::OsStrExt;
            std::ffi::OsStr::new(value)
                .encode_wide()
                .chain(std::iter::once(0))
                .collect()
        }
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(
                hwnd: *mut core::ffi::c_void,
                text: *const u16,
                caption: *const u16,
                flags: u32,
            ) -> i32;
        }
        let caption = to_wide("Unfour");
        let text = to_wide(&message);
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                text.as_ptr(),
                caption.as_ptr(),
                0x00000010,
            );
        }
    }
}

#[cfg(test)]
mod unified_runtime_tests {
    use super::*;
    use unfour_cloud_sync::{SyncDependencies, SyncError};
    use unfour_core::models::{SshTaskRunInput, WorkspaceVariableInput};

    fn test_root() -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "unfour-unified-desktop-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock should be after epoch")
                .as_nanos()
        ))
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn local_only_startup_initializes_account_sync_runtime_and_outbox_hook() {
        let root = test_root();
        let db = LocalDb::connect_path(root.join("unfour.sqlite"))
            .await
            .expect("create isolated storage");
        let runtime = initialize_unified_runtime_with_db(
            db.clone(),
            "https://offline-api.example.test",
            "https://offline.example.test",
            false,
            unfour_telemetry::TelemetryConfig::new(
                "0.9.6", "windows", "x86_64", "test", "standard", None,
            )
            .expect("test telemetry config"),
        )
        .await
        .expect("network availability must not gate local startup");

        assert_eq!(runtime.account_state.service().generation(), 0);
        assert!(!runtime.sync_state.access.is_allowed_for(0));
        let workspace_state = runtime
            .command_bus
            .list_workspaces()
            .await
            .expect("local command bus should be ready");
        let workspace_id = workspace_state.active_workspace_id;
        assert!(!workspace_id.is_empty());

        let sync_error = runtime
            .sync_state
            .service
            .status(&workspace_id)
            .await
            .expect_err("signed-out sync should stay behind the access gate");
        assert_eq!(sync_error, SyncError::Unauthorized);

        // Simulate the point after an entitled account has enabled this
        // workspace. Before a binding exists, local-only mutations correctly
        // remain local; once enabled, the installed hook must enqueue them.
        let dependencies = SyncDependencies::default();
        runtime
            .sync_state
            .service
            .repository()
            .activate_account("account-test", 1, dependencies.clock.now())
            .await
            .expect("activate test account context");
        let now = dependencies.clock.now().to_rfc3339();
        sqlx::query(
            r#"INSERT INTO cloud_sync_workspace_bindings (
                 account_id, local_workspace_id, cloud_workspace_id, sync_enabled,
                 state, initial_cursor, generation, created_at, updated_at
               ) VALUES ('account-test', ?1, 'cloud-workspace-test', 1,
                         'active', 0, 1, ?2, ?2)"#,
        )
        .bind(&workspace_id)
        .bind(&now)
        .execute(db.pool())
        .await
        .expect("create enabled Cloud Sync binding fixture");
        sqlx::query(
            r#"INSERT INTO cloud_sync_workspace_ownership (
                 local_workspace_id, account_id, cloud_workspace_id, created_at, updated_at
               ) VALUES (?1, 'account-test', 'cloud-workspace-test', ?2, ?2)"#,
        )
        .bind(&workspace_id)
        .bind(&now)
        .execute(db.pool())
        .await
        .expect("create Cloud Sync ownership fixture");

        sqlx::query(
            r#"INSERT INTO cloud_sync_remote_entity (
                 account_id, cloud_workspace_id, entity_type, entity_id,
                 parent_entity_id, server_version, payload_schema_version,
                 operation, canonical_payload_json, deleted_at, operation_id,
                 compatibility_state, created_at, updated_at
               ) VALUES ('account-test', 'cloud-workspace-test', 'sshTask',
                         'desktop-incomplete-task', NULL, 2, 2, 'upsert', '{}',
                         NULL, 'desktop-future-task', 'deferred_compatibility', ?1, ?1)"#,
        )
        .bind(&now)
        .execute(db.pool())
        .await
        .expect("create incomplete remote SSH Task fixture");
        let task_error = runtime
            .command_bus
            .run_ssh_task(SshTaskRunInput {
                context: None,
                workspace_id: workspace_id.clone(),
                task_id: "desktop-incomplete-task".to_string(),
                connection_id: None,
                inputs: Default::default(),
                secret_input_names: Vec::new(),
            })
            .await
            .expect_err("desktop command path must fail closed before SSH execution");
        assert_eq!(task_error.code(), "SSH_TASK_INCOMPLETE_REMOTE_STATE");

        runtime
            .command_bus
            .workspace_variable_create(
                workspace_id,
                WorkspaceVariableInput {
                    id: None,
                    key: "UNIFIED_DESKTOP_HOOK".to_string(),
                    value: "local".to_string(),
                    is_secret: false,
                    is_enabled: true,
                    description: None,
                    sort_order: 0,
                },
            )
            .await
            .expect("local mutation should commit with SyncOutboxHook");
        let outbox_count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM cloud_sync_outbox WHERE entity_type = 'workspaceVariable'",
        )
        .fetch_one(db.pool())
        .await
        .expect("query Cloud Sync outbox");
        assert_eq!(outbox_count, 1);

        drop(runtime);
        db.pool().close().await;
        let _ = std::fs::remove_dir_all(root);
    }
}
