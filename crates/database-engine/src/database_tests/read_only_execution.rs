use super::super::*;
use super::support::{
    mysql_input, postgres_input, service_with_workspace, sqlite_fixture, sqlite_input,
};
use std::fs;
use unfour_core::models::DatabaseScriptInput;

fn query(
    workspace_id: &str,
    connection_id: &str,
    sql: &str,
    confirm_mutation: Option<bool>,
    enforce_read_only: bool,
) -> DatabaseQueryInput {
    DatabaseQueryInput {
        workspace_id: workspace_id.to_string(),
        connection_id: connection_id.to_string(),
        sql: sql.to_string(),
        limit: Some(10),
        confirm_mutation,
        catalog: None,
        schema: None,
        timeout_ms: Some(5_000),
        enforce_read_only,
    }
}

#[test]
fn select_nextval_stays_a_proven_read_without_a_function_blacklist() {
    for dialect in [
        DatabaseDialect::Postgres,
        DatabaseDialect::Sqlite,
        DatabaseDialect::Mysql,
        DatabaseDialect::Generic,
    ] {
        assert!(
            sql_is_proven_read("SELECT nextval('users_id_seq')", dialect),
            "{dialect:?}"
        );
        assert!(!sql_is_proven_read(
            "WITH d AS (DELETE FROM users RETURNING *) SELECT nextval('users_id_seq') FROM d",
            dialect
        ));
    }
}

#[tokio::test]
async fn sqlite_enforced_read_only_blocks_same_connection_writes_and_recovers() {
    let (service, workspace_id) = service_with_workspace().await;
    let path = sqlite_fixture().await;
    let connection = service
        .save_connection(sqlite_input(&workspace_id, &path))
        .await
        .expect("save writable connection");

    let mode = service
        .execute_query(query(
            &workspace_id,
            &connection.id,
            "SELECT * FROM pragma_query_only",
            None,
            true,
        ))
        .await
        .expect("read under enforced constraint");
    assert_eq!(mode.rows[0][0].as_deref(), Some("1"));
    assert_eq!(mode.safety.classification, "read");

    let released = service
        .execute_query(query(
            &workspace_id,
            &connection.id,
            "SELECT * FROM pragma_query_only",
            None,
            false,
        ))
        .await
        .expect("later checkout is writable");
    assert_eq!(released.rows[0][0].as_deref(), Some("0"));

    let before = count_deploys(&service, &workspace_id, &connection.id).await;
    let input = query(
        &workspace_id,
        &connection.id,
        "INSERT INTO deploys (service, version) VALUES ('side', '1')",
        Some(true),
        true,
    );
    let mut conn = service
        .script_connection(&connection, &input)
        .await
        .expect("checkout");
    conn.establish_read_only()
        .await
        .expect("constraint on the checked-out connection");
    let safety = classify_query_for_dialect(&input.sql, DatabaseDialect::Sqlite);
    let write = conn.execute(&input.sql, 10, safety).await;
    assert!(
        write.is_err(),
        "query_only must reject a write on this connection: {write:?}"
    );
    conn.release_read_only().await.expect("clear query_only");
    drop(conn);
    assert_eq!(
        count_deploys(&service, &workspace_id, &connection.id).await,
        before,
        "rejected write must not persist"
    );

    let missing = service
        .execute_query(query(
            &workspace_id,
            &connection.id,
            "SELECT * FROM missing_read_only_table",
            None,
            true,
        ))
        .await;
    assert!(missing.is_err(), "failed read: {missing:?}");
    assert_eq!(
        count_deploys(&service, &workspace_id, &connection.id).await,
        before
    );

    service
        .execute_query(query(
            &workspace_id,
            &connection.id,
            "INSERT INTO deploys (service, version) VALUES ('recovered', '1')",
            Some(true),
            false,
        ))
        .await
        .expect("writable execution after a failed read-only attempt");
    assert_eq!(
        count_deploys(&service, &workspace_id, &connection.id).await,
        before + 1
    );

    let wrapped = service
        .execute_query(query(
            &workspace_id,
            &connection.id,
            "WITH d AS (DELETE FROM deploys RETURNING *) SELECT * FROM d",
            Some(true),
            true,
        ))
        .await;
    assert!(matches!(wrapped, Err(AppError::ReadOnly(_))));
    assert_eq!(
        count_deploys(&service, &workspace_id, &connection.id).await,
        before + 1
    );

    let script = DatabaseScriptInput {
        query: query(
            &workspace_id,
            &connection.id,
            "BEGIN; INSERT INTO deploys (service, version) VALUES ('tx', '1'); COMMIT;",
            Some(true),
            false,
        ),
        run_id: uuid::Uuid::new_v4().to_string(),
        cursor_offset: None,
        explain: false,
    };
    let script_result = service.execute_script(script).await.expect("script");
    assert!(script_result
        .statements
        .iter()
        .all(|s| s.status == "success"));
    assert_eq!(
        count_deploys(&service, &workspace_id, &connection.id).await,
        before + 2,
        "multi-statement transaction semantics stay intact"
    );

    let read_only = service
        .save_connection(DatabaseConnectionInput {
            read_only: true,
            ..sqlite_input(&workspace_id, &path)
        })
        .await
        .expect("save read-only connection");
    let flagged = service
        .execute_query(query(
            &workspace_id,
            &read_only.id,
            "SELECT * FROM pragma_query_only",
            None,
            false,
        ))
        .await
        .expect("saved read-only flag also enables the constraint");
    assert_eq!(flagged.rows[0][0].as_deref(), Some("1"));
    let script = service.execute_script(read_script(&workspace_id, &read_only.id,
        "SELECT * FROM pragma_query_only; SELECT * FROM pragma_query_only; SELECT * FROM missing_table; SELECT 1;",
    )).await.unwrap();
    for statement in &script.statements[..2] {
        assert_eq!(
            statement.result.as_ref().unwrap().rows[0][0].as_deref(),
            Some("1")
        );
    }
    assert_eq!(script.statements[2].status, "failed");
    assert_eq!(script.statements[3].status, "skipped");
    let script = service
        .execute_script(read_script(
            &workspace_id,
            &connection.id,
            "SELECT * FROM pragma_query_only",
        ))
        .await
        .unwrap();
    assert_eq!(
        script.statements[0].result.as_ref().unwrap().rows[0][0].as_deref(),
        Some("0")
    );

    let _ = fs::remove_file(path);
}

