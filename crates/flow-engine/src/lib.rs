mod definitions;
pub mod expression;
mod external;
mod redis_history;
mod reference_graph;
mod runner;
mod storage;
pub use storage::input_secret_values;
mod validation;
pub use validation::validate as validate_definition;
mod wait_until;

use serde_json::Value;
use std::{
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex},
};
use tokio_util::sync::CancellationToken;
use unfour_core::{models::*, AppResult};
use unfour_local_storage::LocalDb;

pub type FlowFuture<'a, T> = Pin<Box<dyn Future<Output = AppResult<T>> + Send + 'a>>;

/// Transient provenance for run history and capability-owned records.
/// Never serialized. Clones share provenance within a run; each invocation
/// allocates a fresh context even when started through a cloned service.
#[derive(Clone, Default)]
pub struct FlowPersistenceContext {
    secrets: Arc<Mutex<Vec<String>>>,
    run_step: Option<(String, String)>,
    recording_interrupt: CancellationToken,
}
impl FlowPersistenceContext {
    /// Interrupt only optional records after an external result is available.
    /// The capability itself and the Flow journal have separate lifetimes.
    pub fn recording_interrupt(&self) -> CancellationToken {
        self.recording_interrupt.clone()
    }

    pub fn run_step(&self) -> Option<(&str, &str)> {
        self.run_step
            .as_ref()
            .map(|(run, step)| (run.as_str(), step.as_str()))
    }

    pub fn extend(&self, values: impl IntoIterator<Item = String>) {
        let mut secrets = self.secrets.lock().expect("persistence secrets lock");
        for value in values {
            if !value.is_empty() && !secrets.contains(&value) {
                secrets.push(value);
            }
        }
    }
    pub(crate) fn values(&self) -> Vec<String> {
        self.secrets
            .lock()
            .expect("persistence secrets lock")
            .clone()
    }
}

/// The command bus implements this port using existing capability services.
/// No UI, Tauri, MCP or capability-engine dependencies are needed here.
pub trait FlowExecutor: Send + Sync {
    /// Capability-owned provenance for the persisted snapshot view only.
    /// Values stay in memory and never become part of the Flow schema.
    fn snapshot_secret_values(&self, _snapshot: &Value) -> AppResult<Vec<String>> {
        Ok(Vec::new())
    }
    fn prepare<'a>(
        &'a self,
        action: &'a FlowAction,
        context: &'a FlowRunInput,
        probe: bool,
    ) -> FlowFuture<'a, Value>;
    fn execute<'a>(
        &'a self,
        action: &'a FlowAction,
        snapshot: &'a Value,
        context: &'a FlowRunInput,
        cancel: CancellationToken,
        persistence: &'a FlowPersistenceContext,
    ) -> FlowFuture<'a, Value>;
}

#[derive(Clone)]
pub struct FlowService {
    db: LocalDb,
    persistence: FlowPersistenceContext,
}

impl FlowService {
    pub fn new(db: LocalDb) -> Self {
        Self {
            db,
            persistence: FlowPersistenceContext::default(),
        }
    }

    pub async fn run(
        &self,
        input: FlowRunInput,
        executor: Arc<dyn FlowExecutor>,
    ) -> AppResult<FlowRun> {
        self.run_at_revision(input, executor, None).await
    }

