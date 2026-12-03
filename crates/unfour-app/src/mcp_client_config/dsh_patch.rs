#[cfg(windows)]
mod windows;
mod yaml;

use super::{backup_path, sync_parent_directory, McpClientStatus};
use serde_yaml_ng::{Mapping, Value};
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use tempfile::NamedTempFile;
use unfour_core::{AppError, AppResult};
use yaml::parse;

const PLUGIN: &str = "@deepseek-ai/dsh-mcp-client";
const ENTRY: &str = "unfour-mcp";
const SERVER: &str = "unfour";

pub(crate) fn snippet(command: &str) -> String {
    let quoted = if command.chars().any(char::is_control) {
        serde_json::to_string(command).expect("string serialization")
    } else {
        format!("'{}'", command.replace('\'', "''"))
    };
    format!(
        "- insert:\n    - id: {ENTRY}\n      name: '{PLUGIN}'\n      config:\n        serverName: {SERVER}\n        transport: stdio\n        command: {quoted}\n        args: []\n"
    )
}

fn problem(path: &Path, reason: impl std::fmt::Display) -> AppError {
    AppError::Config(format!("DSH ({}): {reason}", path.display()))
}

fn snapshot(path: &Path) -> AppResult<Option<String>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => fs::read_to_string(path)
            .map(Some)
            .map_err(|e| problem(path, e)),
        Ok(_) => Err(problem(path, "the patch must be a regular file")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(problem(path, e)),
    }
}

fn meaningful_line(line: &str) -> bool {
    let line = line.trim();
    !line.is_empty() && !line.starts_with('#')
}

fn marker(line: &str, token: &str) -> bool {
    line.trim_end().strip_prefix(token).is_some_and(|rest| {
        rest.is_empty()
            || (rest.starts_with(char::is_whitespace) && rest.trim_start().starts_with('#'))
    })
}

