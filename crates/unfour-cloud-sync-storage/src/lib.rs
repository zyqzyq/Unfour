use sqlx::migrate::Migrator;
use sqlx::SqlitePool;
use unfour_core::AppResult;

/// Runs the merged local schema chain in compatibility order:
/// core history, historical Pro Cloud Sync migrations, then public renames.
pub async fn migrate(pool: &SqlitePool) -> AppResult<()> {
    let core = unfour_local_storage::LocalDb::from_pool(pool.clone());
    core.migrate().await?;
    let migrator = cloud_sync_migrator();
    unfour_local_storage::reconcile_sqlx_line_ending_checksums(pool, &migrator).await?;
    migrator.run(pool).await.map_err(sqlx::Error::from)?;
    Ok(())
}

fn cloud_sync_migrator() -> Migrator {
    let mut migrator = sqlx::migrate!("./migrations");
    migrator.set_ignore_missing(true);
    migrator
}

#[cfg(test)]
mod tests;
