use super::{parse, problem, snapshot, snippet, McpClientStatus, ENTRY, PLUGIN, SERVER};
use serde::Serialize;
use serde_yaml_ng::{Mapping, Value};
use std::path::{Path, PathBuf};
use unfour_core::AppResult;

const MANAGER: &str = "@deepseek-ai/dsh-mcp-manager";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Layer {
    Profile,
    Global,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Manager,
    Client,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Issue {
    Conflict,
    Disabled,
}

#[derive(Debug, Serialize)]
pub(crate) struct Source {
    layer: Layer,
    kind: Kind,
    path: PathBuf,
    #[serde(skip_serializing_if = "Option::is_none")]
    issue: Option<Issue>,
}

pub(crate) struct Inspection {
    pub(crate) status: McpClientStatus,
    pub(crate) source: Option<Source>,
}

impl Inspection {
    fn from_source(source: Option<Source>) -> Self {
        let status = match &source {
            None => McpClientStatus::NotConfigured,
            Some(s) if s.issue.is_some() => McpClientStatus::Error,
            Some(_) => McpClientStatus::Configured,
        };
        Self { status, source }
    }
}

pub(super) enum Plan {
    Keep(Inspection),
    Append(Inspection),
}

impl Plan {
    pub(super) fn current(self) -> Inspection {
        match self {
            Self::Keep(result) => result,
            Self::Append(_) => Inspection::from_source(None),
        }
    }
}

// Value::as_str unwraps YAML tags. An opaque !!js expression is never
// evidence that the executable, transport, plugin or server name matches.
fn literal(value: &Value) -> Option<&str> {
    match value {
        Value::String(s) => Some(s),
        _ => None,
    }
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
        || child.get("name") == Some(&Value::from(MANAGER))
        || (child.get("name").is_some() && matches!(child.get("id"), Some(Value::Tagged(_))))
        || child.get("config").is_some_and(|config| {
            config.get("serverName") == Some(&Value::from(SERVER))
                || (child.get("group").is_some()
                    && matches!(config, Value::Sequence(_) | Value::Tagged(_)))
        })
        || child.get("<<").is_some()
}
// Keep static Cordis rows and apply id-targeted overrides in load order.
// Only root rows are eligible to satisfy the one-click configuration.
#[derive(Clone)]
struct Row {
    fields: Mapping,
    position: Position,
    layer: Layer,
    disabled_by: Option<Layer>,
}

fn manager(fields: &Mapping) -> bool {
    fields.get("name").and_then(literal) == Some(MANAGER)
}

fn collect(
    path: &Path,
    layer: Layer,
    row: &Value,
    position: Position,
    rows: &mut Vec<Row>,
) -> AppResult<()> {
    let Some(entry) = row.as_mapping() else {
        return Err(problem(path, "a Cordis entry must be a mapping"));
    };
    let id = entry.get("id").and_then(literal);
    let name = entry.get("name").and_then(literal);
    let config = entry.get("config");
    let server = config.and_then(|c| c.get("serverName")).and_then(literal);
    let insert = entry.get("insert").filter(|_| position == Position::Patch);
    let patch_id = id.filter(|_| position == Position::Patch && insert.is_none());
    let target = patch_id.and_then(|id| {
        rows.iter_mut()
            .rfind(|r| r.fields.get("id").and_then(literal) == Some(id))
    });
    if let Some(row) = &target {
        if name
            .is_some_and(|s| !s.is_empty() && Some(s) != row.fields.get("name").and_then(literal))
        {
            return Ok(());
        }
    } else if patch_id.is_some() && !matches!(config, Some(Value::Sequence(_))) {
        // Only a sequence needs further inspection for possible bundle group children.
        return Ok(());
    }
    let strict = layer == Layer::Profile
        || matches!(id, Some(ENTRY | "mcp-manager"))
        || server == Some(SERVER)
        || manager(entry)
        || target.as_ref().is_some_and(|r| {
            matches!(
                r.fields.get("name").and_then(literal),
                Some(MANAGER | PLUGIN)
            )
        });
    if strict {
        if entry.contains_key("<<") {
            return Err(problem(
                path,
                "cannot safely resolve a YAML merge key in a Cordis entry",
            ));
        }
        static_string(path, entry, "id")?;
        static_string(path, entry, "name")?;
        match config {
            Some(Value::Mapping(map)) => {
                static_string(path, map, "serverName")?;
                if map.contains_key("<<")
                    && (name.is_none() || name == Some(PLUGIN) || manager(entry))
                {
                    return Err(problem(
                        path,
                        "cannot safely resolve a YAML merge key in MCP config",
                    ));
                }
            }
            Some(Value::Tagged(_)) if name.is_none() || name == Some(PLUGIN) || manager(entry) => {
                return Err(problem(path, "cannot safely resolve a tagged MCP config"));
            }
            _ => {}
        }
    }

    if let Some(existing) = target {
        // DSH replaces the whole config, retaining row fields omitted by the patch.
        for key in ["config", "disabled"] {
            if let Some(value) = entry.get(key) {
                existing.fields.insert(Value::from(key), value.clone());
                existing.layer = layer;
                if key == "disabled" {
                    existing.disabled_by = Some(layer);
                }
            }
        }
    } else if position != Position::Patch {
        rows.push(Row {
            fields: entry.clone(),
            position,
            layer,
            disabled_by: entry.contains_key("disabled").then_some(layer),
        });
    }
    if let Some(insert) = insert {
        let entries = insert
            .as_sequence()
            .ok_or_else(|| problem(path, "insert must be a sequence of Cordis entries"))?;
        let position = if id.is_none() {
            Position::RootEntry
        } else {
            Position::NestedEntry
        };
        for child in entries {
            collect(path, layer, child, position, rows)?;
        }
    } else if position == Position::Patch && id.is_none() {
        if strict {
            return Err(problem(path, "expected a Cordis patch with id or insert"));
        }
    } else {
        let group = entry.get("group");
        let known_group = group == Some(&Value::Bool(true));
        if strict && position != Position::Patch && name.is_none() && !known_group {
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
                    collect(path, layer, child, Position::NestedEntry, rows)?;
                }
            }
        } else if strict && known_group && matches!(config, Some(Value::Tagged(_))) {
            return Err(problem(path, "cannot safely resolve a tagged group config"));
        }
    }
    Ok(())
}

