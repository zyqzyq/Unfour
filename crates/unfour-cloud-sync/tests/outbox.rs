use std::sync::atomic::{AtomicUsize, Ordering};
use std::{future::Future, pin::Pin, sync::Arc};

use chrono::{DateTime, Utc};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::SqliteConnection;
use unfour_cloud_sync::{Clock, IdGenerator, SyncOutboxHook, SyncRepository};
use unfour_command_bus::{CommandBus, CommandBusExtensions, TransactionalCommandHook};
use unfour_core::domain::{CommandContext, DomainMutation};
use unfour_core::models::{ApiRequestInput, KeyValue, WorkspaceVariableInput};
use unfour_core::{AppError, AppResult};
use unfour_local_storage::LocalDb;

mod support;
use support::create_registry_binding;

#[path = "outbox/entity_mutations.rs"]
mod entity_mutations;
#[path = "outbox/flow_definitions.rs"]
mod flow_definitions;
#[path = "outbox/ssh_tasks.rs"]
mod ssh_tasks;
#[path = "outbox/variable_secrets.rs"]
mod variable_secrets;
#[path = "outbox/worker_wakeups.rs"]
mod worker_wakeups;

struct FixedClock;

impl Clock for FixedClock {
    fn now(&self) -> DateTime<Utc> {
        "2026-07-27T12:00:00Z".parse().expect("fixed time")
    }
}

#[derive(Default)]
struct SequenceIds(AtomicUsize);

impl IdGenerator for SequenceIds {
    fn next_id(&self) -> String {
        format!("operation-{}", self.0.fetch_add(1, Ordering::SeqCst))
    }
}

fn variable(id: Option<String>, key: &str, value: &str, secret: bool) -> WorkspaceVariableInput {
    WorkspaceVariableInput {
        id,
        key: key.into(),
        value: value.into(),
        is_secret: secret,
        is_enabled: true,
        description: Some("metadata".into()),
        sort_order: 0,
    }
}

fn api_request(
    workspace_id: &str,
    collection_id: &str,
    parent_folder_id: Option<String>,
) -> ApiRequestInput {
    ApiRequestInput {
        workspace_id: workspace_id.into(),
        name: Some("Secret request".into()),
        parent_folder_id,
        collection_id: Some(collection_id.into()),
        auth_json: Some(r#"{"type":"bearer","token":"raw-auth-secret"}"#.into()),
        method: "POST".into(),
        url: "https://example.test?api_key=raw-url-secret".into(),
        headers: vec![KeyValue {
            key: "Authorization".into(),
            value: "Bearer raw-header-secret".into(),
            enabled: true,
        }],
        query: vec![KeyValue {
            key: "token".into(),
            value: "raw-query-secret".into(),
            enabled: true,
        }],
        body: Some(r#"{"token":"raw-body-secret"}"#.into()),
        body_kind: "json".into(),
        timeout_ms: Some(9_999),
        pre_request_script: Some("console.log('pre')".into()),
        post_response_script: Some("console.log('post')".into()),
        script_schema_version: 1,
        multipart_parts: vec![],
        temporary_variables: vec![KeyValue {
            key: "runtime".into(),
            value: "raw-runtime-secret".into(),
            enabled: true,
        }],
    }
}

async fn database() -> LocalDb {
    let options = SqliteConnectOptions::new()
        .filename(":memory:")
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .expect("sqlite");
    let db = LocalDb::from_pool(pool);
    db.migrate().await.expect("core migrations");
    unfour_cloud_sync_storage::migrate(db.pool())
        .await
        .expect("pro migrations");
    db
}

async fn hooked_bus(
    trailing_hooks: Vec<Arc<dyn TransactionalCommandHook>>,
) -> (CommandBus, LocalDb, String) {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.expect("seed bus");
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let ids: Arc<dyn IdGenerator> = Arc::new(SequenceIds::default());
    let clock: Arc<dyn Clock> = Arc::new(FixedClock);
    let repository = SyncRepository::new(db.pool().clone());
    create_registry_binding(
        &repository,
        &db,
        "account-1",
        0,
        &workspace_id,
        "cloud-1",
        ids.as_ref(),
        clock.as_ref(),
    )
    .await
    .expect("binding");
    repository
        .activate_account("account-1", 0, clock.now())
        .await
        .expect("active account");
    sqlx::query("DELETE FROM cloud_sync_outbox")
        .execute(db.pool())
        .await
        .unwrap();
    let hook = Arc::new(SyncOutboxHook::new(ids, clock, None));
    let mut hooks: Vec<Arc<dyn TransactionalCommandHook>> = vec![hook];
    hooks.extend(trailing_hooks);
    let bus = CommandBus::from_db_with_extensions(db.clone(), CommandBusExtensions::new(hooks))
        .await
        .expect("hooked bus");
    (bus, db, workspace_id)
}

async fn outbox_row(db: &LocalDb, entity_id: &str) -> (String, String, Option<String>) {
    sqlx::query_as(
        r#"
        SELECT entity_type, operation, parent_entity_id
        FROM cloud_sync_outbox WHERE entity_id = ?1
        ORDER BY created_at DESC LIMIT 1
        "#,
    )
    .bind(entity_id)
    .fetch_one(db.pool())
    .await
    .expect("outbox row")
}

async fn clear_outbox(db: &LocalDb) {
    sqlx::query("DELETE FROM cloud_sync_outbox")
        .execute(db.pool())
        .await
        .unwrap();
}

async fn outbox_len(db: &LocalDb) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox")
        .fetch_one(db.pool())
        .await
        .unwrap()
}

struct RejectingHook;

impl TransactionalCommandHook for RejectingHook {
    fn on_mutations<'a>(
        &'a self,
        _connection: &'a mut SqliteConnection,
        _context: &'a CommandContext,
        _mutations: &'a [DomainMutation],
    ) -> Pin<Box<dyn Future<Output = AppResult<()>> + Send + 'a>> {
        Box::pin(async { Err(AppError::Config("reject after outbox".into())) })
    }
}