fn read_script(workspace: &str, id: &str, sql: &str) -> DatabaseScriptInput {
    DatabaseScriptInput {
        query: query(workspace, id, sql, None, false),
        run_id: uuid::Uuid::new_v4().to_string(),
        cursor_offset: None,
        explain: false,
    }
}

#[tokio::test]
async fn saved_read_only_scripts_verify_once_for_the_whole_network_batch() {
    let (service, workspace) = service_with_workspace().await;
    for version in [
        "PostgreSQL 16.4 on fixture",
        "PostgreSQL 9.2.4 (openGauss 5.0.0 fixture)",
        "MySQL",
    ] {
        let pg;
        let mysql;
        let (mut input, port, queries, flag, setup) = if version == "MySQL" {
            mysql = super::mysql_profile_server::MysqlProfileServer::start().await;
            (
                mysql_input(&workspace, None),
                mysql.port,
                &mysql.queries,
                &mysql.transaction_read_only,
                vec!["START TRANSACTION READ ONLY"],
            )
        } else {
            pg = super::profile_server::ProfileServer::start(version).await;
            (
                postgres_input(&workspace),
                pg.port,
                &pg.queries,
                &pg.transaction_read_only,
                vec!["BEGIN READ ONLY", "SHOW transaction_read_only"],
            )
        };
        input.port = Some(port);
        input.read_only = true;
        let connection = service.save_connection(input.clone()).await.unwrap();
        let script = read_script(&workspace, &connection.id, "SELECT 1; SELECT 1");
        let expected = [setup.as_slice(), &["SELECT 1;", "SELECT 1", "ROLLBACK"]].concat();
        let output = service.execute_script(script.clone()).await.unwrap();
        assert_eq!(output.statements.len(), 2);
        assert!(output.statements.iter().all(|s| s.status == "success"));
        assert_read_only_sequence(&queries.lock().unwrap(), &expected);
        queries.lock().unwrap().clear();
        if version == "MySQL" {
            *flag.lock().unwrap() = "reject".into();
            assert!(service.execute_script(script.clone()).await.is_err());
            assert_read_only_sequence(&queries.lock().unwrap(), &setup);
            *flag.lock().unwrap() = "off".into();
        } else {
            *flag.lock().unwrap() = "off".into();
            let result = service.execute_script(script.clone()).await;
            assert!(matches!(result, Err(AppError::ReadOnly(_))), "{result:?}");
            assert_read_only_sequence(
                &queries.lock().unwrap(),
                &[setup.as_slice(), &["ROLLBACK"]].concat(),
            );
            *flag.lock().unwrap() = "on".into();
        }
        queries.lock().unwrap().clear();
        let retried = service.execute_script(script.clone()).await.unwrap();
        assert!(retried.statements.iter().all(|s| s.status == "success"));
        assert_read_only_sequence(&queries.lock().unwrap(), &expected);
        queries.lock().unwrap().clear();
        input.id = Some(connection.id);
        input.read_only = false;
        service.save_connection(input).await.unwrap();
        let writable = service.execute_script(script).await.unwrap();
        assert!(writable.statements.iter().all(|s| s.status == "success"));
        assert_read_only_sequence(&queries.lock().unwrap(), &["SELECT 1;", "SELECT 1"]);
    }
}

