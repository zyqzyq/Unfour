use unfour_core::redaction::{is_variable_template, scrub_definition_text, REDACTED_VALUE};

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
    if incomplete(source)
        || source.contains("@unfour-secret:")
        || source.split(';').any(sensitive_statement)
    {
        // Keep the existing wire marker, but never publish a partial program.
        *script = Some(REDACTED_VALUE.into());
    }
}

fn sensitive_statement(statement: &str) -> bool {
    // Also catch a literal split across the lines of a .set(...) call.
    let compact = statement.replace(['\r', '\n'], " ");
    let normalized = match compact.split_once(".set") {
        Some((before, args)) if args.trim_start().starts_with('(') => {
            format!("{before}.set{}", args.trim_start())
        }
        _ => compact,
    };
    if scrub_definition_text(&normalized) == normalized {
        return false;
    }
    if dynamic_statement(normalized.trim()) {
        return false;
    }
    // JavaScript also permits newline-separated assignments without semicolons.
    // Require every line to be a complete binding, never a literal fragment.
    !statement
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .all(dynamic_statement)
}

/// Extract the value of a simple binding without evaluating JavaScript.
/// The name of a variable or header is metadata, not the assigned value.
fn binding_value(text: &str) -> Option<&str> {
    let text = if let Some(guarded) = text
        .strip_prefix("if")
        .and_then(|s| s.trim_start().strip_prefix('('))
    {
        let (condition, rest) = guarded.split_once(')')?;
        if !valid_key(condition.trim()) {
            return None;
        }
        rest.trim_start().trim_start_matches('{').trim()
    } else {
        text
    };

    if let Some((receiver, args)) = text.split_once(".set(") {
        if !matches!(
            receiver,
            "pm.environment" | "pm.variables" | "pm.globals" | "pm.collectionVariables"
        ) {
            return None;
        }
        let (slot, value) = args
            .trim_end_matches('}')
            .trim_end()
            .strip_suffix(')')?
            .split_once(',')?;
        return slot_name(slot.trim()).then_some(value.trim());
    }
    if let Some(header) = text.strip_prefix("pm.request.headers.upsert(") {
        let fields = header
            .strip_suffix(')')?
            .trim()
            .strip_prefix('{')?
            .strip_suffix('}')?;
        let (key, value) = fields.split_once(',')?;
        let key = key.trim().strip_prefix("key:")?.trim();
        let value = value.trim().strip_prefix("value:")?.trim();
        return slot_name(key).then_some(value);
    }
    if let Some((left, right)) = text.split_once('=') {
        return left
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '\t' | '_' | '$' | '.'))
            .then_some(right.trim());
    }
    text.starts_with("pm.").then_some(text)
}

/// Only reference names, property selectors and a public scheme may appear
/// as quoted text. A literal fallback or concatenated secret stays private.
fn dynamic_statement(text: &str) -> bool {
    let Some(expression) = binding_value(text) else {
        return false;
    };
    let expression = ["'Bearer '", "\"Bearer \""]
        .iter()
        .find_map(|prefix| {
            expression
                .strip_prefix(prefix)?
                .trim_start()
                .strip_prefix('+')
        })
        .unwrap_or(expression)
        .trim();
    if quoted(expression).is_some_and(is_variable_template) {
        return true;
    }
    if !expression.starts_with(|c: char| c.is_alphabetic() || matches!(c, '_' | '$')) {
        return false;
    }

    let mut rest = expression;
    while let Some((index, quote)) = rest
        .char_indices()
        .find(|(_, c)| matches!(c, '\'' | '"' | '`'))
    {
        let before = rest[..index].trim_end();
        if !(before.ends_with(".get(") || before.ends_with(".unset(") || before.ends_with('[')) {
            return false;
        }
        let Some((name, after)) = rest[index + 1..].split_once(quote) else {
            return false;
        };
        if !name.is_empty() && !valid_key(name) {
            return false;
        }
        rest = after;
    }
    !expression.contains(['=', ';', '{', '}', '/', '\\'])
}

fn quoted(value: &str) -> Option<&str> {
    let quote = value.chars().next().filter(|c| matches!(c, '\'' | '"'))?;
    value.strip_prefix(quote)?.strip_suffix(quote)
}

fn slot_name(value: &str) -> bool {
    valid_key(value) || quoted(value).is_some_and(valid_key)
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | '$'))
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
        ] {
            let mut projected = Some(source.to_owned());
            project(&mut projected);
            assert_eq!(projected.as_deref(), Some(REDACTED_VALUE), "{source}");
            restore_script(&mut projected, None);
            assert_eq!(projected, None);
        }
    }
}
