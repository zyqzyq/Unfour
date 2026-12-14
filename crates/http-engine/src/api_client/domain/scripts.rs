use tree_sitter::Node;
use unfour_core::redaction::{
    is_sensitive_key, is_variable_template, scrub_definition_text, REDACTED_VALUE,
};

/// Older projections replaced individual lines. A partial program is not
/// executable, even when the remaining lines look valid on their own.
fn incomplete(source: &str) -> bool {
    source
        .lines()
        .any(|line| line.trim().trim_end_matches(';') == REDACTED_VALUE)
}

/// A missing field is an explicit removal. A mask means the sender could not
/// supply the script. Never interpolate old lines into a new program.
pub(in crate::api_client) fn restore_script(incoming: &mut Option<String>, local: Option<&str>) {
    if incoming.as_deref().is_some_and(incomplete) {
        *incoming = local.filter(|text| !incomplete(text)).map(str::to_owned);
    }
}

pub(super) fn project(script: &mut Option<String>) {
    let Some(source) = script.as_deref() else {
        return;
    };
    if incomplete(source) || contains_secret(source) {
        // Keep the existing wire marker, but never publish a partial program.
        *script = Some(REDACTED_VALUE.into());
    }
}

/// Inspect syntax only. In particular, do not execute an imported program to
/// discover whether a binding will produce a credential at runtime.
fn contains_secret(source: &str) -> bool {
    if source.len() > crate::script_runtime::SCRIPT_MAX_LENGTH_BYTES
        || source.contains("@unfour-secret:")
        || source.to_ascii_uppercase().contains("PRIVATE KEY-----")
    {
        return true;
    }
    let mut parser = tree_sitter::Parser::new();
    if parser
        .set_language(&tree_sitter_javascript::LANGUAGE.into())
        .is_err()
    {
        return true;
    }
    let Some(tree) = parser.parse(source, None) else {
        return true;
    };
    let root = tree.root_node();
    if root.has_error() && scrub_definition_text(source) != source {
        return true;
    }

    // Walk iteratively, carrying sensitivity only into the expression that
    // supplies a value. Guards, selectors and lookup keys are metadata.
    let mut pending = vec![(root, false)];
    while let Some((node, sensitive)) = pending.pop() {
        match node.kind() {
            "comment" | "string" | "string_fragment" => {
                let text = unquote(node, source);
                if sensitive
                    && node.kind() != "comment"
                    && !text.is_empty()
                    && text != "Bearer "
                    && !is_variable_template(text)
                {
                    return true;
                }
                if embedded_credential(text) {
                    return true;
                }
                continue;
            }
            "number" | "escape_sequence" if sensitive => return true,
            _ => {}
        }
        let binding = sensitive_value(node, source);
        let header = node.kind() == "object" && credential_row(node, source);
        let selector = match node.kind() {
            "subscript_expression" => node.child_by_field_name("index"),
            "ternary_expression" => node.child_by_field_name("condition"),
            "binary_expression"
                if node
                    .child_by_field_name("operator")
                    .is_some_and(|op| op.kind() == "&&") =>
            {
                node.child_by_field_name("left")
            }
            "pair" => node.child_by_field_name("key"),
            "arguments" if method(node, source) == Some("get") => children(node).next(),
            _ => None,
        };
        for child in node.named_children(&mut node.walk()) {
            let carries_value = sensitive && Some(child) != selector && !child.is_extra();
            let header_value = header
                && child.kind() == "pair"
                && child
                    .child_by_field_name("key")
                    .is_some_and(|k| key(k, source) == "value");
            pending.push((
                child,
                carries_value || Some(child) == binding || header_value,
            ));
        }
    }
    false
}

// In a comment or a string, check the name immediately before the separator.
// A label followed by prose about tokens is not itself a credential field.
fn embedded_credential(text: &str) -> bool {
    let assignment = text.split_inclusive(['=', ':']).any(|part| {
        part.strip_suffix(['=', ':']).is_some_and(|left| {
            left.rsplit(|c: char| !c.is_alphanumeric() && !matches!(c, '_' | '-'))
                .find(|word| !word.is_empty())
                .is_some_and(is_sensitive_key)
        })
    });
    (assignment || text.contains("</") || text.contains(".set("))
        && scrub_definition_text(text) != text
}

fn unquote<'s>(node: Node<'_>, source: &'s str) -> &'s str {
    let text = &source[node.byte_range()];
    if matches!(node.kind(), "string" | "template_string") {
        if let Some(quote) = text.chars().next() {
            return text
                .strip_prefix(quote)
                .and_then(|s| s.strip_suffix(quote))
                .unwrap_or(text);
        }
    }
    text
}

fn key<'s>(node: Node<'_>, source: &'s str) -> &'s str {
    let property = match node.kind() {
        "member_expression" => node.child_by_field_name("property"),
        "subscript_expression" => node.child_by_field_name("index"),
        _ => None,
    };
    unquote(property.unwrap_or(node), source)
}