#[tokio::test]
async fn later_hook_failure_rolls_back_business_data_and_outbox() {
    let (bus, db, workspace_id) = hooked_bus(vec![Arc::new(RejectingHook)]).await;
    bus.workspace_variable_create(
        workspace_id.clone(),
        variable(None, "ROLLBACK", "value", false),
    )
    .await
    .expect_err("reject command");
    let business: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM workspace_variables WHERE workspace_id = ?1 AND key = 'ROLLBACK'",
    )
    .bind(workspace_id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    let outbox: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!((business, outbox), (0, 0));
}

#[tokio::test]
async fn in_flight_then_local_edit_keeps_one_latest_head_and_old_failure_cannot_clobber_it() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    let created = bus
        .workspace_variable_create(
            workspace_id.clone(),
            variable(None, "COLLISION", "first", false),
        )
        .await
        .unwrap();
    let repository = SyncRepository::new(db.pool().clone());
    let now: DateTime<Utc> = "2026-07-27T12:00:00Z".parse().unwrap();
    let entries = repository
        .due_outbox("account-1", "cloud-1", now, 10)
        .await
        .unwrap();
    let old_operation = entries[0].operation_id.clone();
    repository
        .mark_in_flight(
            &repository
                .binding("account-1", &entries[0].local_workspace_id)
                .await
                .unwrap()
                .unwrap(),
            &entries,
            "worker-1",
            now,
        )
        .await
        .unwrap();

    bus.workspace_variable_update(
        workspace_id.clone(),
        created.id.clone(),
        variable(Some(created.id.clone()), "COLLISION", "second", false),
    )
    .await
    .unwrap();

    let head: (String, String, String) = sqlx::query_as(
        "SELECT operation_id, status, canonical_payload_json FROM cloud_sync_outbox WHERE account_id = 'account-1' AND entity_id = ?1",
    )
    .bind(&created.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_ne!(head.0, old_operation);
    assert_eq!(head.1, "pending");
    assert!(head.2.contains("second"));
    assert!(!head.2.contains("first"));
    let count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM cloud_sync_outbox WHERE account_id = 'account-1' AND entity_id = ?1",
    )
    .bind(&created.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(count, 1);

    repository
        .mark_not_sent(&entries, "explicit_failure", true, now)
        .await
        .unwrap();
    let after_failure: (String, String) = sqlx::query_as(
        "SELECT operation_id, status FROM cloud_sync_outbox WHERE account_id = 'account-1' AND entity_id = ?1",
    )
    .bind(created.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(after_failure, (head.0, "pending".into()));
}

#[tokio::test]
async fn expired_in_flight_lease_is_recovered_with_the_same_idempotency_key() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    let created = bus
        .workspace_variable_create(workspace_id, variable(None, "LEASE", "value", false))
        .await
        .unwrap();
    let repository = SyncRepository::new(db.pool().clone());
    let started: DateTime<Utc> = "2026-07-27T12:00:00Z".parse().unwrap();
    let entries = repository
        .due_outbox("account-1", "cloud-1", started, 10)
        .await
        .unwrap();
    let operation_id = entries[0].operation_id.clone();
    repository
        .mark_in_flight(
            &repository
                .binding("account-1", &entries[0].local_workspace_id)
                .await
                .unwrap()
                .unwrap(),
            &entries,
            "crashed-worker",
            started,
        )
        .await
        .unwrap();
    let recovered_at: DateTime<Utc> = "2026-07-27T12:01:00Z".parse().unwrap();
    repository
        .recover_expired_leases("account-1", recovered_at)
        .await
        .unwrap();
    let recovered: (String, String, Option<String>) = sqlx::query_as(
        "SELECT operation_id, status, lease_owner FROM cloud_sync_outbox WHERE entity_id = ?1",
    )
    .bind(created.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(recovered, (operation_id, "pending".into(), None));
    let attempt: String =
        sqlx::query_scalar("SELECT status FROM cloud_sync_attempts WHERE operation_id = ?1")
            .bind(entries[0].operation_id.clone())
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(attempt, "uncertain");
}

#[tokio::test]
async fn cascading_deletes_are_due_in_reverse_dependency_order() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    let environment = bus
        .workspace_environment_create(workspace_id.clone(), "Delete Me".into())
        .await
        .unwrap();
    bus.workspace_environment_variable_create(
        workspace_id.clone(),
        environment.id.clone(),
        variable(None, "CHILD", "value", false),
    )
    .await
    .unwrap();
    clear_outbox(&db).await;
    bus.workspace_environment_delete(workspace_id, environment.id)
        .await
        .unwrap();
    let due = SyncRepository::new(db.pool().clone())
        .due_outbox(
            "account-1",
            "cloud-1",
            "2026-07-27T12:00:01Z".parse().unwrap(),
            10,
        )
        .await
        .unwrap();
    assert_eq!(due.len(), 2);
    assert_eq!(due[0].entity_type, "workspaceEnvironmentVariable");
    assert_eq!(due[1].entity_type, "workspaceEnvironment");
}

