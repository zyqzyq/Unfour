use super::*;
use unfour_core::domain::{
    ExternalApplyPage, ExternalSshTaskApply, ExternalSshTaskStepApply, ExternalSshTaskStepUpsert,
    ExternalSshTaskUpsert,
};
use unfour_core::models::{SshTaskSaveInput, SshTaskStepInput};

fn ssh_command_step(id: Option<String>, name: &str, position: i64) -> SshTaskStepInput {
    SshTaskStepInput {
        id,
        name: name.into(),
        step_type: "command".into(),
        position,
        enabled: true,
        config_version: Some(1),
        config_json: serde_json::json!({
            "command": format!("echo {name}"),
            "workingDirectory": "",
            "timeoutSeconds": 30,
            "continueOnError": false
        }),
    }
}

fn ssh_task_input(workspace_id: &str) -> SshTaskSaveInput {
    SshTaskSaveInput {
        id: None,
        workspace_id: workspace_id.into(),
        name: "Deploy".into(),
        description: "Deploy the service".into(),
        default_connection_id: None,
        steps: vec![
            ssh_command_step(None, "Build", 0),
            ssh_command_step(None, "Restart", 1),
        ],
    }
}

#[tokio::test]
async fn ssh_task_mutations_use_the_generic_outbox_and_delete_children_first() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    let created = bus
        .save_ssh_task(ssh_task_input(&workspace_id))
        .await
        .unwrap();

    let created_rows: Vec<(String, String, Option<String>, Option<String>)> = sqlx::query_as(
        r#"SELECT entity_type, operation, parent_entity_id, canonical_payload_json
           FROM cloud_sync_outbox WHERE entity_type IN ('sshTask', 'sshTaskStep')
           ORDER BY entity_type, entity_id"#,
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert_eq!(created_rows.len(), 3);
    assert_eq!(
        created_rows.iter().filter(|row| row.0 == "sshTask").count(),
        1
    );
    assert!(created_rows.iter().all(|row| row.1 == "upsert"));
    assert!(created_rows.iter().all(|row| row.3.is_none()));
    assert!(created_rows
        .iter()
        .filter(|row| row.0 == "sshTaskStep")
        .all(|row| row.2.as_deref() == Some(created.task.id.as_str())));

    let due = SyncRepository::new(db.pool().clone())
        .due_outbox(
            "account-1",
            "cloud-1",
            "2026-07-27T12:00:01Z".parse().unwrap(),
            10,
        )
        .await
        .unwrap();
    assert_eq!(due[0].entity_type, "sshTask");
    assert!(due[1..]
        .iter()
        .all(|entry| entry.entity_type == "sshTaskStep"));

    clear_outbox(&db).await;
    let removed_step_id = created.steps[0].id.clone();
    let mut remaining = ssh_command_step(Some(created.steps[1].id.clone()), "Reload", 0);
    remaining.enabled = false;
    bus.save_ssh_task(SshTaskSaveInput {
        id: Some(created.task.id.clone()),
        workspace_id: workspace_id.clone(),
        name: "Deploy v2".into(),
        description: "Updated".into(),
        default_connection_id: None,
        steps: vec![remaining],
    })
    .await
    .unwrap();
    assert_eq!(outbox_row(&db, &created.task.id).await.1, "upsert");
    assert_eq!(outbox_row(&db, &removed_step_id).await.1, "delete");
    assert_eq!(outbox_row(&db, &created.steps[1].id).await.1, "upsert");

    clear_outbox(&db).await;
    bus.delete_ssh_task(workspace_id.clone(), created.task.id.clone())
        .await
        .unwrap();
    let deletes = SyncRepository::new(db.pool().clone())
        .due_outbox(
            "account-1",
            "cloud-1",
            "2026-07-27T12:00:01Z".parse().unwrap(),
            10,
        )
        .await
        .unwrap();
    assert_eq!(deletes.len(), 2);
    assert_eq!(deletes[0].entity_type, "sshTaskStep");
    assert_eq!(deletes[1].entity_type, "sshTask");
    assert!(deletes.iter().all(|entry| entry.operation == "delete"));
}

#[tokio::test]
async fn initial_ssh_snapshot_failure_rolls_back_binding_and_outbox() {
    let db = database().await;
    let seed = CommandBus::from_db(db.clone()).await.unwrap();
    let workspace_id = seed.list_workspaces().await.unwrap().active_workspace_id;
    let created = seed
        .save_ssh_task(ssh_task_input(&workspace_id))
        .await
        .unwrap();
    sqlx::query("UPDATE ssh_task_step SET config_json = '{' WHERE id = ?1")
        .bind(&created.steps[0].id)
        .execute(db.pool())
        .await
        .unwrap();

    let repository = SyncRepository::new(db.pool().clone());
    let result = create_registry_binding(
        &repository,
        &db,
        "account-1",
        0,
        &workspace_id,
        "cloud-1",
        &SequenceIds::default(),
        &FixedClock,
    )
    .await;

    assert!(matches!(result, Err(unfour_cloud_sync::SyncError::Core)));
    let binding_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_workspace_bindings")
            .fetch_one(db.pool())
            .await
            .unwrap();
    let outbox_count = outbox_len(&db).await;
    assert_eq!(binding_count, 0);
    assert_eq!(outbox_count, 0);
}

#[tokio::test]
async fn external_ssh_task_apply_has_no_echo_or_device_local_side_effects() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    bus.apply_external_page(ExternalApplyPage {
        ssh_tasks: vec![ExternalSshTaskApply::Upsert(ExternalSshTaskUpsert {
            id: "remote-task".into(),
            workspace_id: workspace_id.clone(),
            name: "Remote task".into(),
            description: "Restored without a binding".into(),
            sort_order: 0,
            created_at: "2026-08-17T00:00:00Z".into(),
            updated_at: "2026-08-17T00:00:00Z".into(),
        })],
        ssh_task_steps: vec![ExternalSshTaskStepApply::Upsert(
            ExternalSshTaskStepUpsert {
                id: "remote-step".into(),
                workspace_id: workspace_id.clone(),
                task_id: "remote-task".into(),
                name: "Restart".into(),
                step_type: "command".into(),
                position: 0,
                enabled: true,
                config_version: 1,
                config_json: serde_json::json!({
                    "command": "systemctl restart app",
                    "workingDirectory": "",
                    "timeoutSeconds": 30,
                    "continueOnError": false
                }),
                created_at: "2026-08-17T00:00:00Z".into(),
                updated_at: "2026-08-17T00:00:00Z".into(),
            },
        )],
        ..ExternalApplyPage::default()
    })
    .await
    .unwrap();

    let outbox: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM cloud_sync_outbox")
        .fetch_one(db.pool())
        .await
        .unwrap();
    let bindings: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM ssh_task_local_binding WHERE workspace_id = ?1")
            .bind(&workspace_id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    let runs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM ssh_task_run WHERE workspace_id = ?1")
        .bind(workspace_id)
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!((outbox, bindings, runs), (0, 0, 0));
}
