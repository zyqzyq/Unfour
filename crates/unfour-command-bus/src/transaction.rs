use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use serde_json::Value;
use sqlx::SqliteConnection;
use unfour_core::domain::{
    CommandContext, DomainCommandResult, DomainEntityKey, DomainMutation, MutationOperation,
    MutationOrigin,
};
use unfour_core::AppResult;
use unfour_local_storage::ActivityLogService;

use crate::CommandBus;

pub trait TransactionalCommandHook: Send + Sync {
    /// Runs inside the Command Bus-owned transaction. Implementations must not
    /// commit the connection or perform network requests.
    fn on_mutations<'a>(
        &'a self,
        connection: &'a mut SqliteConnection,
        context: &'a CommandContext,
        mutations: &'a [DomainMutation],
    ) -> Pin<Box<dyn Future<Output = AppResult<()>> + Send + 'a>>;
}

/// Application-layer policy checked immediately before a saved SSH Task can
/// reach the SSH engine. Desktop and MCP install the same guards on their
/// shared Command Bus instead of duplicating execution safety in adapters.
pub trait SshTaskExecutionGuard: Send + Sync {
    fn validate<'a>(
        &'a self,
        workspace_id: &'a str,
        task_id: &'a str,
    ) -> Pin<Box<dyn Future<Output = AppResult<()>> + Send + 'a>>;
}

#[derive(Clone, Default)]
pub struct CommandBusExtensions {
    transactional_hooks: Arc<[Arc<dyn TransactionalCommandHook>]>,
    ssh_task_execution_guards: Arc<[Arc<dyn SshTaskExecutionGuard>]>,
}

impl CommandBusExtensions {
    pub fn new(transactional_hooks: Vec<Arc<dyn TransactionalCommandHook>>) -> Self {
        Self {
            transactional_hooks: transactional_hooks.into(),
            ssh_task_execution_guards: Arc::default(),
        }
    }

    pub fn with_ssh_task_execution_guards(
        mut self,
        guards: Vec<Arc<dyn SshTaskExecutionGuard>>,
    ) -> Self {
        self.ssh_task_execution_guards = guards.into();
        self
    }

    pub fn transactional_hooks(&self) -> &[Arc<dyn TransactionalCommandHook>] {
        &self.transactional_hooks
    }

    pub fn ssh_task_execution_guards(&self) -> &[Arc<dyn SshTaskExecutionGuard>] {
        &self.ssh_task_execution_guards
    }
}

pub(crate) struct CommandActivity {
    pub workspace_id: Option<String>,
    pub action: &'static str,
    pub target: Option<String>,
    pub details: Value,
}

pub(crate) type CommandExecutorFuture<'a, T> =
    Pin<Box<dyn Future<Output = AppResult<DomainCommandResult<T>>> + Send + 'a>>;

