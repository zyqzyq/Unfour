use crate::{
    definitions::decode_definition,
    expression::{invalid, redact},
    FlowService,
};
use serde_json::Value;
use sqlx::Row;
use unfour_core::{models::*, AppError, AppResult};

mod recent;

fn stale_cutoff() -> String {
    (chrono::Utc::now() - chrono::Duration::seconds(30)).to_rfc3339()
}

fn run_summary(row: &sqlx::sqlite::SqliteRow) -> AppResult<FlowRunSummary> {
    Ok(FlowRunSummary {
        id: row.try_get("id")?,
        flow_id: row.try_get("flow_id")?,
        status: serde_json::from_value(Value::String(row.try_get("status")?))?,
        outcome_uncertain: row.try_get("outcome_uncertain")?,
        started_at: row.try_get("started_at")?,
        finished_at: row.try_get("finished_at")?,
    })
}

impl FlowService {
    async fn require_workspace(&self, workspace: &str) -> AppResult<()> {
        crate::definitions::require_workspace_on(&mut *self.db.pool().acquire().await?, workspace)
            .await
    }
    pub async fn list_summaries(&self, workspace: &str) -> AppResult<Vec<FlowSummary>> {
        self.require_workspace(workspace).await?;
        // Metadata-only records may omit the embedded identity. Never project
        // a name from a document that explicitly belongs to another row.
        // SQLite picks the first duplicate member, unlike serde's typed
        // decoder, so reject ambiguous metadata before projecting its name.
        let rows = sqlx::query(
            r#"SELECT id, workspace_id, revision, json_extract(definition_json, '$.name') AS name
               FROM flow_definitions
               WHERE workspace_id = ? AND deleted_at IS NULL
                 AND CASE WHEN json_valid(definition_json) THEN
                     json_type(definition_json, '$.name') = 'text'
                     AND NOT EXISTS (
                         SELECT 1 FROM json_each(definition_json) AS field
                         WHERE field.key IN ('id', 'workspaceId', 'revision', 'name')
                         GROUP BY field.key
                         HAVING count(*) > 1 OR CASE field.key
                             WHEN 'id' THEN field.type != 'text' OR field.value != flow_definitions.id
                             WHEN 'workspaceId' THEN field.type != 'text' OR field.value != workspace_id
                             WHEN 'revision' THEN field.type != 'integer' OR field.value != revision
                         END
                     )
                 END
               ORDER BY updated_at DESC"#,
        )
            .bind(workspace).fetch_all(self.db.pool()).await?;
        rows.iter()
            .map(|row| {
                Ok(FlowSummary {
                    id: row.try_get("id")?,
                    workspace_id: row.try_get("workspace_id")?,
                    name: row.try_get("name")?,
                    revision: row.try_get("revision")?,
                })
            })
            .collect()
    }

