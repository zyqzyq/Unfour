//! Cloud Sync integration suite, organized by behavior rather than implementation size.
//! Shared infrastructure is under `support`; protocol fixtures stay in `contracts.rs`.

#[path = "worker/accounts.rs"]
mod accounts;
#[path = "worker/api_hierarchy.rs"]
mod api_hierarchy;
#[path = "worker/api_retry.rs"]
mod api_retry;
#[path = "worker/concurrent_rounds.rs"]
mod concurrent_rounds;
#[path = "worker/connections.rs"]
mod connections;
#[path = "worker/dead_letter_recovery.rs"]
mod dead_letter_recovery;
#[path = "worker/global_defaults.rs"]
mod global_defaults;
#[path = "worker/hierarchy_conflicts.rs"]
mod hierarchy_conflicts;
#[path = "worker/initial_upload.rs"]
mod initial_upload;
#[path = "worker/orphans.rs"]
mod orphans;
#[path = "worker/pull_cursor.rs"]
mod pull_cursor;
#[path = "worker/push_retry.rs"]
mod push_retry;
#[path = "worker/scheduling.rs"]
mod scheduling;
#[path = "worker/second_device.rs"]
mod second_device;
#[path = "worker/snapshots.rs"]
mod snapshots;
#[path = "worker/ssh_tasks.rs"]
mod ssh_tasks;
#[path = "worker/support/mod.rs"]
mod support;
#[path = "worker/transactions.rs"]
mod transactions;
#[path = "worker/variable_secrets.rs"]
mod variable_secrets;
#[path = "worker/wire_recovery.rs"]
mod wire_recovery;
#[path = "worker/workspace_conflicts.rs"]
mod workspace_conflicts;
