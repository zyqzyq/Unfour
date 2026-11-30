use serde_json::json;
use std::fs;
use unfour_command_bus::{CommandBus, WorkspaceBundleOptions};
use unfour_core::AppError;
use unfour_local_storage::LocalDb;

fn encrypted_backup() -> WorkspaceBundleOptions {
    WorkspaceBundleOptions {
        password: Some("test-backup-password".into()),
        include_secrets: true,
        ..Default::default()
    }
}

#[tokio::test]
async fn import_requires_a_lock_only_for_system_credentials() {
    let source = CommandBus::ephemeral().await.unwrap();
    let workspace = source.create_workspace("One API".into()).await.unwrap();
    let url = "https://example.test/status";
    let token = "test-only-secret";
    let request = serde_json::from_value(json!({
        "workspaceId": workspace.id, "name": "Status", "method": "GET", "url": url,
        "headers": [{"key": "Authorization", "value": token, "enabled": true}],
        "query": [], "bodyKind": "none"
    }))
    .unwrap();
    source.save_api_request(request).await.unwrap();

    let directory =
        std::env::temp_dir().join(format!("unfour-bundle-lock-{}", unfour_core::id::new_id()));
    fs::create_dir(&directory).unwrap();
    // SQLite remains writable, but opening its sibling lock as a file must fail.
    let lock = directory.join("test.sqlite.credentials.lock");
    fs::create_dir(&lock).unwrap();
    let db = LocalDb::connect_path(directory.join("test.sqlite"))
        .await
        .unwrap();
    db.migrate().await.unwrap();
    let target = CommandBus::from_db(db.clone()).await.unwrap();

    for options in [WorkspaceBundleOptions::default(), encrypted_backup()] {
        let file = source
            .workspace_bundle_export_with_options(workspace.id.clone(), options.clone())
            .await
            .unwrap();
        assert!(!file.content.contains(token));
        let preview = target
            .workspace_bundle_preview_with_options(&file.content, options.clone())
            .await
            .unwrap();
        assert_eq!(preview.counts["requests"], 1);
        let restores_token = options.include_secrets;
        let copy = target
            .workspace_bundle_import_with_options(file.content, preview.name, options)
            .await
            .unwrap();
        let requests = target.list_saved_api_requests(copy.id).await.unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].name, "Status");
        assert_eq!(requests[0].url, url);
        assert_eq!(requests[0].headers_json.contains(token), restores_token);
    }

    let ssh = serde_json::from_value(json!({
        "workspaceId": workspace.id, "name": "Test SSH", "host": "example.test",
        "username": "test", "authKind": "password", "secret": "test-only-password"
    }))
    .unwrap();
    source.save_ssh_connection(ssh).await.unwrap();
    let file = source
        .workspace_bundle_export_with_options(workspace.id, encrypted_backup())
        .await
        .unwrap();
    let before = target.list_workspaces().await.unwrap().workspaces.len();
    let result = target
        .workspace_bundle_import_with_options(
            file.content.clone(),
            "Protected".into(),
            encrypted_backup(),
        )
        .await;
    assert!(matches!(result, Err(AppError::Io(_))), "{result:?}");
    assert_eq!(
        target.list_workspaces().await.unwrap().workspaces.len(),
        before
    );
    let journal_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM workspace_bundle_credential_journal")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(journal_count, 0);

    fs::remove_dir(&lock).unwrap();
    let copy = target
        .workspace_bundle_import_with_options(file.content, "Protected".into(), encrypted_backup())
        .await
        .unwrap();
    let connections = target.list_ssh_connections(copy.id).await.unwrap();
    assert_eq!(connections.len(), 1);
    assert!(connections[0].credential_ref.is_some());
    assert!(lock.is_file());
    db.pool().close().await;
    fs::remove_dir_all(directory).unwrap();
}
