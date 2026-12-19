use super::*;

#[tokio::test]
async fn flow_definition_reads_require_the_selected_owner_id_and_revision() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let service = FlowService::new(bus.db.clone());
    let flow = service
        .save(definition(
            &workspace,
            json!([{"id":"wait","name":"wait","kind":"wait","durationMs":1,"timeoutMs":1000}]),
        ))
        .await
        .unwrap();
    for (key, value) in [
        ("id", json!("foreign")),
        ("workspaceId", json!("foreign-workspace")),
        ("revision", json!(flow.revision + 1)),
    ] {
        let mut payload = serde_json::to_value(&flow).unwrap();
        payload[key] = value;
        payload["name"] = json!("private-name");
        sqlx::query("UPDATE flow_definitions SET definition_json = ? WHERE id = ?")
            .bind(payload.to_string())
            .bind(&flow.id)
            .execute(bus.db.pool())
            .await
            .unwrap();
        assert!(bus
            .get_flow(workspace.clone(), flow.id.clone())
            .await
            .is_err());
        assert!(bus.list_flows(workspace.clone()).await.is_err());
        assert!(bus
            .list_flow_summaries(workspace.clone())
            .await
            .unwrap()
            .is_empty());
        assert!(service
            .export_definitions_on(&mut *bus.db.pool().acquire().await.unwrap(), &workspace)
            .await
            .is_err());
        assert!(bus.run_flow(request(&workspace, &flow.id)).await.is_err());
        assert!(service
            .list_runs(&workspace, &flow.id)
            .await
            .unwrap()
            .is_empty());
    }
    // A map decoder would keep the second, matching owner and conceal the conflict.
    let json =
        serde_json::to_string(&flow)
            .unwrap()
            .replacen('{', r#"{"workspaceId":"foreign","#, 1);
    sqlx::query("UPDATE flow_definitions SET definition_json = ? WHERE id = ?")
        .bind(json)
        .bind(&flow.id)
        .execute(bus.db.pool())
        .await
        .unwrap();
    let key = unfour_core::domain::DomainEntityKey::new(
        unfour_core::domain::DomainEntityType::FlowDefinition,
        &workspace,
        &flow.id,
    );
    assert!(FlowService::read_definition_snapshot_on(
        &mut *bus.db.pool().acquire().await.unwrap(),
        &key,
    )
    .await
    .is_err());
}

#[tokio::test]
async fn flow_summaries_skip_ambiguous_owners_and_malformed_names() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    for (id, json) in [
        ("ok", r#"{"name":"example"}"#.to_owned()),
        ("no-name", r#"{"name":null}"#.to_owned()),
        ("bad-json", "{".to_owned()),
        (
            "string-revision",
            r#"{"name":"mistyped","revision":"1"}"#.to_owned(),
        ),
        (
            "ambiguous",
            format!(
                r#"{{"workspaceId":"{workspace}","workspaceId":"foreign","name":"private-name"}}"#
            ),
        ),
    ] {
        sqlx::query("INSERT INTO flow_definitions (id,workspace_id,revision,definition_json,updated_at) VALUES (?,?,1,?,'now')")
            .bind(id).bind(&workspace).bind(json).execute(bus.db.pool()).await.unwrap();
    }
    let summaries = bus.list_flow_summaries(workspace).await.unwrap();
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].id, "ok");
}

#[tokio::test]
async fn flow_history_bad_snapshots_do_not_block_recent_or_stale_recovery() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let service = FlowService::new(bus.db.clone());
    for id in ["good", "bad-json", "bad-blob"] {
        let flow = service
            .save(definition(
                &workspace,
                json!([{"id":"wait","name":"wait","kind":"wait","durationMs":1,"timeoutMs":1000}]),
            ))
            .await
            .unwrap();
        let payload = json!({
            "id": id, "workspaceId": workspace, "flowId": flow.id, "definition": flow,
            "context": request(&workspace, &flow.id), "status":"running",
            "resources":{}, "startedAt":"2000", "steps":[]
        });
        sqlx::query("INSERT INTO flow_runs (id, workspace_id, flow_id, status, run_json, started_at, updated_at)
            VALUES (?1, ?2, ?3, 'running', CASE ?1 WHEN 'bad-json' THEN '{' WHEN 'bad-blob' THEN x'FF' ELSE ?4 END, '2000', '2000')")
            .bind(id).bind(&workspace).bind(&flow.id).bind(payload.to_string())
            .execute(bus.db.pool()).await.unwrap();
    }
    let recent = service.recent_runs(&workspace).await.unwrap();
    assert_eq!(recent.len(), 1);
    assert_eq!(recent[0].summary.id, "good");
    assert_eq!(recent[0].summary.status, FlowRunStatus::Interrupted);
    let run = service.get_run(&workspace, "good").await.unwrap();
    assert_eq!(run.status, FlowRunStatus::Interrupted);
    assert_eq!(run.error.as_deref(), Some("FLOW_INTERRUPTED"));
    assert!(service.get_run(&workspace, "bad-json").await.is_err());
    assert!(service.get_run(&workspace, "bad-blob").await.is_err());
}