impl CommandBus {
    // Domain commands, local route edits and import rehearsals read before
    // writing to the same database. Reserve the writer so SQLite can wait for
    // contention instead of failing a read-to-write lock upgrade. Do not replay
    // closures, hooks or external commands on a lock error.
    pub(crate) async fn begin_local_write(
        &self,
    ) -> AppResult<sqlx::Transaction<'static, sqlx::Sqlite>> {
        Ok(self.db.pool().begin_with("BEGIN IMMEDIATE").await?)
    }

    pub(crate) async fn execute_domain_command<T, F>(
        &self,
        context: CommandContext,
        activity: Option<CommandActivity>,
        executor: F,
    ) -> AppResult<T>
    where
        T: Send,
        F: for<'a> FnOnce(&'a mut SqliteConnection) -> CommandExecutorFuture<'a, T>,
    {
        let mut transaction = self.begin_local_write().await?;
        let outcome = match executor(&mut transaction).await {
            Ok(outcome) => outcome,
            Err(error) => {
                transaction.rollback().await?;
                return Err(error);
            }
        };
        if let Err(error) = self
            .finalize_domain_command(&mut transaction, &context, activity, &outcome, false)
            .await
        {
            transaction.rollback().await?;
            return Err(error);
        }
        transaction.commit().await?;
        if self.cleanup_bundle_garbage().await.is_err() {
            tracing::warn!("Workspace credential cleanup remains pending");
        }
        Ok(outcome.value)
    }

    /// Like [`Self::execute_domain_command`], but builds activity from the
    /// command result so create/import flows can record the primary entity id
    /// and post-execution details inside the same transaction.
    pub(crate) async fn execute_domain_command_with_activity<T, F, A>(
        &self,
        context: CommandContext,
        activity: A,
        executor: F,
    ) -> AppResult<T>
    where
        T: Send,
        A: FnOnce(&T) -> CommandActivity + Send,
        F: for<'a> FnOnce(&'a mut SqliteConnection) -> CommandExecutorFuture<'a, T>,
    {
        self.execute_domain_command_with_activity_policy(context, false, activity, executor)
            .await
    }

    /// Like [`Self::execute_domain_command_with_activity`], but records the
    /// local activity even when the domain operation only changes device-local
    /// state and therefore returns no cloud mutation. Transactional hooks
    /// still run only when mutations are present.
    pub(crate) async fn execute_domain_command_with_activity_even_without_mutation<T, F, A>(
        &self,
        context: CommandContext,
        activity: A,
        executor: F,
    ) -> AppResult<T>
    where
        T: Send,
        A: FnOnce(&T) -> CommandActivity + Send,
        F: for<'a> FnOnce(&'a mut SqliteConnection) -> CommandExecutorFuture<'a, T>,
    {
        self.execute_domain_command_with_activity_policy(context, true, activity, executor)
            .await
    }

    async fn execute_domain_command_with_activity_policy<T, F, A>(
        &self,
        context: CommandContext,
        record_activity_without_mutation: bool,
        activity: A,
        executor: F,
    ) -> AppResult<T>
    where
        T: Send,
        A: FnOnce(&T) -> CommandActivity + Send,
        F: for<'a> FnOnce(&'a mut SqliteConnection) -> CommandExecutorFuture<'a, T>,
    {
        let mut transaction = self.begin_local_write().await?;
        let outcome = match executor(&mut transaction).await {
            Ok(outcome) => outcome,
            Err(error) => {
                transaction.rollback().await?;
                return Err(error);
            }
        };
        let activity = activity(&outcome.value);
        if let Err(error) = self
            .finalize_domain_command(
                &mut transaction,
                &context,
                Some(activity),
                &outcome,
                record_activity_without_mutation,
            )
            .await
        {
            transaction.rollback().await?;
            return Err(error);
        }
        transaction.commit().await?;
        if self.cleanup_bundle_garbage().await.is_err() {
            tracing::warn!("Workspace credential cleanup remains pending");
        }
        Ok(outcome.value)
    }

    async fn finalize_domain_command<T>(
        &self,
        transaction: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        context: &CommandContext,
        activity: Option<CommandActivity>,
        outcome: &DomainCommandResult<T>,
        record_activity_without_mutation: bool,
    ) -> AppResult<()> {
        if outcome.mutations.is_empty() && !record_activity_without_mutation {
            return Ok(());
        }
        if let Some(activity) = activity {
            // Create commands do not know their generated entity id until the
            // executor returns. Derive missing local activity scope from
            // mutations when the caller left target/workspace unset.
            // Single-mutation creates use that entity; multi-mutation local
            // creates (for example default collection + request) use the last
            // Upsert as the primary entity. Bulk callers that need a different
            // target must supply it explicitly or via
            // execute_domain_command_with_activity.
            let created_entity = resolve_created_entity(context, &activity, &outcome.mutations);
            let workspace_id = activity
                .workspace_id
                .as_deref()
                .or_else(|| created_entity.map(|entity| entity.workspace_id.as_str()));
            let target = activity
                .target
                .as_deref()
                .or_else(|| created_entity.map(|entity| entity.entity_id.as_str()));
            ActivityLogService::record_on(
                transaction,
                workspace_id,
                activity.action,
                target,
                activity.details,
            )
            .await?;
        }
        if outcome.mutations.is_empty() {
            return Ok(());
        }
        self.reconcile_bundle_credentials_on(transaction).await?;
        for hook in self.extensions.transactional_hooks() {
            hook.on_mutations(transaction, context, &outcome.mutations)
                .await?;
        }
        Ok(())
    }
}

fn resolve_created_entity<'a>(
    context: &CommandContext,
    activity: &CommandActivity,
    mutations: &'a [DomainMutation],
) -> Option<&'a DomainEntityKey> {
    if context.origin != MutationOrigin::Local || activity.target.is_some() {
        return None;
    }
    if mutations.len() == 1 {
        return Some(&mutations[0].entity);
    }
    mutations
        .iter()
        .rev()
        .find(|mutation| mutation.operation == MutationOperation::Upsert)
        .map(|mutation| &mutation.entity)
}
