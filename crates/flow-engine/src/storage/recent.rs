use super::{decode_run, run_summary, stale_cutoff};
use crate::FlowService;
use sqlx::Row;
use std::collections::HashMap;
use unfour_core::{models::*, AppResult};

impl FlowService {
    pub async fn recent_runs(&self, workspace: &str) -> AppResult<Vec<RecentFlowRun>> {
        self.require_workspace(workspace).await?;
        // Each live definition uses the flow_runs_history index. Rank only IDs
        // and dates, then read at most three snapshots, all in one statement.
        let rows = sqlx::query(
            r#"WITH recent AS MATERIALIZED (
                SELECT r.id, r.flow_id, r.started_at
                FROM flow_definitions d
                JOIN flow_runs r ON r.id = (
                    SELECT h.id FROM flow_runs h
                    WHERE h.workspace_id = d.workspace_id AND h.flow_id = d.id
                    ORDER BY h.started_at DESC, h.id DESC LIMIT 1
                )
                WHERE d.workspace_id = ?1 AND d.deleted_at IS NULL
                ORDER BY r.started_at DESC, r.id DESC LIMIT 3
            )
            SELECT r.id, r.flow_id, r.status, r.outcome_uncertain, r.started_at,
                   r.finished_at, r.updated_at, r.run_json
            FROM recent JOIN flow_runs r ON r.id = recent.id
            WHERE r.workspace_id = ?1 AND r.flow_id = recent.flow_id
            ORDER BY recent.started_at DESC, recent.id DESC"#,
        )
        .bind(workspace)
        .fetch_all(self.db.pool())
        .await?;
        let cutoff = stale_cutoff();
        let mut runs = Vec::new();
        for row in rows {
            // A damaged or misattributed snapshot cannot be a navigation target.
            let Ok(mut summary) = run_summary(&row) else {
                continue;
            };
            let (Ok(json), Ok(updated_at)) = (
                row.try_get::<&str, _>("run_json"),
                row.try_get::<&str, _>("updated_at"),
            ) else {
                continue;
            };
            let Ok(run) = decode_run(json, workspace, &summary.flow_id, &summary.id) else {
                continue;
            };
            if run.status != summary.status {
                continue;
            }
            // A preview must not rewrite history. Opening the run performs
            // normal lease recovery and records the actual recovery time.
            if summary.status == FlowRunStatus::Running && updated_at < cutoff.as_str() {
                summary.status = FlowRunStatus::Interrupted;
            }
            runs.push(project(summary, &run));
        }
        Ok(runs)
    }
}

fn project(summary: FlowRunSummary, run: &FlowRun) -> RecentFlowRun {
    let records: HashMap<_, _> = run.steps.iter().map(|s| (s.step_id.as_str(), s)).collect();
    let mut decisions = Vec::new();
    let mut other_checks = false;
    for step in &run.definition.steps {
        match &step.node {
            FlowNode::Condition { .. } => {
                decisions.push(
                    records
                        .get(step.id.as_str())
                        .copied()
                        .and_then(recorded_match),
                );
            }
            FlowNode::Poll { .. } | FlowNode::WaitUntil { .. } => other_checks = true,
            FlowNode::Action { action } if action.capability == FlowCapability::Redis => {
                other_checks = true;
            }
            _ => {}
        }
    }
    RecentFlowRun {
        summary,
        definition_revision: run.definition.revision,
        conditions: (!run.definition.steps.is_empty()).then_some(decisions),
        other_checks,
    }
}

fn recorded_match(step: &FlowStepRun) -> Option<bool> {
    let attempt = step.attempts.last();
    if step.status != FlowStepRunStatus::Succeeded
        || step.error.is_some()
        || attempt.is_some_and(|last| last.error.is_some())
    {
        return None;
    }
    // Only old records with no step output may use the final attempt.
    step.output
        .as_ref()
        .or_else(|| attempt?.output.as_ref())?
        .get("matched")?
        .as_bool()
}