#[tokio::test]
async fn flow_history_recent_distinct_live_flows_project_only_recorded_decisions() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let other = bus
        .create_workspace("Other flow runs".into())
        .await
        .unwrap();
    let service = FlowService::new(bus.db.clone());
    assert!(bus.list_recent_flow_runs("missing".into()).await.is_err());
    let mut flows = Vec::new();
    for scope in [
        &workspace, &workspace, &workspace, &workspace, &workspace, &other.id,
    ] {
        let flow = service
            .save(definition(
                scope,
                json!([{"id":"wait","name":"wait","kind":"wait","durationMs":20,"timeoutMs":1000}]),
            ))
            .await
            .unwrap();
        flows.push(flow);
    }
    service.save(flows[0].clone()).await.unwrap();
    let branch = |id: &str| {
        json!({
            "id":id, "name":id, "timeoutMs":1000, "kind":"condition",
            "predicate":{"left":false,"op":"eq","right":true}, "ifTrue":"$end", "ifFalse":"$end"
        })
    };
    for (id, index, started) in [
        ("z-old", 0, "01"),
        ("a", 0, "03"),
        ("b", 0, "03"),
        ("c", 1, "03"),
        ("d", 2, "02"),
        ("e", 3, "01"),
        ("deleted", 4, "04"),
        ("foreign", 5, "05"),
    ] {
        let flow = &flows[index];
        let mut snapshot = json!({
            "id":id, "flowId":flow.id, "workspaceId":flow.workspace_id,
            "definition":flow, "context":request(&flow.workspace_id, &flow.id),
            "resources":{"large":"private-resource"}, "status":"succeeded",
            "startedAt":started, "finishedAt":"done", "steps":[]
        });
        if id == "b" {
            snapshot["definition"]["steps"] = json!([
                branch("yes"),
                branch("old"),
                branch("failed"),
                branch("error"),
                branch("invalid"),
                branch("missing"),
                action("redis", "redis", "resource", json!({}))
            ]);
            snapshot["steps"] = json!([
                {"stepId":"old","status":"succeeded","durationMs":0,
                 "attempts":[{"number":1,"durationMs":0,"input":"private-input","output":{"matched":false}}]},
                {"stepId":"yes","status":"succeeded","durationMs":0,"attempts":[],"output":{"matched":true}},
                {"stepId":"failed","status":"failed","durationMs":0,"attempts":[],"output":{"matched":true}},
                {"stepId":"error","status":"succeeded","durationMs":0,"output":{"matched":true},
                 "attempts":[{"number":1,"durationMs":0,"input":{},"error":"fail"}]},
                {"stepId":"invalid","status":"succeeded","durationMs":0,"attempts":[],"output":{"matched":"true"}},
                {"stepId":"redis","status":"succeeded","durationMs":0,"attempts":[],"output":{"matched":true}}
            ]);
        } else if id == "c" {
            snapshot["definition"]["steps"] = json!([]);
        }
        sqlx::query("INSERT INTO flow_runs(id,workspace_id,flow_id,status,run_json,started_at,updated_at,finished_at)
            VALUES (?,?,?,'succeeded',?,?,?,'done')")
            .bind(id).bind(&flow.workspace_id).bind(&flow.id).bind(snapshot.to_string())
            .bind(started).bind(started).execute(bus.db.pool()).await.unwrap();
    }
    service.delete(&workspace, &flows[4].id, 1).await.unwrap();
    let result = bus.list_recent_flow_runs(workspace.clone()).await.unwrap();
    assert_eq!(
        result
            .iter()
            .map(|row| row.summary.id.as_str())
            .collect::<Vec<_>>(),
        ["c", "b", "d"]
    );
    let wire = serde_json::to_value(&result).unwrap();
    assert!(wire[0]["conditions"].is_null());
    assert_eq!(wire[1]["definitionRevision"], 1);
    assert_eq!(
        wire[1]["conditions"],
        json!([true, false, null, null, null, null])
    );
    assert_eq!(wire[1]["otherChecks"], true);
    assert_eq!(wire[2]["conditions"], json!([]));
    assert_eq!(wire[2]["otherChecks"], false);
    assert_eq!(wire[1].as_object().unwrap().len(), 8);
    assert!(!wire.to_string().contains("private-"));
    assert_eq!(bus.list_recent_flow_runs(other.id).await.unwrap().len(), 1);

    // Never expose a bad target or silently substitute a previous success.
    sqlx::query("UPDATE flow_runs SET run_json='invalid' WHERE id='b'")
        .execute(bus.db.pool())
        .await
        .unwrap();
    sqlx::query("UPDATE flow_runs SET run_json=json_set(run_json, '$.definition.workspaceId','wrong') WHERE id='c'")
        .execute(bus.db.pool()).await.unwrap();
    // A user may have already opened the list when the row changed.
    assert!(bus
        .get_flow_run(workspace.clone(), "c".into())
        .await
        .is_err());
    let result = bus.list_recent_flow_runs(workspace).await.unwrap();
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].summary.id, "d");
}