fn static_string<'a>(path: &Path, map: &'a Mapping, key: &str) -> AppResult<Option<&'a str>> {
    match map.get(key) {
        None => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(problem(path, format!("cannot safely determine {key}"))),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Position {
    Patch,
    RootEntry,
    NestedEntry,
}

// An id-targeted patch can replace an existing group's child list without
// repeating its group flag. Such lists can also be ordinary plugin data.
fn possible_group_conflict(child: &Value) -> bool {
    child.get("id") == Some(&Value::from(ENTRY))
        || child.get("name") == Some(&Value::from(PLUGIN))
        || (child.get("name").is_some() && matches!(child.get("id"), Some(Value::Tagged(_))))
        || child.get("config").is_some_and(|config| {
            config.get("serverName") == Some(&Value::from(SERVER))
                || (child.get("group").is_some()
                    && matches!(config, Value::Sequence(_) | Value::Tagged(_)))
        })
        || child.get("<<").is_some()
}

fn inspect_entry(
    path: &Path,
    row: &Value,
    command: &str,
    position: Position,
    configured: &mut bool,
) -> AppResult<()> {
    let Value::Mapping(entry) = row else {
        return Err(problem(path, "a Cordis entry must be a mapping"));
    };
    if entry.contains_key("<<") {
        return Err(problem(
            path,
            "cannot safely resolve a YAML merge key in a Cordis entry",
        ));
    }
    let id = static_string(path, entry, "id")?;
    let name = static_string(path, entry, "name")?;
    let config = entry.get("config");
    if let Some(Value::Mapping(map)) = config {
        if map.contains_key("<<") && (name.is_none() || name == Some(PLUGIN)) {
            return Err(problem(
                path,
                "cannot safely resolve a YAML merge key in MCP config",
            ));
        }
    }
    let server = match config {
        Some(Value::Mapping(map)) => static_string(path, map, "serverName")?,
        Some(Value::Tagged(_)) if name.is_none() || name == Some(PLUGIN) => {
            return Err(problem(path, "cannot safely resolve a tagged MCP config"))
        }
        _ => None,
    };
    if id == Some(ENTRY) || server == Some(SERVER) {
        let matches = position == Position::RootEntry
            && !*configured
            && id == Some(ENTRY)
            && name == Some(PLUGIN)
            && server == Some(SERVER)
            && config.is_some_and(|c| {
                c.get("transport") == Some(&Value::from("stdio"))
                    && c.get("command") == Some(&Value::from(command))
                    && matches!(c.get("args"), Some(Value::Sequence(a)) if a.is_empty())
            })
            && matches!(
                entry.get("disabled"),
                None | Some(Value::Bool(false)) | Some(Value::Null)
            );
        if !matches {
            return Err(problem(path, "entry id 'unfour-mcp' or serverName 'unfour' conflicts with the requested configuration"));
        }
        *configured = true;
    }
    if let (Position::Patch, Some(insert)) = (position, entry.get("insert")) {
        let Value::Sequence(entries) = insert else {
            return Err(problem(path, "insert must be a sequence of Cordis entries"));
        };
        let position = if id.is_none() {
            Position::RootEntry
        } else {
            Position::NestedEntry
        };
        for child in entries {
            inspect_entry(path, child, command, position, configured)?;
        }
    } else if position == Position::Patch && id.is_none() {
        return Err(problem(path, "expected a Cordis patch with id or insert"));
    } else {
        let group = entry.get("group");
        let known_group = group == Some(&Value::Bool(true));
        if position != Position::Patch && name.is_none() && !known_group {
            return Err(problem(
                path,
                "an inserted Cordis entry requires a plugin name",
            ));
        }
        if let Some(Value::Sequence(children)) = config {
            let possible_group = matches!(group, Some(Value::Tagged(_)))
                || (position == Position::Patch && group.is_none());
            for child in children {
                if known_group || (possible_group && possible_group_conflict(child)) {
                    inspect_entry(path, child, command, Position::NestedEntry, configured)?;
                }
            }
        } else if known_group && matches!(config, Some(Value::Tagged(_))) {
            return Err(problem(path, "cannot safely resolve a tagged group config"));
        }
    }
    Ok(())
}

fn status(path: &Path, rows: &[Value], command: &str) -> AppResult<McpClientStatus> {
    let mut configured = false;
    for row in rows {
        inspect_entry(path, row, command, Position::Patch, &mut configured)?;
    }
    Ok(if configured {
        McpClientStatus::Configured
    } else {
        McpClientStatus::NotConfigured
    })
}

pub(crate) fn inspect(path: &Path, command: &str) -> AppResult<McpClientStatus> {
    let text = snapshot(path)?.unwrap_or_default();
    let rows = parse(path, &text)?;
    status(path, &rows, command)
}

fn append(path: &Path, text: &str, mut rows: Vec<Value>, command: &str) -> AppResult<String> {
    let block = snippet(command);
    let mut added = parse(path, &block)?;
    let new_row = added.pop().expect("generated patch contains a row");
    rows.push(new_row.clone());
    // Insert before a YAML document end marker and retain comments after it.
    let bom_len = text.len() - text.trim_start_matches('\u{feff}').len();
    let mut offset = bom_len;
    for line in text[bom_len..].split_inclusive('\n') {
        if marker(line, "...") {
            break;
        }
        offset += line.len();
    }
    let (head, tail) = text.split_at(offset);
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let first = head[bom_len..]
        .lines()
        .find(|l| meaningful_line(l) && !l.starts_with('%') && !marker(l, "---"));
    let indent = first.map_or("", |l| &l[..l.len() - l.trim_start_matches(' ').len()]);
    let mut merged = head[..bom_len].to_owned();
    for line in head[bom_len..].split_inclusive('\n') {
        // Fresh DSH profiles ship a comment header followed by an empty [].
        if rows.len() == 1 && line.trim() == "[]" {
            continue;
        }
        merged.push_str(line);
    }
    if merged.len() > bom_len && !merged.ends_with('\n') {
        merged.push_str(eol);
    }
    for line in block.lines() {
        merged.push_str(indent);
        merged.push_str(line);
        merged.push_str(eol);
    }
    merged.push_str(tail);
    if parse(path, &merged).is_ok_and(|actual| actual == rows) {
        return Ok(merged);
    }

    // Other flow-style root sequences need an inline
    // item before their closing bracket. Reparse to verify its exact position.
    if first.is_some_and(|line| {
        let root = line.strip_prefix("---").unwrap_or(line);
        root.trim_start().starts_with('[')
    }) {
        let flow = serde_json::to_string(&new_row).expect("generated row is JSON-compatible");
        let mut line_end = head.len();
        for line in head.split_inclusive('\n').rev() {
            line_end -= line.len();
            if !meaningful_line(line) {
                continue;
            }
            for (col, _) in line.match_indices(']') {
                let rest = line[col + 1..].trim();
                if !rest.is_empty() && !rest.starts_with('#') {
                    continue;
                }
                // A closing bracket can also occur in a quoted scalar or comment.
                // Accept the insertion only at the verified end of the root array.
                for separator in [", ", ""] {
                    let mut merged = text.to_owned();
                    merged.insert_str(line_end + col, &format!("{separator}{flow}"));
                    if parse(path, &merged).is_ok_and(|actual| actual == rows) {
                        return Ok(merged);
                    }
                }
            }
            break;
        }
    }
    Err(problem(
        path,
        "could not append the entry while preserving the existing YAML",
    ))
}

fn staged(path: &Path, bytes: &[u8]) -> io::Result<NamedTempFile> {
    let mut file = NamedTempFile::new_in(path.parent().expect("patch has profile directory"))?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    Ok(file)
}

fn check_snapshot(path: &Path, expected: &str) -> AppResult<()> {
    if snapshot(path)?.as_deref() == Some(expected) {
        return Ok(());
    }
    Err(problem(
        path,
        "the file changed during configuration; refresh and retry",
    ))
}

#[cfg(not(windows))]
fn replace_with_backup(path: &Path, original: &str, after: &str) -> AppResult<()> {
    let new = staged(path, after.as_bytes()).map_err(|e| problem(path, e))?;
    check_snapshot(path, original)?;
    let backup = backup_path(path);
    staged(&backup, original.as_bytes())
        .and_then(|f| f.persist(&backup).map_err(|e| e.error))
        .map_err(|e| problem(&backup, e))?;
    check_snapshot(path, original)?;
    new.persist(path).map_err(|e| problem(path, e.error))?;
    Ok(())
}

fn write_checked(path: &Path, before: Option<&str>, after: &str) -> AppResult<()> {
    #[cfg(windows)]
    use windows::replace_with_backup;
    if let Some(original) = before {
        replace_with_backup(path, original, after)?;
    } else {
        staged(path, after.as_bytes())
            .map_err(|e| problem(path, e))?
            .persist_noclobber(path)
            .map_err(|e| problem(path, e.error))?;
    }
    sync_parent_directory(path.parent().expect("patch has profile directory"));
    Ok(())
}

pub(crate) fn configure(path: &Path, command: &str) -> AppResult<()> {
    let before = snapshot(path)?;
    let text = before.as_deref().unwrap_or_default();
    let rows = parse(path, text)?;
    if status(path, &rows, command)? == McpClientStatus::Configured {
        return Ok(());
    }
    let merged = append(path, text, rows, command)?;
    write_checked(path, before.as_deref(), &merged)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    const ALIAS: &str = "unfour-mcp.exe";

    #[test]
    fn enforces_the_published_dsh_tag_schema_before_writing() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("cordis.patch.yml");
        for bad in [
            "!typo dark",
            "!!env HOME",
            "!!timestamp 2025-01-01",
            "!!js {value: expression}",
            "!<tag:example.org,2026:test> nope",
            "!!seq {invalid: true}",
            "!!int nonsense",
        ] {
            let text = format!("- id: ui-settings\n  config: {{theme: {bad}}}\n");
            fs::write(&path, &text).unwrap();
            assert!(inspect(&path, ALIAS).is_err(), "{bad}");
            assert!(configure(&path, ALIAS).is_err(), "{bad}");
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
            assert!(!backup_path(&path).exists());
        }
    }

    #[test]
    fn preserves_explicit_core_types_and_dsh_expressions() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("cordis.patch.yml");
        let text = "# 中文 !ignored\n%TAG !core! tag:yaml.org,2002:\n---\n- id: !!str settings\n  config:\n    label: '中文 !ignored'\n    path: &base !!js process.cwd()\n    alias: *base\n    home: !<tag:yaml.org,2002:js> process.env.HOME\n    jobs: !core!js '[]'\n";
        fs::write(&path, &text).unwrap();
        configure(&path, ALIAS).unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!("{text}{}", snippet(ALIAS))
        );

        let configured = snippet(ALIAS).replace("id: unfour-mcp", "id: !!str unfour-mcp");
        fs::write(&path, &configured).unwrap();
        assert_eq!(inspect(&path, ALIAS).unwrap(), McpClientStatus::Configured);
        for tag in ["!!js", "!<tag:yaml.org,2002:js>"] {
            fs::write(&path, configured.replace("!!str", tag)).unwrap();
            assert!(inspect(&path, ALIAS).is_err());
        }
    }

    #[test]
    fn standard_path_and_store_alias_are_single_stdio_commands() {
        let temp = tempdir().unwrap();
        for (i, command) in [r"D:\Program Files\User's Unfour\unfour-mcp.exe", ALIAS]
            .iter()
            .enumerate()
        {
            let path = temp.path().join(format!("{i}.yml"));
            configure(&path, command).unwrap();
            let text = fs::read_to_string(&path).unwrap();
            assert_eq!(text, snippet(command));
            let row = &parse(&path, &text).unwrap()[0]["insert"][0];
            assert_eq!(row["name"], PLUGIN);
            assert_eq!(row["config"]["command"], *command);
            assert_eq!(row["config"]["transport"], "stdio");
            assert_eq!(row["config"]["args"], Value::Sequence(vec![]));
            assert_eq!(
                inspect(&path, command).unwrap(),
                McpClientStatus::Configured
            );
            configure(&path, command).unwrap();
            assert!(!backup_path(&path).exists());
        }
    }

    #[test]
    fn merge_preserves_existing_yaml_and_backup_byte_for_byte_on_repeat() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("cordis.patch.yml");
        let before = "\u{feff}---\r\n# retained\r\n- id: ui-settings\r\n  config: {theme: dark}\r\n- insert:\r\n    - id: memory\r\n      name: '@deepseek-ai/dsh-mcp-client'\r\n      config:\r\n        serverName: memory\r\n        cwd: !!js process.cwd() # DSH expression\r\n";
        fs::write(&path, before).unwrap();
        configure(&path, ALIAS).unwrap();
        let after = fs::read_to_string(&path).unwrap();
        assert_eq!(
            after,
            format!("{before}{}", snippet(ALIAS).replace('\n', "\r\n"))
        );
        assert_eq!(fs::read_to_string(backup_path(&path)).unwrap(), before);
        configure(&path, ALIAS).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), after);
        assert_eq!(fs::read_to_string(backup_path(&path)).unwrap(), before);
    }

    #[test]
    fn supports_empty_commented_and_flow_style_patches_and_document_end() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("patch");
        for before in [
            "",
            "# dsh\n",
            "[] # original\n",
            "[{id: x, config: {}},] # original\n",
            "--- []\n",
            "[{id: x, config: 'text] # inside a quoted scalar'}] # footer\n",
            "---\n- id: other\n...\n# footer\n",
        ] {
            fs::write(&path, before).unwrap();
            configure(&path, ALIAS).unwrap();
            assert_eq!(inspect(&path, ALIAS).unwrap(), McpClientStatus::Configured);
            assert_eq!(fs::read_to_string(backup_path(&path)).unwrap(), before);
        }
    }

    #[test]
    fn fresh_desktop_profile_keeps_its_header_and_uses_the_readable_block() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("cordis.patch.yml");
        let header = "# Your patch layer for this dsh profile, applied after every bundle layer:\r\n# a top-level YAML array of loader patch entries (id-targeted config\r\n# overrides, disables, and insert lists; `!!js` expressions allowed).\r\n";
        fs::write(&path, format!("{header}[]\r\n")).unwrap();
        configure(&path, ALIAS).unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!("{header}{}", snippet(ALIAS).replace('\n', "\r\n"))
        );
    }

    #[test]
    fn conflicts_and_unreliable_documents_are_reported_without_writes() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("patch");
        let valid = snippet(ALIAS);
        for input in [
            valid.replace(ALIAS, "other-mcp.exe"),
            valid.replace("id: unfour-mcp", "id: unrelated"),
            valid.replace("serverName: unfour", "serverName: other"),
            valid.replace("serverName: unfour", "serverName: !!js unfour"),
            valid.replace("args: []", "args: [test]"),
            valid.repeat(2),
            format!("{valid}- id: unfour-mcp\n  disabled: true\n"),
            "- id: group\n  insert:\n    - id: helper\n      group: true\n      config:\n        - id: other\n          config: {serverName: unfour}\n".into(),
            "broken: [".into(), "not: a-list".into(), "- insert: {}\n".into(),
            "- id: foo\n  id: bar\n".into(), "[]\n---\n[]\n".into(),
        ] {
            fs::write(&path, &input).unwrap();
            let err = inspect(&path, ALIAS).unwrap_err().to_string();
            assert!(err.contains(&*path.display().to_string()));
            assert!(configure(&path, ALIAS).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), input);
            assert!(!backup_path(&path).exists());
        }
    }

    #[test]
    fn stale_snapshot_and_concurrent_creation_preserve_new_content() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("patch");
        fs::write(&path, "# newer\n").unwrap();
        for expected in [Some("# older\n"), None] {
            assert!(write_checked(&path, expected, &snippet(ALIAS)).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), "# newer\n");
            assert!(!backup_path(&path).exists());
        }
    }

    #[test]
    fn id_targeted_array_override_can_replace_group_children_or_ordinary_data() {
        let temp = tempdir().unwrap();
        let path = temp.path().join("patch");
        for child in [
            "{id: unfour-mcp, name: other}",
            "{id: x, name: '@deepseek-ai/dsh-mcp-client', config: {serverName: unfour, command: other}}",
            "{name: group, group: true, config: [{id: unfour-mcp, name: other}]}",
        ] {
            let text = format!("- id: existing-group\n  config:\n    - {child}\n");
            fs::write(&path, &text).unwrap();
            assert!(inspect(&path, ALIAS).is_err());
            assert!(configure(&path, ALIAS).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), text);
            assert!(!backup_path(&path).exists());
        }
        let ordinary = "- id: ui-settings\n  config: [red, 3, {id: 1, name: dark}, {config: {serverName: app}}]\n";
        fs::write(&path, ordinary).unwrap();
        configure(&path, ALIAS).unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!("{ordinary}{}", snippet(ALIAS))
        );
    }
}