fn children(node: Node<'_>) -> impl Iterator<Item = Node<'_>> {
    (0..node.named_child_count())
        .filter_map(move |i| node.named_child(i))
        .filter(|n| !n.is_extra())
}

fn method<'s>(args: Node<'_>, source: &'s str) -> Option<&'s str> {
    let function = args.parent()?.child_by_field_name("function")?;
    Some(key(function, source))
}

fn sensitive_value<'tree>(node: Node<'tree>, source: &str) -> Option<Node<'tree>> {
    let (target, value) = match node.kind() {
        "variable_declarator" => ("name", "value"),
        "assignment_expression" | "augmented_assignment_expression" | "assignment_pattern" => {
            ("left", "right")
        }
        "pair" => ("key", "value"),
        "arguments"
            if matches!(
                method(node, source),
                Some("set" | "add" | "append" | "upsert")
            ) =>
        {
            let mut args = children(node);
            return if is_sensitive_key(key(args.next()?, source)) {
                args.next()
            } else {
                None
            };
        }
        _ => return None,
    };
    if is_sensitive_key(key(node.child_by_field_name(target)?, source)) {
        node.child_by_field_name(value)
    } else {
        None
    }
}

// A header row may list value before key. Inspect every value within the
// same object independently of field order and comments.
fn credential_row(object: Node<'_>, source: &str) -> bool {
    children(object).filter(|p| p.kind() == "pair").any(|pair| {
        pair.child_by_field_name("key")
            .is_some_and(|k| matches!(key(k, source), "name" | "key"))
            && pair
                .child_by_field_name("value")
                .is_some_and(|v| is_sensitive_key(key(v, source)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_regression_dynamic_bindings_are_source_not_credential_literals() {
        for source in [
            "pm.environment.set('token', pm.response.json().access_token);",
            "const data = pm.response.json();\r\nconst token = data.access_token;\r\npm.variables.set('token', token);",
            "pm.environment.set(\n  'token',\n  pm.response.json()['access_token']\n);",
            "pm.environment.set(\"auth_token\", pm.variables.get('token'));",
            "const password = pm.environment.get('db_password');",
            "// Step 1: use the access_token\nconst token = pm.response.json().access_token;",
            "// token; valid credentials come from the response\npm.environment.set('token', pm.response.json().access_token); // save token",
            "if (pm.response.code === 200 && pm.response.json().access_token) { pm.environment.set('token', pm.response.json().access_token); }",
            "const r = pm.response.json(); r && r.token && pm.environment.set('token', normalize(r.token));",
            "function persist(data) { if (data && data.token) { pm.environment.set(/* key */ 'token', String(data.token).trim()) } }",
            "const token = getToken(pm.response.json(), pm.variables.get('fallback'));",
            "const token = pm.response.code === 200 && pm.response.json().access_token;",
            "const token = pm.response.code === 200 ? pm.response.json().token : pm.variables.get('token');",
            "pm.request.headers.upsert({ key: 'Authorization', value: `Bearer ${pm.variables.get('token')}` });",
            "pm.environment.set('token', pm.response.json().items[0]['access_token']);",
            "pm.environment.set('token', pm.response.json()?.data?.['access_token'] || '');",
            "pm.test('token available', () => pm.expect(pm.response.json().token).to.be.a('string'));",
            "if (data.token) { pm.environment.set('token', data.token); }",
            "const data = pm.response.json()\npm.environment.set('token', data.access_token)",
            "pm.request.headers.upsert({ key: 'Authorization', value: 'Bearer ' + pm.variables.get('token') });",
            "const authorization = 'Bearer ' + pm.response.json().token;",
            "pm.environment.set('token', pm.response.headers.get('X-Auth-Token'));",
        ] {
            let mut projected = Some(source.to_owned());
            project(&mut projected);
            assert_eq!(projected.as_deref(), Some(source));
            restore_script(&mut projected, None);
            assert_eq!(projected.as_deref(), Some(source));
        }
        for source in [
            "pm.environment.set('token', 'sentinel');",
            "pm.environment.set(\n  'token',\n  'sentinel'\n);",
            "pm.variables.set('token', pm.response.json().token || 'sentinel');",
            "const token = pm.environment.get('token') + 'sentinel';",
            "pm.environment.set('token', pm.response.json().token); const secret = 'sentinel';",
            "pm.request.headers.upsert({key: 'Authorization', value: 'Bearer sentinel'});",
            "pm.environment.set ('token', 'sentinel');",
            "if (data.token) { pm.environment.set('token', 'sentinel'); }",
            "const token = 123456;",
            "if (ok && data.token) { pm.environment.set(/* key */ 'token', 'sentinel'); }",
            "const token = normalize('sentinel'); // do not send",
            "pm.response.code === 200 && pm.variables.set('token', 'sentinel');",
            "const token = pm.response.code === 200 ? pm.response.json().token : 'sentinel';",
            "const authorization = `Bearer sentinel-${data.token}`;",
            "pm.request.headers.upsert({key: 'Authorization', value:'sentinel', value: data.token});",
            "const log = 'Authorization: Bearer sentinel';",
            "/* old value: password=sentinel */\nconst token = pm.response.json().token;",
            "data['password'] = 'sentinel';",
            "pm.variables.set('token', pm.response.json().token || 'sentinel;hardcoded');",
            "const data = { password: 'sentinel' };",
            "pm.request.headers.upsert({value:'Bearer sentinel', key:'Authorization'});",
            "// password=sentinel\npm.environment.set('token', pm.response.json().token);",
        ] {
            let mut projected = Some(source.to_owned());
            project(&mut projected);
            assert_eq!(projected.as_deref(), Some(REDACTED_VALUE), "{source}");
            restore_script(&mut projected, None);
            assert_eq!(projected, None);
        }
    }
}