    pub async fn list(&self, workspace: &str) -> AppResult<Vec<FlowDefinition>> {
        self.require_workspace(workspace).await?;
        let rows = sqlx::query("SELECT id, revision, definition_json FROM flow_definitions WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC").bind(workspace).fetch_all(self.db.pool()).await?;
        rows.iter()
            .map(|row| decode_definition(row, workspace))
            .collect()
    }
    pub async fn get(&self, workspace: &str, id: &str) -> AppResult<FlowDefinition> {
        self.require_workspace(workspace).await?;
        let row = sqlx::query(
            "SELECT id, revision, definition_json FROM flow_definitions WHERE workspace_id = ? AND id = ? AND deleted_at IS NULL",
        )
        .bind(workspace)
        .bind(id)
        .fetch_optional(self.db.pool())
        .await?
        .ok_or_else(|| AppError::NotFound("flow".into()))?;
        decode_definition(&row, workspace)
    }
    pub async fn list_runs(&self, workspace: &str, flow: &str) -> AppResult<Vec<FlowRunSummary>> {
        Ok(self.list_runs_page(workspace, flow, 100, None).await?.runs)
    }
    pub async fn list_runs_page(
        &self,
        workspace: &str,
        flow: &str,
        limit: u32,
        cursor: Option<&str>,
    ) -> AppResult<FlowRunPage> {
        self.require_workspace(workspace).await?;
        if !(1..=100).contains(&limit) {
            return Err(invalid("FLOW_INVALID_PAGE_LIMIT"));
        }
        self.recover_stale(workspace).await?;
        // Resolve the cursor within the selected workspace and flow. The ordering
        // remains stable when newer runs are inserted between page requests.
        let cursor_start: Option<String> = match cursor {
            Some(id) => Some(sqlx::query_scalar("SELECT started_at FROM flow_runs WHERE workspace_id = ? AND flow_id = ? AND id = ?")
                .bind(workspace).bind(flow).bind(id).fetch_optional(self.db.pool()).await?
                .ok_or_else(|| AppError::NotFound("flow run cursor".into()))?),
            None => None,
        };
        let rows = sqlx::query("SELECT id, flow_id, status, outcome_uncertain, started_at, finished_at FROM flow_runs WHERE workspace_id = ? AND flow_id = ? AND (? IS NULL OR started_at < ? OR (started_at = ? AND id < ?)) ORDER BY started_at DESC, id DESC LIMIT ?")
            .bind(workspace).bind(flow)
            .bind(cursor_start.as_deref()).bind(cursor_start.as_deref())
            .bind(cursor_start.as_deref()).bind(cursor)
            .bind(i64::from(limit) + 1)
            .fetch_all(self.db.pool()).await?;
        let mut runs: Vec<FlowRunSummary> =
            rows.iter().map(run_summary).collect::<AppResult<_>>()?;
        let has_more = runs.len() > limit as usize;
        runs.truncate(limit as usize);
        let next_cursor = has_more.then(|| runs.last().unwrap().id.clone());
        Ok(FlowRunPage { runs, next_cursor })
    }
    pub async fn get_run(&self, workspace: &str, id: &str) -> AppResult<FlowRun> {
        self.require_workspace(workspace).await?;
        self.recover_stale(workspace).await?;
        let row = sqlx::query(
            "SELECT flow_id, run_json FROM flow_runs WHERE workspace_id = ? AND id = ?",
        )
        .bind(workspace)
        .bind(id)
        .fetch_optional(self.db.pool())
        .await?
        .ok_or_else(|| AppError::NotFound("flow run".into()))?;
        decode_run(
            row.try_get("run_json")?,
            workspace,
            row.try_get("flow_id")?,
            id,
        )
    }
    pub async fn cancel(&self, workspace: &str, id: &str) -> AppResult<FlowRun> {
        self.require_workspace(workspace).await?;
        sqlx::query("UPDATE flow_runs SET cancel_requested = 1 WHERE workspace_id = ? AND id = ? AND status = 'running'").bind(workspace).bind(id).execute(self.db.pool()).await?;
        self.get_run(workspace, id).await
    }
    pub(crate) async fn heartbeat(&self, run: &FlowRun) -> AppResult<bool> {
        let cancel: Option<i64> = sqlx::query_scalar("UPDATE flow_runs SET updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'running' RETURNING cancel_requested").bind(chrono::Utc::now().to_rfc3339()).bind(&run.workspace_id).bind(&run.id).fetch_optional(self.db.pool()).await?;
        Ok(cancel != Some(0))
    }
    async fn recover_stale(&self, workspace: &str) -> AppResult<()> {
        // A per-run heartbeat is safe across desktop and future satellite processes.
        let cutoff = stale_cutoff();
        let finished_at = chrono::Utc::now().to_rfc3339();
        // An expired lease must still close even if its snapshot is damaged.
        // Preserve unreadable bytes and recover other runs in the same update.
        sqlx::query(
            r#"UPDATE flow_runs
               SET finished_at = ?1, status = 'interrupted',
                   run_json = CASE WHEN typeof(run_json) = 'text' AND json_valid(run_json)
                       THEN json_set(run_json, '$.status', 'interrupted', '$.error', 'FLOW_INTERRUPTED', '$.finishedAt', ?1)
                       ELSE run_json END
               WHERE workspace_id = ?2 AND status = 'running' AND updated_at < ?3"#,
        )
        .bind(&finished_at)
        .bind(workspace)
        .bind(cutoff)
        .execute(self.db.pool())
        .await?;
        Ok(())
    }
    pub(crate) async fn insert_run(&self, run: &FlowRun) -> AppResult<()> {
        let result = sqlx::query("INSERT INTO flow_runs (id, workspace_id, flow_id, status, run_json, started_at, updated_at, finished_at) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS(SELECT 1 FROM flow_definitions AS definition JOIN workspaces AS workspace ON workspace.id = definition.workspace_id WHERE definition.workspace_id = ? AND definition.id = ? AND definition.deleted_at IS NULL AND workspace.deleted_at IS NULL)").bind(&run.id).bind(&run.workspace_id).bind(&run.flow_id).bind(run.status.as_str()).bind(safe_run(run, &self.persistence.values())?).bind(&run.started_at).bind(&run.started_at).bind(&run.finished_at).bind(&run.workspace_id).bind(&run.flow_id).execute(self.db.pool()).await?;
        if result.rows_affected() != 1 {
            return Err(AppError::NotFound("flow".into()));
        }
        Ok(())
    }
    pub(crate) async fn persist_run(&self, run: &FlowRun) -> AppResult<()> {
        let result = sqlx::query("UPDATE flow_runs SET status = ?, run_json = ?, finished_at = ?, updated_at = ? WHERE workspace_id = ? AND id = ? AND status = 'running'").bind(run.status.as_str()).bind(safe_run(run, &self.persistence.values())?).bind(&run.finished_at).bind(chrono::Utc::now().to_rfc3339()).bind(&run.workspace_id).bind(&run.id).execute(self.db.pool()).await?;
        if result.rows_affected() == 0 {
            return Err(invalid("FLOW_RUN_LEASE_LOST"));
        }
        Ok(())
    }

