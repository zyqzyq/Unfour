use super::*;
use unfour_core::domain::{
    ExternalApiCollectionApply, ExternalApiCollectionUpsert, ExternalApplyPage,
};
use unfour_core::models::{DatabaseConnectionInput, SshConnectionInput};

#[tokio::test]
async fn four_entity_crud_routes_through_the_transactional_outbox() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;

    bus.rename_workspace(workspace_id.clone(), "Renamed".into())
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &workspace_id).await,
        ("workspace".into(), "upsert".into(), None)
    );
    clear_outbox(&db).await;

    let workspace_variable = bus
        .workspace_variable_create(
            workspace_id.clone(),
            variable(None, "TOKEN", "super-secret", true),
        )
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &workspace_variable.id).await,
        (
            "workspaceVariable".into(),
            "upsert".into(),
            Some(workspace_id.clone())
        )
    );
    let all_outbox_text: String = sqlx::query_scalar(
        "SELECT group_concat(operation_id || entity_id || coalesce(last_error, '') || coalesce(canonical_payload_json, ''), '') FROM cloud_sync_outbox",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert!(!all_outbox_text.contains("super-secret"));
    clear_outbox(&db).await;
    bus.workspace_variable_update(
        workspace_id.clone(),
        workspace_variable.id.clone(),
        variable(
            Some(workspace_variable.id.clone()),
            "TOKEN",
            "new-secret",
            true,
        ),
    )
    .await
    .unwrap();
    assert_eq!(outbox_row(&db, &workspace_variable.id).await.1, "upsert");
    clear_outbox(&db).await;
    bus.workspace_variable_delete(workspace_id.clone(), workspace_variable.id.clone())
        .await
        .unwrap();
    assert_eq!(outbox_row(&db, &workspace_variable.id).await.1, "delete");
    clear_outbox(&db).await;

    let environment = bus
        .workspace_environment_create(workspace_id.clone(), "Development".into())
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &environment.id).await,
        (
            "workspaceEnvironment".into(),
            "upsert".into(),
            Some(workspace_id.clone())
        )
    );
    clear_outbox(&db).await;
    bus.workspace_environment_update_metadata(
        workspace_id.clone(),
        environment.id.clone(),
        "Dev".into(),
        2,
    )
    .await
    .unwrap();
    assert_eq!(outbox_row(&db, &environment.id).await.1, "upsert");
    clear_outbox(&db).await;

    let environment_variable = bus
        .workspace_environment_variable_create(
            workspace_id.clone(),
            environment.id.clone(),
            variable(None, "HOST", "localhost", false),
        )
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &environment_variable.id).await,
        (
            "workspaceEnvironmentVariable".into(),
            "upsert".into(),
            Some(environment.id.clone())
        )
    );
    clear_outbox(&db).await;
    bus.workspace_environment_variable_update(
        workspace_id.clone(),
        environment.id.clone(),
        environment_variable.id.clone(),
        variable(
            Some(environment_variable.id.clone()),
            "HOST",
            "127.0.0.1",
            false,
        ),
    )
    .await
    .unwrap();
    assert_eq!(outbox_row(&db, &environment_variable.id).await.1, "upsert");
    clear_outbox(&db).await;
    bus.workspace_environment_variable_delete(
        workspace_id.clone(),
        environment.id.clone(),
        environment_variable.id.clone(),
    )
    .await
    .unwrap();
    assert_eq!(outbox_row(&db, &environment_variable.id).await.1, "delete");
    clear_outbox(&db).await;
    bus.workspace_environment_delete(workspace_id, environment.id.clone())
        .await
        .unwrap();
    assert_eq!(outbox_row(&db, &environment.id).await.1, "delete");
}

#[tokio::test]
async fn connection_crud_uses_one_generic_outbox_row_per_aggregate() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    let ssh = bus
        .save_ssh_connection(SshConnectionInput {
            id: None,
            workspace_id: workspace_id.clone(),
            name: "Device SSH".into(),
            host: "ssh.example.test".into(),
            port: Some(22),
            username: "deploy".into(),
            auth_kind: "private-key".into(),
            key_path: Some(r"C:\Users\alice\.ssh\id_ed25519".into()),
            credential_ref: None,
            secret: None,
        })
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &ssh.id).await,
        ("connection".into(), "upsert".into(), None)
    );
    let first_operation: String = sqlx::query_scalar(
        "SELECT operation_id FROM cloud_sync_outbox WHERE entity_type = 'connection' AND entity_id = ?1",
    )
    .bind(&ssh.id)
    .fetch_one(db.pool())
    .await
    .unwrap();

    bus.save_ssh_connection(SshConnectionInput {
        id: Some(ssh.id.clone()),
        workspace_id: workspace_id.clone(),
        name: "Device SSH Updated".into(),
        host: "ssh-updated.example.test".into(),
        port: Some(2222),
        username: "deploy".into(),
        auth_kind: "private-key".into(),
        key_path: Some(r"D:\keys\device-only.pem".into()),
        credential_ref: None,
        secret: None,
    })
    .await
    .unwrap();
    let compacted: (i64, String, Option<String>) = sqlx::query_as(
        r#"SELECT COUNT(*), operation_id, canonical_payload_json
           FROM cloud_sync_outbox
           WHERE entity_type = 'connection' AND entity_id = ?1"#,
    )
    .bind(&ssh.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(compacted.0, 1);
    assert_ne!(compacted.1, first_operation);
    assert!(
        compacted.2.is_none(),
        "payload is materialized from Core before push"
    );

    bus.delete_ssh_connection(workspace_id.clone(), ssh.id.clone())
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &ssh.id).await,
        ("connection".into(), "delete".into(), None)
    );

    let database = bus
        .save_database_connection(DatabaseConnectionInput {
            ssh_connection_id: None,
            expected_ssh_revision: None,
            id: None,
            workspace_id: workspace_id.clone(),
            name: "Device SQLite".into(),
            driver: "sqlite".into(),
            host: None,
            port: None,
            database: None,
            username: None,
            ssl_mode: None,
            sqlite_path: Some(r"C:\data\device-only.sqlite".into()),
            credential_ref: None,
            read_only: true,
        })
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &database.id).await,
        ("connection".into(), "upsert".into(), None)
    );
    bus.delete_database_connection(workspace_id, database.id.clone())
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &database.id).await,
        ("connection".into(), "delete".into(), None)
    );

    let stored: String = sqlx::query_scalar(
        "SELECT group_concat(coalesce(canonical_payload_json, ''), '') FROM cloud_sync_outbox",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    for forbidden in ["id_ed25519", "device-only.pem", "device-only.sqlite"] {
        assert!(!stored.contains(forbidden), "leaked {forbidden}");
    }
}

