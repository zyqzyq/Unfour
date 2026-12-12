mod read;
mod workspace;

use super::*;

impl CommandBus {
    pub async fn local_data_versions(
        &self,
    ) -> AppResult<Vec<unfour_core::models::LocalDataVersion>> {
        self.db.local_data_versions().await
    }

    pub async fn ephemeral() -> AppResult<Self> {
        let db = LocalDb::connect_ephemeral().await?;
        db.migrate().await?;

        Self::from_db(db).await
    }

    pub async fn from_db_with_secret_store(
        db: LocalDb,
        secret_store: SecretStore,
    ) -> AppResult<Self> {
        Self::from_db_with_secret_store_and_extensions(
            db,
            secret_store,
            CommandBusExtensions::default(),
        )
        .await
    }

    pub async fn from_db_with_secret_store_and_extensions(
        db: LocalDb,
        secret_store: SecretStore,
        extensions: CommandBusExtensions,
    ) -> AppResult<Self> {
        let activity_log = ActivityLogService::new(db.clone());
        let workspace = WorkspaceService::new(db.clone());
        let ssh =
            SshService::new(db.clone(), secret_store.clone()).with_task_log_dir(task_log_dir()?);
        let bus = Self {
            db: db.clone(),
            extensions,
            api_client: ApiClientService::new(db.clone()),
            api_executions: api_execution::ApiExecutionManager::default(),
            activity_log,
            completion_interrupt: tokio_util::sync::CancellationToken::new(),
            database: DatabaseService::new(db.clone())
                .with_secret_store(secret_store.clone())
                .with_tunnel_resolver(std::sync::Arc::new(crate::database_routes::SqlRoutes::new(
                    ssh.clone(),
                    db.clone(),
                ))),
            redis_temporary: None,
            secret_store: secret_store.clone(),
            ssh,
            workspace,
        };
        bus.api_client.redact_legacy_history().await?;
        bus.ensure_default_workspace().await?;
        // Only primary startup performs recovery; MCP/satellite construction skips it.
        if bus.recover_bundle_credentials().await.is_err() {
            tracing::warn!("Workspace backup credential cleanup remains pending");
        }
        Ok(bus)
    }

    /// Construct a `CommandBus` with an in-memory secret store for tests and
    /// local adapters that do not access credentials.
    pub async fn from_db(db: LocalDb) -> AppResult<Self> {
        let secret_store = SecretStore::in_memory("unfour-test");
        Self::from_db_with_secret_store(db, secret_store).await
    }

    pub async fn from_db_with_extensions(
        db: LocalDb,
        extensions: CommandBusExtensions,
    ) -> AppResult<Self> {
        let secret_store = SecretStore::in_memory("unfour-test");
        Self::from_db_with_secret_store_and_extensions(db, secret_store, extensions).await
    }

    /// Construct a `CommandBus` over an existing DB without seeding the
    /// default workspace, backed by the real OS keychain.
    ///
    /// Unlike [`from_db_with_secret_store`](Self::from_db_with_secret_store),
    /// this skips `ensure_default_workspace()` so satellite processes (e.g.
    /// the MCP server) can attach to an already-initialized storage without
    /// re-seeding. The returned bus retains **full write capabilities**; the
    /// `without_seeding` suffix refers only to construction-time seeding,
    /// not to runtime capability. Current callers only exercise reads and
    /// do not create/rotate/delete credentials by convention, not by type.
    pub async fn from_existing_db_without_seeding(db: LocalDb) -> AppResult<Self> {
        Self::from_existing_db_without_seeding_with_extensions(db, CommandBusExtensions::default())
            .await
    }

    /// Construct a write-capable `CommandBus` over an existing DB without
    /// seeding the default workspace, while installing transactional hooks.
    pub async fn from_existing_db_without_seeding_with_extensions(
        db: LocalDb,
        extensions: CommandBusExtensions,
    ) -> AppResult<Self> {
        Self::from_db_without_workspace_seed(
            db,
            SecretStore::new(DEFAULT_SECRET_SERVICE),
            extensions,
        )
        .await
    }

    pub(super) async fn from_db_without_workspace_seed(
        db: LocalDb,
        secret_store: SecretStore,
        extensions: CommandBusExtensions,
    ) -> AppResult<Self> {
        let activity_log = ActivityLogService::new(db.clone());
        let workspace = WorkspaceService::new(db.clone());

        let ssh =
            SshService::new(db.clone(), secret_store.clone()).with_task_log_dir(task_log_dir()?);
        let bus = Self {
            db: db.clone(),
            extensions,
            api_client: ApiClientService::new(db.clone()),
            api_executions: api_execution::ApiExecutionManager::default(),
            activity_log,
            completion_interrupt: tokio_util::sync::CancellationToken::new(),
            database: DatabaseService::new(db.clone())
                .with_secret_store(secret_store.clone())
                .with_tunnel_resolver(std::sync::Arc::new(crate::database_routes::SqlRoutes::new(
                    ssh.clone(),
                    db.clone(),
                ))),
            redis_temporary: None,
            secret_store: secret_store.clone(),
            ssh,
            workspace,
        };
        bus.api_client.redact_legacy_history().await?;
        Ok(bus)
    }

    #[cfg(feature = "ssh-native")]
    pub fn set_terminal_output_callback(
        &self,
        callback: unfour_ssh_engine::TerminalOutputCallback,
    ) {
        self.ssh.set_terminal_output_callback(callback);
    }

    #[cfg(feature = "ssh-native")]
    pub fn set_sftp_transfer_callback(&self, callback: unfour_ssh_engine::SftpTransferCallback) {
        self.ssh.set_sftp_transfer_callback(callback);
    }

    #[cfg(feature = "ssh-native")]
    pub fn set_task_run_callback(&self, callback: unfour_ssh_engine::TaskRunCallback) {
        self.ssh.set_task_run_callback(callback);
    }

    pub async fn system_health(&self) -> AppResult<SystemHealth> {
        Ok(SystemHealth {
            app_name: "Unfour".to_string(),
            storage_ready: true,
            command_bus_ready: true,
            ai_reserved_capabilities: ai_reserved::capability_ids(),
        })
    }
}

fn task_log_dir() -> AppResult<std::path::PathBuf> {
    Ok(unfour_paths::resolve_unfour_paths()
        .map_err(|error| {
            unfour_core::AppError::Config(format!("failed to resolve SSH task log path: {error}"))
        })?
        .logs_dir
        .join("tasks"))
}