    pub(crate) fn omit_attempt_input(&self, attempt: &mut FlowAttempt) {
        // Keep scrubbing these values elsewhere in the run after removing their source.
        let mut secrets = Vec::new();
        collect_secrets(&std::mem::take(&mut attempt.input), &mut secrets);
        self.persistence.extend(secrets);
    }
}
fn decode_run(row: &str, workspace: &str, flow: &str, id: &str) -> AppResult<FlowRun> {
    let mut run: FlowRun = serde_json::from_str(row)?;
    // Both navigation summaries and on-demand details must belong to the
    // selected row, including its embedded definition and invocation.
    if run.id != id
        || run.workspace_id != workspace
        || run.flow_id != flow
        || run.definition.workspace_id != workspace
        || run.definition.id != flow
        || run.context.workspace_id != workspace
        || run.context.flow_id != flow
    {
        return Err(AppError::NotFound("flow run".into()));
    }
    if run.status == FlowRunStatus::Interrupted {
        for step in &mut run.steps {
            if step.status == FlowStepRunStatus::Running {
                step.status = FlowStepRunStatus::Interrupted;
                step.next_check_at = None;
                step.error = Some("FLOW_INTERRUPTED".into());
            } else if step.status == FlowStepRunStatus::Pending {
                step.status = FlowStepRunStatus::Skipped;
            }
        }
    }
    Ok(run)
}
/// Input provenance for capability-owned histories as well as the Flow journal.
/// The runner merges definition and caller-supplied secret names before prepare.
pub fn input_secret_values(input: &FlowRunInput) -> Vec<String> {
    let mut secrets = Vec::new();
    collect_secrets(&input.inputs, &mut secrets);
    for name in &input.secret_input_names {
        if let Some(value) = input.inputs.get(name) {
            collect_secret_leaves(value, &mut secrets);
        }
    }
    secrets.retain(|value| !value.is_empty());
    secrets
}