#[tokio::test]
async fn workspace_delete_enqueues_descendants_before_workspace() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    bus.create_workspace("Keep".into()).await.unwrap();
    let collection = bus
        .api_collection_create(workspace_id.clone(), "Accounts".into())
        .await
        .unwrap();
    let request = bus
        .save_api_request(api_request(&workspace_id, &collection.id, None))
        .await
        .unwrap();
    let environment = bus
        .workspace_environment_create(workspace_id.clone(), "Delete Me".into())
        .await
        .unwrap();
    let env_var = bus
        .workspace_environment_variable_create(
            workspace_id.clone(),
            environment.id.clone(),
            variable(None, "CHILD", "value", false),
        )
        .await
        .unwrap();
    clear_outbox(&db).await;
    bus.delete_workspace(workspace_id.clone()).await.unwrap();
    let due = SyncRepository::new(db.pool().clone())
        .due_outbox(
            "account-1",
            "cloud-1",
            "2026-07-27T12:00:01Z".parse().unwrap(),
            20,
        )
        .await
        .unwrap();
    let types: Vec<&str> = due.iter().map(|entry| entry.entity_type.as_str()).collect();
    assert_eq!(due[0].entity_type, "apiRequest");
    assert_eq!(due[0].entity_id, request.id);
    assert_eq!(due.last().unwrap().entity_type, "workspace");
    assert_eq!(due.last().unwrap().entity_id, workspace_id);
    let env_var_pos = types
        .iter()
        .position(|entity_type| *entity_type == "workspaceEnvironmentVariable")
        .expect("environment variable delete");
    let environment_pos = types
        .iter()
        .position(|entity_type| *entity_type == "workspaceEnvironment")
        .expect("environment delete");
    let collection_pos = types
        .iter()
        .position(|entity_type| *entity_type == "apiCollection")
        .expect("collection delete");
    assert_eq!(due[env_var_pos].entity_id, env_var.id);
    assert!(env_var_pos < environment_pos);
    assert!(env_var_pos < due.len() - 1);
    assert!(collection_pos < due.len() - 1);
    assert!(due.iter().all(|entry| entry.operation == "delete"));
}
