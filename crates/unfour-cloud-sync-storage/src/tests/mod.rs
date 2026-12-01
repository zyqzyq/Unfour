mod bootstrap;
mod diagnostics;
mod flow;
mod merged_schema;
mod ownership;
mod protocol;

use super::*;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

async fn test_pool() -> SqlitePool {
    let options = SqliteConnectOptions::new()
        .filename(":memory:")
        .create_if_missing(true)
        .foreign_keys(true);

    SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .expect("connect in-memory sqlite")
}

async fn apply_cloud_sync_migrations_through(pool: &SqlitePool, cutoff: i64) {
    for migration in cloud_sync_migrator()
        .iter()
        .filter(|migration| migration.version <= cutoff)
    {
        sqlx::raw_sql(migration.sql.as_ref())
            .execute(pool)
            .await
            .unwrap_or_else(|error| {
                panic!("apply historical migration {}: {error}", migration.version)
            });
        record_migration_with_checksum(
            pool,
            migration.version,
            migration.description.as_ref(),
            migration.checksum.as_ref(),
        )
        .await;
    }
}

async fn record_migration_with_checksum(
    pool: &SqlitePool,
    version: i64,
    description: &str,
    checksum: &[u8],
) {
    sqlx::query(
        r#"
            INSERT INTO _sqlx_migrations (
              version, description, success, checksum, execution_time
            )
            VALUES (?1, ?2, TRUE, ?3, 0)
            "#,
    )
    .bind(version)
    .bind(description)
    .bind(checksum)
    .execute(pool)
    .await
    .expect("record migration");
}