    /// Check and execute the same owned definition, without a later reload.
    pub async fn run_at_revision(
        &self,
        input: FlowRunInput,
        executor: Arc<dyn FlowExecutor>,
        expected_revision: Option<i64>,
    ) -> AppResult<FlowRun> {
        if !input.confirm_effects {
            return Err(unfour_core::AppError::ConfirmationRequired {
                message: "Flow may perform remote side effects; cancellation does not undo them"
                    .into(),
                details: serde_json::json!({"flowId": input.flow_id}),
            });
        }
        let definition = self.get(&input.workspace_id, &input.flow_id).await?;
        if expected_revision.is_some_and(|revision| revision != definition.revision) {
            return Err(expression::invalid("FLOW_CONFIRMATION_STALE"));
        }
        validation::validate(&definition)?;
        let now = chrono::Utc::now().to_rfc3339();
        let mut run = FlowRun {
            id: unfour_core::id::new_id(),
            workspace_id: input.workspace_id.clone(),
            flow_id: input.flow_id.clone(),
            steps: definition
                .steps
                .iter()
                .map(|s| FlowStepRun {
                    step_id: s.id.clone(),
                    status: FlowStepRunStatus::Pending,
                    duration_ms: 0,
                    attempts: vec![],
                    error: None,
                    started_at: None,
                    next_check_at: None,
                    output: None,
                })
                .collect(),
            definition,
            context: input,
            resources: serde_json::json!({}),
            status: FlowRunStatus::Running,
            error: None,
            started_at: now,
            finished_at: None,
        };
        let manual_secrets = run.context.secret_input_names.clone();
        let validated_inputs = (|| -> AppResult<()> {
            validation::resolve_inputs(&run.definition, &mut run.context.inputs)?;
            let inputs = run
                .context
                .inputs
                .as_object()
                .ok_or_else(|| expression::invalid("FLOW_INPUTS_OBJECT_REQUIRED"))?;
            if manual_secrets.iter().any(|name| !inputs.contains_key(name)) {
                return Err(expression::invalid("FLOW_UNKNOWN_SECRET_INPUT"));
            }
            if serde_json::to_vec(inputs)?.len() > 262_144 {
                return Err(expression::invalid("FLOW_INVALID_INPUTS"));
            }
            Ok(())
        })();
        // Rejected input validation cannot establish which values a misspelled
        // manual secret name intended to protect. Persist no raw runtime inputs.
        if validated_inputs.is_err() {
            run.context.inputs = serde_json::json!({});
        }
        // Validate manual names separately, but redact schema secrets even in rejected runs.
        for field in &run.definition.inputs {
            if field.secret && !run.context.secret_input_names.contains(&field.name) {
                run.context.secret_input_names.push(field.name.clone());
            }
        }
        // Never inherit transient provenance from another invocation.
        let service = Self::new(self.db.clone());
        let prepared = async {
            validated_inputs?;
            for step in &run.definition.steps {
                let (action, probe) = match &step.node {
                    FlowNode::Action { action } => (action, false),
                    FlowNode::Poll { probe, .. } | FlowNode::WaitUntil { probe, .. } => {
                        (probe, true)
                    }
                    _ => continue,
                };
                let snapshot = executor.prepare(action, &run.context, probe).await?;
                service
                    .persistence
                    .extend(executor.snapshot_secret_values(&snapshot)?);
                run.resources[&step.id] = snapshot;
                if serde_json::to_vec(&run.resources)?.len() > 2_097_152 {
                    return Err(expression::invalid("FLOW_RESOURCE_SNAPSHOT_TOO_LARGE"));
                }
            }
            Ok(())
        }
        .await;
        if let Err(error) = prepared {
            for step in &mut run.steps {
                step.status = FlowStepRunStatus::Skipped;
            }
            run.status = FlowRunStatus::ValidationFailed;
            run.error = Some(runner::error_code(&error));
            run.finished_at = Some(chrono::Utc::now().to_rfc3339());
        }
        service.insert_run(&run).await?;
        let response = self.get_run(&run.workspace_id, &run.id).await?;
        if run.status == FlowRunStatus::Running {
            tokio::spawn(async move {
                let outcome = service.execute_run(&mut run, executor).await;
                if let Err(error) = outcome {
                    let code = runner::error_code(&error);
                    run.status = if runner::local_result_error(&code) {
                        FlowRunStatus::Interrupted
                    } else {
                        FlowRunStatus::Failed
                    };
                    run.error = Some(code);
                }
                for step in &mut run.steps {
                    if step.status == FlowStepRunStatus::Pending {
                        step.status = FlowStepRunStatus::Skipped;
                    } else if step.status == FlowStepRunStatus::Running
                        && run.status == FlowRunStatus::Interrupted
                    {
                        step.status = FlowStepRunStatus::Interrupted;
                        step.error = run.error.clone();
                        step.next_check_at = None;
                    }
                }
                run.finished_at = Some(chrono::Utc::now().to_rfc3339());
                // A failed final write leaves a leased running record; reads recover it as interrupted.
                let _ = service.persist_run(&run).await;
            });
        }
        Ok(response)
    }
}
