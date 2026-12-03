use super::{backup_path, check_snapshot, problem, staged};
use std::fs::{self, Metadata, OpenOptions, Permissions};
use std::io;
use std::os::unix::fs::{fchown, MetadataExt, PermissionsExt};
use std::path::Path;
use tempfile::NamedTempFile;
use unfour_core::AppResult;

fn stage_with_mode(
    path: &Path,
    bytes: &[u8],
    source: &Metadata,
    mode: u32,
) -> io::Result<NamedTempFile> {
    let temp = staged(path, bytes)?;
    let file = temp.as_file();
    let metadata = file.metadata()?;
    // Mode bits refer to particular owners and groups. A temporary file can
    // inherit a different group, even when created in the same directory.
    let uid = (metadata.uid() != source.uid()).then_some(source.uid());
    let gid = (metadata.gid() != source.gid()).then_some(source.gid());
    if uid.is_some() || gid.is_some() {
        fchown(file, uid, gid)?;
    }
    file.set_permissions(Permissions::from_mode(mode))?;
    file.sync_all()?;
    Ok(temp)
}

pub(super) fn replace_with_backup(path: &Path, before: &str, after: &str) -> AppResult<()> {
    // Renaming a file in a writable directory can bypass its write protection.
    let original = OpenOptions::new()
        .write(true)
        .open(path)
        .map_err(|e| problem(path, e))?;
    let source = original.metadata().map_err(|e| problem(path, e))?;
    let mode = source.mode() & 0o7777;
    if mode & 0o222 == 0 {
        return Err(problem(path, "the patch is read-only"));
    }
    let check_original = || {
        check_snapshot(path, before)?;
        let current = fs::symlink_metadata(path).map_err(|e| problem(path, e))?;
        if current.dev() != source.dev()
            || current.ino() != source.ino()
            || current.mode() != source.mode()
            || current.uid() != source.uid()
            || current.gid() != source.gid()
        {
            return Err(problem(
                path,
                "the file or its permissions changed during configuration; refresh and retry",
            ));
        }
        Ok(())
    };
    check_original()?;
    let replacement =
        stage_with_mode(path, after.as_bytes(), &source, mode).map_err(|e| problem(path, e))?;
    let backup = backup_path(path);
    let backup_file = stage_with_mode(&backup, before.as_bytes(), &source, mode & 0o600)
        .map_err(|e| problem(&backup, e))?;
    check_original()?;
    backup_file
        .persist(&backup)
        .map_err(|e| problem(&backup, e.error))?;
    check_original()?;
    replacement
        .persist(path)
        .map_err(|e| problem(path, e.error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::{configure_layers, snippet};
    use super::*;
    use tempfile::tempdir;

    const COMMAND: &str = "/opt/unfour/unfour-mcp";

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().mode() & 0o7777
    }

    #[test]
    fn replacement_retains_group_read_and_restricts_backup() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("cordis.patch.yml");
        let backup = backup_path(&path);
        fs::write(&path, "# original\n").unwrap();
        fs::set_permissions(&path, Permissions::from_mode(0o640)).unwrap();
        fs::write(&backup, "# previous backup\n").unwrap();
        fs::set_permissions(&backup, Permissions::from_mode(0o644)).unwrap();
        configure_layers(&path, None, COMMAND).unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!("# original\n{}", snippet(COMMAND))
        );
        assert_eq!(mode(&path), 0o640);
        assert_eq!(fs::read_to_string(&backup).unwrap(), "# original\n");
        assert_eq!(mode(&backup), 0o600);
    }

    #[test]
    fn read_only_patch_keeps_contents_and_permissions() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("cordis.patch.yml");
        fs::write(&path, "# original\n").unwrap();
        fs::set_permissions(&path, Permissions::from_mode(0o440)).unwrap();
        let err = configure_layers(&path, None, COMMAND).err().unwrap();
        assert!(err.to_string().contains(&*path.display().to_string()));
        assert_eq!(fs::read_to_string(&path).unwrap(), "# original\n");
        assert_eq!(mode(&path), 0o440);
        assert!(!backup_path(&path).exists());
    }

    #[test]
    fn new_patch_is_private() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("cordis.patch.yml");
        configure_layers(&path, None, COMMAND).unwrap();
        assert_eq!(mode(&path), 0o600);
        assert!(!backup_path(&path).exists());
    }
}
