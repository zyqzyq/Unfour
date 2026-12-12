use unfour_command_bus::CommandBus;
use unfour_core::models::WorkspaceVariableInput;
use unfour_core::network::{ApiRoute, ApiRouteEdit};
use unfour_local_storage::LocalDb;

#[tokio::test]
async fn independent_local_writers_wait_instead_of_racing_lock_upgrades() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("shared.sqlite");
    let db = LocalDb::connect_path(&path).await.unwrap();
    db.migrate().await.unwrap();
    let left = CommandBus::from_db(db).await.unwrap();
    let right = CommandBus::from_db(LocalDb::connect_existing_path(&path).await.unwrap())
        .await
        .unwrap();
    let a = left.create_workspace("Left".into()).await.unwrap().id;
    let b = right.create_workspace("Right".into()).await.unwrap().id;
    let variable = |key: String| WorkspaceVariableInput {
        id: None,
        key,
        value: "fixture".into(),
        is_enabled: true,
        is_secret: false,
        sort_order: 0,
        description: None,
    };
    for index in 0..20 {
        let (first, second) = tokio::join!(
            left.workspace_variable_create(a.clone(), variable(format!("A_{index}"))),
            right.workspace_variable_create(b.clone(), variable(format!("B_{index}")))
        );
        first.unwrap();
        second.unwrap();
    }
    // Route edits validate the previous value before issuing their local-only
    // write. They compete for this same file even on unrelated workspaces.
    let env = left
        .workspace_environment_create(a.clone(), "Local".into())
        .await
        .unwrap();
    let direct = || ApiRouteEdit {
        expected: ApiRoute::Direct,
        route: ApiRoute::Direct,
    };
    for _ in 0..10 {
        let (first, second) = tokio::join!(
            left.set_api_environment_route(&a, &env.id, direct()),
            right.set_api_environment_route(&a, &env.id, direct())
        );
        first.unwrap();
        second.unwrap();
    }
    for (workspace, prefix) in [(a, "A_"), (b, "B_")] {
        let rows = left.workspace_variables_list(workspace).await.unwrap();
        assert_eq!(rows.len(), 20);
        assert!(rows.iter().all(|row| row.key.starts_with(prefix)));
    }
}