#[tokio::test]
async fn flow_history_reads_columns_without_decoding_snapshots_and_limits_scope() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    for i in 0..102 {
        sqlx::query("INSERT INTO flow_runs (id, workspace_id, flow_id, status, run_json, started_at, updated_at, finished_at) VALUES (?, ?, 'deleted-flow', 'succeeded', 'invalid snapshot', ?, 'heartbeat', '2026-09-21T01:00:00Z')")
            .bind(format!("run-{i:03}")).bind(&workspace).bind(format!("2026-09-21T00:{:02}:{:02}Z", i / 60, i % 60)).execute(bus.db.pool()).await.unwrap();
    }
    let summaries = bus
        .list_flow_runs(workspace.clone(), "deleted-flow".into())
        .await
        .unwrap();
    assert_eq!(summaries.len(), 100);
    assert_eq!(summaries[0].id, "run-101");
    assert_eq!(summaries[99].id, "run-002");
    let first_page = bus
        .list_flow_runs_page(workspace.clone(), "deleted-flow".into(), 100, None)
        .await
        .unwrap();
    assert_eq!(first_page.runs.len(), 100);
    assert_eq!(first_page.next_cursor.as_deref(), Some("run-002"));
    sqlx::query("INSERT INTO flow_runs (id, workspace_id, flow_id, status, run_json, started_at, updated_at) VALUES ('new-run', ?, 'deleted-flow', 'succeeded', 'invalid snapshot', '2026-09-21T02:00:00Z', 'heartbeat')")
        .bind(&workspace).execute(bus.db.pool()).await.unwrap();
    let second_page = bus
        .list_flow_runs_page(
            workspace.clone(),
            "deleted-flow".into(),
            100,
            first_page.next_cursor,
        )
        .await
        .unwrap();
    assert_eq!(
        second_page
            .runs
            .iter()
            .map(|run| run.id.as_str())
            .collect::<Vec<_>>(),
        vec!["run-001", "run-000"]
    );
    assert_eq!(second_page.next_cursor, None);
    assert!(bus
        .list_flow_runs_page(
            workspace.clone(),
            "deleted-flow".into(),
            100,
            Some("missing".into())
        )
        .await
        .is_err());
    assert!(bus
        .list_flow_runs_page(
            "other".into(),
            "deleted-flow".into(),
            100,
            Some("run-002".into())
        )
        .await
        .is_err());
    let value = serde_json::to_value(&summaries[0]).unwrap();
    assert_eq!(value.as_object().unwrap().len(), 5);
    assert_eq!(value["status"], "succeeded");
    assert_eq!(value["finishedAt"], "2026-09-21T01:00:00Z");
    assert!(bus
        .get_flow_run(workspace.clone(), "run-101".into())
        .await
        .is_err());
    assert!(bus
        .list_flow_runs("other".into(), "deleted-flow".into())
        .await
        .is_err());
    let other = bus.create_workspace("Other history".into()).await.unwrap();
    assert!(bus
        .list_flow_runs(other.id, "deleted-flow".into())
        .await
        .unwrap()
        .is_empty());
    assert!(bus
        .list_flow_runs(workspace, "other".into())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn flow_history_pagination_breaks_equal_timestamps_by_id() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    for id in ["a", "b", "c"] {
        sqlx::query("INSERT INTO flow_runs (id, workspace_id, flow_id, status, run_json, started_at, updated_at) VALUES (?, ?, 'flow', 'succeeded', 'invalid snapshot', '2026-09-21T00:00:00Z', 'heartbeat')")
            .bind(id).bind(&workspace).execute(bus.db.pool()).await.unwrap();
    }
    let mut cursor = None;
    for expected in ["c", "b", "a"] {
        let page = bus
            .list_flow_runs_page(workspace.clone(), "flow".into(), 1, cursor)
            .await
            .unwrap();
        assert_eq!(page.runs[0].id, expected);
        cursor = page.next_cursor;
    }
    assert_eq!(cursor, None);
}