async fn count_deploys(service: &DatabaseService, workspace_id: &str, connection_id: &str) -> i64 {
    let result = service
        .execute_query(query(
            workspace_id,
            connection_id,
            "SELECT COUNT(*) FROM deploys",
            None,
            false,
        ))
        .await
        .expect("count");
    result.rows[0][0]
        .as_deref()
        .unwrap()
        .parse()
        .expect("count parses")
}

#[tokio::test]
async fn postgres_and_opengauss_fail_closed_when_read_only_cannot_be_verified() {
    // Loopback protocol fixture. It records the statements we send. It is not
    // a PostgreSQL or openGauss server, so it does not verify `nextval`.
    for version in [
        "PostgreSQL 16.4 on fixture",
        "PostgreSQL 9.2.4 (openGauss 5.0.0 fixture)",
    ] {
        let server = super::profile_server::ProfileServer::start(version).await;
        let (service, workspace_id) = service_with_workspace().await;
        let mut input = postgres_input(&workspace_id);
        input.port = Some(server.port);
        let connection = service.save_connection(input).await.expect("save");

        *server.transaction_read_only.lock().unwrap() = "on".into();
        let read = service
            .execute_query(query(&workspace_id, &connection.id, "SELECT 1", None, true))
            .await
            .expect("verified fixture constraint");
        assert_eq!(read.rows.len(), 1);
        assert_read_only_sequence(
            &server.queries.lock().unwrap(),
            &[
                "BEGIN READ ONLY",
                "SHOW transaction_read_only",
                "SELECT 1",
                "ROLLBACK",
            ],
        );

        server.queries.lock().unwrap().clear();
        *server.transaction_read_only.lock().unwrap() = "off".into();
        let denied = service
            .execute_query(query(
                &workspace_id,
                &connection.id,
                "SELECT nextval('users_id_seq')",
                None,
                true,
            ))
            .await;
        assert!(
            matches!(denied, Err(AppError::ReadOnly(_))),
            "{version}: {denied:?}"
        );
        let queries = server.queries.lock().unwrap().clone();
        assert!(
            queries
                .iter()
                .all(|sql| !sql.to_lowercase().contains("nextval")),
            "{version} sent the caller statement without a verified constraint: {queries:?}"
        );
        assert_read_only_sequence(
            &queries,
            &["BEGIN READ ONLY", "SHOW transaction_read_only", "ROLLBACK"],
        );

        server.queries.lock().unwrap().clear();
        *server.transaction_read_only.lock().unwrap() = "reject".into();
        let rejected = service
            .execute_query(query(
                &workspace_id,
                &connection.id,
                "SELECT nextval('users_id_seq')",
                None,
                true,
            ))
            .await;
        assert!(rejected.is_err(), "{version}");
        let queries = server.queries.lock().unwrap().clone();
        assert!(queries
            .iter()
            .all(|sql| !sql.to_lowercase().contains("nextval")));
        assert!(queries
            .iter()
            .any(|sql| sql.trim().eq_ignore_ascii_case("BEGIN READ ONLY")));
    }
}