fn safe_run(run: &FlowRun, persistence_secrets: &[String]) -> AppResult<String> {
    let mut value: Value = serde_json::to_value(run)?;
    let private_redis_inputs = crate::redis_history::protect_history(run, &mut value);
    // Invalid invocation payloads have no reliable field boundaries for secret
    // names. Retain only the validation error, never their raw contents.
    if !run.context.inputs.is_object() {
        value["context"]["inputs"] = Value::String("<redacted>".into());
    }
    // This list contains input names, not secret values. Keep it out of generic redaction.
    let secret_input_names = value["context"]["secretInputNames"].take();
    let mut secrets = persistence_secrets.to_vec();
    // A normal runtime input selected as a Redis operand can also be echoed by an
    // earlier or later step. Register its original leaves before the first write.
    for name in private_redis_inputs {
        if let Some(input) = run.context.inputs.get(&name) {
            collect_secret_leaves(input, &mut secrets);
        }
    }
    // Schema flags such as inputs[].secret are metadata, not runtime secrets.
    secrets.extend(input_secret_values(&run.context));
    for key in ["resources", "steps"] {
        collect_secrets(&value[key], &mut secrets);
    }
    for key in &run.context.secret_input_names {
        if run.context.inputs.get(key).is_some() {
            value["context"]["inputs"][key] = Value::String("<redacted>".into());
        }
    }
    let input_schema = value["definition"]["inputs"].take();
    secrets.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    secrets.dedup();
    redact(&mut value);
    value["definition"]["inputs"] = input_schema;
    value["context"]["secretInputNames"] = secret_input_names;
    scrub_values(&mut value["context"]["inputs"], &secrets);
    scrub_values(&mut value["resources"], &secrets);
    if let Some(steps) = value["steps"].as_array_mut() {
        for step in steps {
            scrub_values(&mut step["output"], &secrets);
            if let Some(attempts) = step["attempts"].as_array_mut() {
                for attempt in attempts {
                    scrub_values(&mut attempt["input"], &secrets);
                    scrub_values(&mut attempt["output"], &secrets);
                }
            }
        }
    }
    crate::redis_history::preserve_check_metadata(run, &mut value);
    Ok(serde_json::to_string(&value)?)
}

fn collect_secrets(value: &Value, secrets: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            if map.get("type").and_then(Value::as_str) == Some("api-key")
                || map
                    .get("key")
                    .and_then(Value::as_str)
                    .is_some_and(crate::expression::sensitive)
            {
                if let Some(value) = map.get("value") {
                    collect_secret_leaves(value, secrets);
                }
            }
            for (key, value) in map {
                if crate::expression::sensitive(key) {
                    collect_secret_leaves(value, secrets);
                } else {
                    collect_secrets(value, secrets);
                }
            }
        }
        Value::Array(values) => values.iter().for_each(|v| collect_secrets(v, secrets)),
        Value::String(text) => {
            if let Ok(parsed) = serde_json::from_str::<Value>(text) {
                if parsed.is_object() || parsed.is_array() {
                    collect_secrets(&parsed, secrets);
                }
            }
        }
        _ => {}
    }
}
fn collect_secret_leaves(value: &Value, secrets: &mut Vec<String>) {
    match value {
        Value::Object(map) => map.values().for_each(|v| collect_secret_leaves(v, secrets)),
        Value::Array(items) => items.iter().for_each(|v| collect_secret_leaves(v, secrets)),
        Value::Null => {}
        _ => secrets.push(crate::expression::text_value(value)),
    }
}
fn scrub_values(value: &mut Value, secrets: &[String]) {
    match value {
        Value::Object(map) => {
            for value in map.values_mut() {
                scrub_values(value, secrets);
            }
        }
        Value::Array(values) => values.iter_mut().for_each(|v| scrub_values(v, secrets)),
        Value::String(text) => {
            *text = unfour_core::redaction::scrub_secret_values(text, secrets);
        }
        Value::Number(_) | Value::Bool(_) if secrets.contains(&value.to_string()) => {
            *value = Value::String("<redacted>".into());
        }
        _ => {}
    }
}