#[tokio::test]
async fn flow_history_preserves_exact_snapshot_finish_time_after_completion_and_deletion() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let service = FlowService::new(bus.db.clone());
    let flow = service
        .save(definition(
            &workspace,
            json!([{"id":"wait","name":"wait","kind":"wait","durationMs":20,"timeoutMs":1000}]),
        ))
        .await
        .unwrap();
    let run = service
        .run(request(&workspace, &flow.id), Arc::new(Driver::default()))
        .await
        .unwrap();
    let summary = bus
        .list_flow_runs(workspace.clone(), flow.id.clone())
        .await
        .unwrap();
    assert_eq!(summary[0].status, FlowRunStatus::Running);
    assert_eq!(summary[0].finished_at, None);
    let done = finished(&bus, &run).await;
    service
        .delete(&workspace, &flow.id, flow.revision)
        .await
        .unwrap();
    let summary = bus
        .list_flow_runs(workspace.clone(), flow.id)
        .await
        .unwrap();
    assert_eq!(summary[0].status, done.status);
    assert_eq!(summary[0].finished_at, done.finished_at);
    assert_eq!(summary[0].started_at, done.started_at);
    assert_eq!(
        bus.get_flow_run(workspace, run.id)
            .await
            .unwrap()
            .definition
            .revision,
        1
    );
}

#[tokio::test]
async fn flow_history_migration_backfills_without_changing_snapshots() {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql(r#"CREATE TABLE flow_runs (id TEXT, run_json TEXT); INSERT INTO flow_runs VALUES ('done', '{"finishedAt":"exact-time","steps":[]}'), ('running', '{"finishedAt":null}');"#).execute(&pool).await.unwrap();
    sqlx::raw_sql(include_str!(
        "../../../local-storage/migrations/20260921000000_core_flow_run_summary.sql"
    ))
    .execute(&pool)
    .await
    .unwrap();
    let value: (String, String) =
        sqlx::query_as("SELECT finished_at, run_json FROM flow_runs WHERE id = 'done'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(value.0, "exact-time");
    assert_eq!(value.1, r#"{"finishedAt":"exact-time","steps":[]}"#);
    let running: Option<String> =
        sqlx::query_scalar("SELECT finished_at FROM flow_runs WHERE id = 'running'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(running, None);
}

#[tokio::test]
async fn flow_history_uncertainty_migration_marks_only_failed_unconfirmed_runs() {
    let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql(
        r#"CREATE TABLE flow_runs (id TEXT, status TEXT, run_json TEXT);
           INSERT INTO flow_runs VALUES
             ('unknown', 'failed', '{"error":"FLOW_OUTCOME_UNCERTAIN"}'),
             ('known', 'failed', '{"error":"FLOW_SSH_FAILED"}'),
             ('stale', 'interrupted', '{"error":"FLOW_INTERRUPTED"}'),
             ('active', 'running', '{"error":null}'),
             ('legacy', 'failed', '{}'),
             ('invalid', 'failed', 'invalid snapshot');"#,
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::raw_sql(include_str!(
        "../../../local-storage/migrations/20261113020000_core_flow_run_outcome_uncertain.sql"
    ))
    .execute(&pool)
    .await
    .unwrap();
    // A sidecar started before the upgrade finishes using its original SQL.
    sqlx::query("UPDATE flow_runs SET status = 'failed', run_json = ? WHERE id = 'active'")
        .bind(r#"{"error":"FLOW_OUTCOME_UNCERTAIN"}"#)
        .execute(&pool)
        .await
        .unwrap();
    let marked: Vec<String> =
        sqlx::query_scalar("SELECT id FROM flow_runs WHERE outcome_uncertain = 1 ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(marked, ["active", "unknown"]);
}

#[tokio::test]
async fn flow_history_validation_failure_has_exact_finish_time() {
    let bus = test_bus().await;
    let workspace = bus.list_workspaces().await.unwrap().active_workspace_id;
    let service = FlowService::new(bus.db.clone());
    let flow = service
        .save(definition(
            &workspace,
            json!([{"id":"wait","name":"wait","kind":"wait","durationMs":20,"timeoutMs":1000}]),
        ))
        .await
        .unwrap();
    let mut input = request(&workspace, &flow.id);
    input.inputs = json!([]);
    let run = service
        .run(input, Arc::new(Driver::default()))
        .await
        .unwrap();
    let summary = bus.list_flow_runs(workspace, flow.id).await.unwrap();
    assert_eq!(summary[0].status, FlowRunStatus::ValidationFailed);
    assert!(run.finished_at.is_some());
    assert_eq!(summary[0].finished_at, run.finished_at);
}