#[tokio::test]
#[ignore = "requires disposable loopback MySQL with the read-only test fixture"]
async fn live_mysql_read_only_query_and_script_use_the_current_transaction() {
    let (service, workspace) = service_with_workspace().await;
    let mut input = mysql_input(&workspace, None);
    input.port = Some(
        std::env::var("UNFOUR_TEST_MYSQL_PORT")
            .unwrap()
            .parse()
            .unwrap(),
    );
    input.read_only = true;
    let connection = service.save_connection(input).await.unwrap();
    let select =
        "SELECT @@session.transaction_read_only, CONNECTION_ID(), VERSION(), n FROM unfour_guard";
    let read = service
        .execute_query(query(&workspace, &connection.id, select, None, false))
        .await
        .unwrap();
    eprintln!("MySQL server {}", read.rows[0][2].as_deref().unwrap());
    assert_eq!(read.rows[0][0].as_deref(), Some("0"));
    assert_eq!(read.rows[0][3].as_deref(), Some("0"));
    let script = service
        .execute_script(read_script(
            &workspace,
            &connection.id,
            &format!("{select}; {select}; SELECT unfour_try_write(); SELECT 1"),
        ))
        .await
        .unwrap();
    let first = &script.statements[0].result.as_ref().unwrap().rows[0];
    assert_eq!(first[0].as_deref(), Some("0"));
    assert_eq!(first[3].as_deref(), Some("0"));
    assert_ne!(first[1], read.rows[0][1]);
    assert_eq!(
        first,
        &script.statements[1].result.as_ref().unwrap().rows[0]
    );
    assert_eq!(script.statements[2].status, "failed");
    // Script results serialize AppError. SQLx includes the MySQL SQLSTATE
    // in the message, while direct queries expose the driver error below.
    let failure = script.statements[2].error.as_ref().unwrap();
    assert_eq!(failure["code"], "DATABASE_ERROR");
    assert!(failure["message"].as_str().unwrap().contains("(25006)"));
    assert_eq!(script.statements[3].status, "skipped");
    let denied = service
        .execute_query(query(
            &workspace,
            &connection.id,
            "SELECT unfour_try_write()",
            None,
            false,
        ))
        .await
        .unwrap_err();
    assert!(
        matches!(&denied, AppError::Database(sqlx::Error::Database(e))
        if e.code().as_deref() == Some("25006")),
        "{denied:?}"
    );
    let after = service
        .execute_query(query(
            &workspace,
            &connection.id,
            "SELECT n FROM unfour_guard",
            None,
            false,
        ))
        .await
        .unwrap();
    assert_eq!(after.rows[0][0].as_deref(), Some("0"));
}

#[tokio::test]
async fn mysql_accepts_a_writable_session_default_but_requires_read_only_start() {
    // Loopback protocol fixture. Not a MySQL server.
    let server = super::mysql_profile_server::MysqlProfileServer::start().await;
    let (service, workspace_id) = service_with_workspace().await;
    let mut input = mysql_input(&workspace_id, None);
    input.port = Some(server.port);
    let connection = service.save_connection(input).await.expect("save");

    service
        .execute_query(query(&workspace_id, &connection.id, "SELECT 1", None, true))
        .await
        .expect("native read-only transaction");
    assert_read_only_sequence(
        &server.queries.lock().unwrap(),
        &["START TRANSACTION READ ONLY", "SELECT 1", "ROLLBACK"],
    );
    server.queries.lock().unwrap().clear();
    *server.transaction_read_only.lock().unwrap() = "reject".into();
    let rejected = service
        .execute_query(query(
            &workspace_id,
            &connection.id,
            "SELECT nextval('users_id_seq')",
            None,
            true,
        ))
        .await;
    assert!(rejected.is_err());
    let queries = server.queries.lock().unwrap().clone();
    assert!(queries
        .iter()
        .all(|sql| !sql.to_lowercase().contains("nextval")));
    assert!(queries.iter().any(|sql| sql
        .trim()
        .eq_ignore_ascii_case("START TRANSACTION READ ONLY")));
}

#[tokio::test]
async fn unconstrained_postgres_query_does_not_open_a_read_only_transaction() {
    let server = super::profile_server::ProfileServer::start("PostgreSQL 16.4 on fixture").await;
    let (service, workspace_id) = service_with_workspace().await;
    let mut input = postgres_input(&workspace_id);
    input.port = Some(server.port);
    let connection = service.save_connection(input).await.expect("save");
    service
        .execute_query(query(
            &workspace_id,
            &connection.id,
            "SELECT 1",
            None,
            false,
        ))
        .await
        .expect("ordinary read");
    let queries = server.queries.lock().unwrap().clone();
    assert!(queries
        .iter()
        .all(|sql| !sql.to_ascii_uppercase().contains("READ ONLY")));
    assert!(queries
        .iter()
        .all(|sql| !sql.trim().eq_ignore_ascii_case("BEGIN READ ONLY")));
}

fn assert_read_only_sequence(queries: &[String], expected: &[&str]) {
    let relevant: Vec<String> = queries
        .iter()
        .map(|sql| sql.trim().to_string())
        .filter(|sql| {
            !sql.eq_ignore_ascii_case("SELECT version()")
                && !sql.eq_ignore_ascii_case("SELECT VERSION()")
                && !sql.to_ascii_uppercase().starts_with("SET ")
        })
        .collect();
    assert_eq!(relevant, expected);
}