fn stdio(config: &Value, command: &str) -> bool {
    config.get("transport").and_then(literal) == Some("stdio")
        && config.get("command").and_then(literal) == Some(command)
        && match config.get("args") {
            None => true,
            Some(args) => args.as_sequence().is_some_and(Vec::is_empty),
        }
}

impl Row {
    fn classify(&self, command: &str) -> Option<(Kind, Option<Issue>)> {
        let entry = &self.fields;
        let active = matches!(
            entry.get("disabled"),
            None | Some(Value::Bool(false)) | Some(Value::Null)
        );
        let config = entry.get("config");
        let id = entry.get("id").and_then(literal);
        // The id is reserved even when the row names a different plugin.
        if id == Some(ENTRY)
            || config.and_then(|c| c.get("serverName")).and_then(literal) == Some(SERVER)
        {
            let issue = if self.disabled_by == Some(Layer::Global)
                && id == Some(ENTRY)
                && entry.get("disabled") == Some(&Value::Bool(true))
            {
                Some(Issue::Disabled)
            } else if active
                && self.position == Position::RootEntry
                && entry.get("name").and_then(literal) == Some(PLUGIN)
                && config.is_some_and(|c| {
                    c.get("serverName").and_then(literal) == Some(SERVER) && stdio(c, command)
                })
            {
                None
            } else {
                Some(Issue::Conflict)
            };
            return Some((Kind::Client, issue));
        }
        if !manager(entry) {
            return None;
        }
        let servers = config?.get("servers")?;
        let Value::Mapping(servers) = servers else {
            return Some((Kind::Manager, Some(Issue::Conflict)));
        };
        let Some(server) = servers.get(SERVER) else {
            return servers
                .contains_key("<<")
                .then_some((Kind::Manager, Some(Issue::Conflict)));
        };
        let valid = active
            && self.position == Position::RootEntry
            && stdio(server, command)
            && server.get("url").is_none_or(|url| literal(url) == Some(""))
            && server
                .get("headers")
                .is_none_or(|headers| matches!(headers, Value::Mapping(map) if map.is_empty()))
            && matches!(server.get("enabled"), None | Some(Value::Bool(true)));
        Some((Kind::Manager, (!valid).then_some(Issue::Conflict)))
    }
}

pub(super) fn plan(
    profile: &Path,
    patches: &[Value],
    global: Option<&Path>,
    command: &str,
) -> AppResult<Plan> {
    // Web/Desktop ship this mount. All other known targets come from entries.
    let mut rows = vec![Row {
        fields: Mapping::from_iter([
            (Value::from("id"), Value::from("mcp-manager")),
            (Value::from("name"), Value::from(MANAGER)),
        ]),
        position: Position::RootEntry,
        layer: Layer::Profile,
        disabled_by: None,
    }];
    for patch in patches {
        collect(profile, Layer::Profile, patch, Position::Patch, &mut rows)?;
    }
    let global_patches = global
        .map(|path| parse(path, &snapshot(path)?.unwrap_or_default()))
        .transpose()?
        .unwrap_or_default();
    let inspect_global = |mut rows: Vec<Row>| -> AppResult<Inspection> {
        if let Some(path) = global {
            for patch in &global_patches {
                collect(path, Layer::Global, patch, Position::Patch, &mut rows)?;
            }
        }
        Ok(classify(rows, profile, global, command))
    };
    let current = inspect_global(rows.clone())?;
    if current.status != McpClientStatus::NotConfigured {
        return Ok(Plan::Keep(current));
    }
    // The generated insert runs after profile patches and before global ones.
    for patch in parse(profile, &snippet(command))? {
        collect(profile, Layer::Profile, &patch, Position::Patch, &mut rows)?;
    }
    let candidate = inspect_global(rows)?;
    if candidate.status == McpClientStatus::Configured {
        Ok(Plan::Append(candidate))
    } else {
        Ok(Plan::Keep(candidate))
    }
}

fn classify(rows: Vec<Row>, profile: &Path, global: Option<&Path>, command: &str) -> Inspection {
    let mut source: Option<Source> = None;
    let mut disabled = None;
    for row in rows {
        if let Some((kind, mut issue)) = row.classify(command) {
            if source.is_some() && issue.is_none() {
                issue = Some(Issue::Conflict);
            }
            let path = match row.layer {
                Layer::Global => global.expect("global rows come from a global patch"),
                Layer::Profile => profile,
            };
            let found = Source {
                kind,
                layer: row.layer,
                path: path.to_owned(),
                issue,
            };
            // Disabling the one-click id cannot disable an independently
            // mounted manager or a home client with another id.
            if issue == Some(Issue::Disabled) {
                disabled = Some(found);
                continue;
            }
            source = Some(found);
            if issue.is_some() {
                break;
            }
        }
    }
    Inspection::from_source(source.or(disabled))
}
