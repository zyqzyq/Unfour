use super::{meaningful_line, problem};
use saphyr_parser::{Event, Parser, ScalarStyle};
use serde_yaml_ng::Value;
use std::borrow::Cow;
use std::path::Path;
use unfour_core::AppResult;

// The parser has identified a tagged node. Its span may start at an anchor
// placed before the tag, with separation and comments between the two.
fn tag_offset(node: &str) -> Option<(usize, usize)> {
    let mut tag = node;
    if tag.starts_with('&') {
        tag = &tag[tag.find(char::is_whitespace)?..];
        loop {
            tag = tag.trim_start();
            if !tag.starts_with('#') {
                break;
            }
            tag = &tag[tag.find(['\r', '\n'])?..];
        }
    }
    if !tag.starts_with('!') {
        return None;
    }
    let len = if tag.starts_with("!<") {
        tag.find('>')? + 1
    } else {
        tag.find(|c: char| c.is_whitespace() || matches!(c, ',' | '[' | ']' | '{' | '}'))
            .unwrap_or(tag.len())
    };
    Some((node.len() - tag.len(), len))
}

fn dsh_yaml_input<'a>(path: &Path, text: &'a str) -> AppResult<Cow<'a, str>> {
    if !text.contains('!') {
        return Ok(Cow::Borrowed(text));
    }
    // Cordis rc.5 uses js-yaml's JSON schema plus a scalar !!js tag.
    // Inspect resolved tags even on keys and unrelated fields. Serde's
    // decoder otherwise silently loses unknown URI tags.
    let mut output = String::new();
    let mut copied = 0;
    let mut offsets = text.char_indices().enumerate();
    for parsed in Parser::new_from_iter(text.chars()) {
        let (event, span) = parsed.map_err(|e| {
            problem(
                path,
                format!(
                    "invalid YAML at line {}, column {}",
                    e.marker().line(),
                    e.marker().col() + 1
                ),
            )
        })?;
        let (tag, kind) = match &event {
            Event::Scalar(value, ScalarStyle::Plain, _, Some(tag)) if value.is_empty() => {
                (tag, "empty")
            }
            Event::Scalar(_, _, _, Some(tag)) => (tag, "scalar"),
            Event::SequenceStart(_, Some(tag)) => (tag, "seq"),
            Event::MappingStart(_, Some(tag)) => (tag, "map"),
            _ => continue,
        };
        let uri = format!("{}{}", tag.handle, tag.suffix);
        let core = uri.strip_prefix("tag:yaml.org,2002:");
        match (kind, core) {
            ("scalar", Some("js")) => {
                // Keep the expression opaque in the value tree. Only change
                // the tag token in the inspection copy, retaining anchors.
                let (_, (byte, _)) = offsets
                    .find(|(i, _)| *i == span.start.index())
                    .ok_or_else(|| problem(path, "could not locate the YAML tag"))?;
                let (skip, len) = tag_offset(&text[byte..])
                    .ok_or_else(|| problem(path, "could not locate the YAML tag"))?;
                let start = byte + skip;
                output.push_str(&text[copied..start]);
                output.push_str("!<!dsh-js>");
                copied = start + len;
            }
            ("scalar" | "empty", Some("str" | "int" | "float" | "bool" | "null"))
            | ("seq", Some("seq"))
            | ("map", Some("map")) => (),
            _ if uri == "!" => (),
            _ => {
                return Err(problem(
                    path,
                    format!(
                        "unsupported DSH YAML tag or node type at line {}, column {}",
                        span.start.line(),
                        span.start.col() + 1
                    ),
                ))
            }
        }
    }
    if copied == 0 {
        return Ok(Cow::Borrowed(text));
    }
    output.push_str(&text[copied..]);
    Ok(Cow::Owned(output))
}

pub(super) fn parse(path: &Path, text: &str) -> AppResult<Vec<Value>> {
    let text = text.trim_start_matches('\u{feff}');
    if !text.lines().any(meaningful_line) {
        return Ok(Vec::new());
    }
    let input = dsh_yaml_input(path, text)?;
    match serde_yaml_ng::from_str(&input) {
        Ok(Value::Sequence(rows)) => Ok(rows),
        Ok(_) => Err(problem(path, "expected a YAML sequence of Cordis patches")),
        // Parser messages can echo private values from profile configuration.
        Err(error) => {
            let reason = "invalid or unsupported YAML patch document";
            match error.location() {
                Some(mark) => Err(problem(
                    path,
                    format!("{reason} at line {}, column {}", mark.line(), mark.column()),
                )),
                None => Err(problem(path, reason)),
            }
        }
    }
}
