use super::{dsh_patch, McpClientStatus};
use serde::Serialize;
use std::ffi::OsString;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use unfour_core::{AppError, AppResult};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshMcpProfiles {
    pub profiles: Vec<DshMcpProfile>,
    pub config_snippet: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshMcpProfile {
    pub name: String,
    pub config_path: PathBuf,
    pub status: McpClientStatus,
    pub detail: Option<String>,
}

pub(crate) fn resolve_home(
    override_dir: Option<OsString>,
    user_home: impl FnOnce() -> AppResult<PathBuf>,
) -> AppResult<PathBuf> {
    let Some(dir) = override_dir.filter(|value| !value.to_string_lossy().trim().is_empty()) else {
        return Ok(user_home()?.join(".dsh"));
    };
    if dir == "~" {
        return user_home();
    }
    if let Some(suffix) = dir
        .to_str()
        .and_then(|s| s.strip_prefix("~/").or_else(|| s.strip_prefix("~\\")))
    {
        return Ok(user_home()?.join(suffix));
    }
    Ok(std::path::absolute(dir)?)
}

fn read_error(path: &Path, error: io::Error) -> AppError {
    AppError::Config(format!("Could not inspect {}: {error}", path.display()))
}

fn initialized_profiles(dsh_home: &Path) -> AppResult<Vec<(String, PathBuf)>> {
    let root = dsh_home.join("profiles");
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(read_error(&root, e)),
    };
    let mut profiles = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|e| read_error(&root, e))?;
        let dir = entry.path();
        if !entry.file_type().map_err(|e| read_error(&dir, e))?.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if name == "node_modules" || name.contains('\\') {
            continue;
        }
        // DSH loadProfile uses the package manifest as its initialization
        // marker. The effective cordis.yml is generated later, during launch.
        let base = dir.join("package.json");
        match fs::metadata(&base) {
            Ok(meta) if meta.is_file() => profiles.push((name, dir.join("cordis.patch.yml"))),
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(read_error(&base, e)),
        }
    }
    profiles.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(profiles)
}

pub(crate) fn list(dsh_home: &Path, command: &str) -> AppResult<DshMcpProfiles> {
    let profiles = initialized_profiles(dsh_home)?
        .into_iter()
        .map(|(name, config_path)| {
            let (status, detail) = match dsh_patch::inspect(&config_path, command) {
                Ok(status) => (status, None),
                Err(error) => (McpClientStatus::Error, Some(error.to_string())),
            };
            DshMcpProfile {
                name,
                config_path,
                status,
                detail,
            }
        })
        .collect();
    Ok(DshMcpProfiles {
        profiles,
        config_snippet: dsh_patch::snippet(command),
    })
}

pub(crate) fn configure(
    dsh_home: &Path,
    profile: &str,
    command: &str,
    binary_found: bool,
) -> AppResult<DshMcpProfile> {
    // Resolve the submitted name against current directory entries, including on
    // repeat calls. Only the discovered path ever reaches the writer.
    let (name, config_path) = initialized_profiles(dsh_home)?
        .into_iter()
        .find(|(name, _)| name == profile)
        .ok_or_else(|| {
            AppError::Config(format!(
                "DSH profile {profile:?} is not initialized in {}.",
                dsh_home.join("profiles").display()
            ))
        })?;
    if !binary_found {
        return Err(AppError::Config(format!(
            "The Unfour MCP binary is unavailable. Could not configure {}.",
            config_path.display()
        )));
    }
    dsh_patch::configure(&config_path, command)?;
    Ok(DshMcpProfile {
        name,
        config_path,
        status: McpClientStatus::Configured,
        detail: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    const ALIAS: &str = "unfour-mcp.exe";

    fn init(root: &Path, name: &str) -> PathBuf {
        let dir = root.join("profiles").join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("package.json"),
            r#"{"dsh":{"profile":{"bundles":[]}}}"#,
        )
        .unwrap();
        dir.join("cordis.patch.yml")
    }

    #[test]
    fn home_override_and_discovery_follow_the_selected_dsh_home() {
        let temp = tempdir().unwrap();
        let fallback = temp.path().join(".dsh");
        let custom = temp.path().join("DSH Data");
        init(&fallback, "desktop");
        init(&custom, "web");
        let from_env = resolve_home(Some(custom.clone().into()), || {
            panic!("unexpected fallback")
        })
        .unwrap();
        let default = resolve_home(None, || Ok(temp.path().to_owned())).unwrap();
        assert_eq!(
            resolve_home(Some("  ".into()), || Ok(temp.path().to_owned())).unwrap(),
            fallback
        );
        assert_eq!(
            resolve_home(Some("~/DSH Data".into()), || Ok(temp.path().to_owned())).unwrap(),
            custom
        );
        assert_eq!(list(&from_env, ALIAS).unwrap().profiles[0].name, "web");
        let profiles = list(&default, ALIAS).unwrap().profiles;
        assert_eq!(profiles.len(), 1);
        assert_eq!(profiles[0].name, "desktop");
        assert_eq!(profiles[0].status, McpClientStatus::NotConfigured);
    }

    #[test]
    fn configures_only_the_selected_initialized_profile() {
        let root = tempdir().unwrap();
        let desktop = init(root.path(), "desktop");
        let selected = init(root.path(), "My profile");
        let web = init(root.path(), "web");
        fs::create_dir(root.path().join("profiles/unfinished")).unwrap();
        init(root.path(), "node_modules");
        let profiles = list(root.path(), ALIAS).unwrap().profiles;
        assert_eq!(
            profiles.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
            ["My profile", "desktop", "web"]
        );
        for invalid in ["unfinished", "../desktop", "missing"] {
            assert!(configure(root.path(), invalid, ALIAS, true).is_err());
        }
        assert!(configure(root.path(), "My profile", ALIAS, false).is_err());
        assert!(!selected.exists());
        let result = configure(root.path(), "My profile", ALIAS, true).unwrap();
        assert_eq!(result.config_path, selected);
        assert_eq!(
            list(root.path(), ALIAS).unwrap().profiles[0].status,
            McpClientStatus::Configured
        );
        assert!(!desktop.exists() && !web.exists());
    }

    #[test]
    fn copy_configuration_is_available_before_dsh_initializes() {
        let root = tempdir().unwrap();
        let listing = list(root.path(), ALIAS).unwrap();
        assert!(listing.profiles.is_empty());
        assert!(listing.config_snippet.contains(ALIAS));
        assert!(!root.path().join("profiles").exists());
    }

    #[test]
    fn a_broken_patch_reports_its_path_and_leaves_other_profiles_usable() {
        let root = tempdir().unwrap();
        let broken = init(root.path(), "desktop");
        init(root.path(), "web");
        fs::write(&broken, "- insert: [").unwrap();

        let profiles = list(root.path(), ALIAS).unwrap().profiles;
        assert_eq!(profiles[0].status, McpClientStatus::Error);
        assert!(profiles[0]
            .detail
            .as_deref()
            .unwrap()
            .contains(broken.to_str().unwrap()));
        assert_eq!(profiles[1].status, McpClientStatus::NotConfigured);
        configure(root.path(), "web", ALIAS, true).unwrap();
        assert_eq!(fs::read_to_string(broken).unwrap(), "- insert: [");
    }
}