#[tokio::test]
async fn api_entities_share_the_transactional_outbox_without_raw_request_payloads() {
    let (bus, db, workspace_id) = hooked_bus(Vec::new()).await;
    let collection = bus
        .api_collection_create(workspace_id.clone(), "Accounts".into())
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &collection.id).await,
        (
            "apiCollection".into(),
            "upsert".into(),
            Some(workspace_id.clone())
        )
    );
    clear_outbox(&db).await;

    let folder = bus
        .api_collection_folder_create(
            workspace_id.clone(),
            collection.id.clone(),
            None,
            "Root".into(),
        )
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &folder.id).await,
        (
            "apiFolder".into(),
            "upsert".into(),
            Some(collection.id.clone())
        )
    );
    clear_outbox(&db).await;

    let request = bus
        .save_api_request(api_request(
            &workspace_id,
            &collection.id,
            Some(folder.id.clone()),
        ))
        .await
        .unwrap();
    assert_eq!(
        outbox_row(&db, &request.id).await,
        (
            "apiRequest".into(),
            "upsert".into(),
            Some(folder.id.clone())
        )
    );
    let stored: Option<String> = sqlx::query_scalar(
        "SELECT canonical_payload_json FROM cloud_sync_outbox WHERE entity_id = ?1",
    )
    .bind(&request.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert!(
        stored.is_none(),
        "API payload materialization must wait for Core DomainSnapshot"
    );
    let all_outbox_text: String = sqlx::query_scalar(
        "SELECT group_concat(operation_id || entity_id || coalesce(canonical_payload_json, ''), '') FROM cloud_sync_outbox",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    for secret in [
        "raw-auth-secret",
        "raw-header-secret",
        "raw-query-secret",
        "raw-url-secret",
        "raw-body-secret",
        "raw-runtime-secret",
    ] {
        assert!(!all_outbox_text.contains(secret), "outbox leaked {secret}");
    }

    clear_outbox(&db).await;
    bus.api_collection_folder_delete(workspace_id.clone(), folder.id.clone())
        .await
        .unwrap();
    let deletes: Vec<(String, String)> =
        sqlx::query_as("SELECT entity_type, operation FROM cloud_sync_outbox ORDER BY entity_type")
            .fetch_all(db.pool())
            .await
            .unwrap();
    assert_eq!(
        deletes,
        vec![
            ("apiFolder".into(), "delete".into()),
            ("apiRequest".into(), "delete".into())
        ],
        "Pro must enqueue exactly Core's cascade mutations"
    );

    let remaining_folder = bus
        .api_collection_folder_create(
            workspace_id.clone(),
            collection.id.clone(),
            None,
            "Remaining".into(),
        )
        .await
        .unwrap();
    bus.save_api_request(api_request(
        &workspace_id,
        &collection.id,
        Some(remaining_folder.id),
    ))
    .await
    .unwrap();
    clear_outbox(&db).await;
    bus.api_collection_delete(workspace_id.clone(), collection.id.clone())
        .await
        .unwrap();
    let collection_deletes: Vec<(String, String)> =
        sqlx::query_as("SELECT entity_type, operation FROM cloud_sync_outbox ORDER BY entity_type")
            .fetch_all(db.pool())
            .await
            .unwrap();
    assert_eq!(
        collection_deletes,
        vec![
            ("apiCollection".into(), "delete".into()),
            ("apiFolder".into(), "delete".into()),
            ("apiRequest".into(), "delete".into())
        ],
        "Pro must enqueue exactly Core's collection cascade mutations"
    );

    clear_outbox(&db).await;
    bus.apply_external_page(ExternalApplyPage {
        api_collections: vec![ExternalApiCollectionApply::Upsert(
            ExternalApiCollectionUpsert {
                id: "remote-collection".into(),
                workspace_id: workspace_id.clone(),
                name: "Remote".into(),
                description: None,
                sort_order: None,
                created_at: "2026-08-13T00:00:00Z".into(),
                updated_at: "2026-08-13T00:00:00Z".into(),
            },
        )],
        ..ExternalApplyPage::default()
    })
    .await
    .unwrap();
    let echoed = outbox_len(&db).await;
    assert_eq!(echoed, 0, "external API apply must not echo into outbox");
}
