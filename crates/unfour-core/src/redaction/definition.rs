use super::{is_sensitive_key, REDACTED_VALUE};

/// Only a whole, unresolved reference may pass through a credential slot.
pub fn is_variable_template(value: &str) -> bool {
    value
        .strip_prefix("Bearer ")
        .unwrap_or(value)
        .strip_prefix("{{")
        .and_then(|v| v.strip_suffix("}}"))
        .is_some_and(|name| valid_name(name.trim()))
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

fn unquote(text: &str) -> Option<&str> {
    let quote = text.chars().next().filter(|c| matches!(c, '\'' | '"'))?;
    text.strip_prefix(quote)?.strip_suffix(quote)
}

fn reference_assignment(line: &str) -> bool {
    let Some((left, right)) = line.split_once(['=', ':']) else {
        return is_variable_template(line.trim());
    };
    // Restrict this exception to a single simple assignment or header.
    let name = left
        .trim()
        .strip_prefix("const ")
        .or_else(|| left.trim().strip_prefix("let "))
        .unwrap_or(left.trim());
    if !valid_name(name) {
        return false;
    }
    let right = right.trim().trim_end_matches(';').trim();
    is_variable_template(unquote(right).unwrap_or(right))
        || [
            "pm.environment.get(",
            "pm.variables.get(",
            "pm.globals.get(",
        ]
        .iter()
        .any(|prefix| {
            right
                .strip_prefix(prefix)
                .and_then(|s| s.strip_suffix(')'))
                .and_then(|s| unquote(s.trim()))
                .is_some_and(valid_name)
        })
}

/// Scan portable scripts, SQL and unstructured body text. This is a fallback
/// for obvious literals. Never run this on the user's execution source.
pub fn scrub_definition_text(text: &str) -> String {
    let mut private_key = false;
    text.split_inclusive('\n')
        .map(|line| {
            let upper = line.to_ascii_uppercase();
            private_key |= upper.contains("-----BEGIN ") && upper.contains("PRIVATE KEY-----");
            let hide = private_key || line.contains("@unfour-secret:") || sensitive_literal(line);
            if upper.contains("-----END ") && upper.contains("PRIVATE KEY-----") {
                private_key = false;
            }
            if hide {
                format!(
                    "{REDACTED_VALUE}{}",
                    &line[line.trim_end_matches(['\r', '\n']).len()..]
                )
            } else {
                line.to_string()
            }
        })
        .collect()
}

fn sensitive_literal(line: &str) -> bool {
    // Check identifiers individually. Matching the entire line would treat a
    // harmless "const max_tokens = 250" as an assignment of a bearer token.
    if reference_assignment(line) {
        return false;
    }
    let mut words = line.split(|c: char| !c.is_alphanumeric() && !matches!(c, '-' | '_'));
    words.any(|word| {
        is_sensitive_key(word)
            && (line.contains(['=', ':'])
                || line.contains(".set(")
                || line.contains("</")
                || matches!(
                    word.to_ascii_lowercase().as_str(),
                    "password"
                        | "passwd"
                        | "passphrase"
                        | "authorization"
                        | "cookie"
                        | "x-api-key"
                        | "x-auth-token"
                ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outbound_safety_definition_lines() {
        for line in [
            "const token = pm.environment.get('token');",
            "Authorization: Bearer {{token}}",
            "let secret = '{{value}}';",
        ] {
            assert_eq!(scrub_definition_text(line), line);
        }
        for line in [
            "pm.environment.set('token', 'sentinel')",
            "<secret>sentinel</secret>",
            "const token = '{{ref}}-sentinel';",
            "const token = pm.environment.get('token') + 'sentinel';",
        ] {
            assert_eq!(scrub_definition_text(line), REDACTED_VALUE);
        }
        assert_eq!(
            scrub_definition_text(
                "const max_tokens = 250;\r\nconst token = 'sentinel';\nreturn true;"
            ),
            "const max_tokens = 250;\r\n<redacted>\nreturn true;"
        );
        assert_eq!(
            scrub_definition_text(
                "-----BEGIN TEST PRIVATE KEY-----\nabc\n-----END TEST PRIVATE KEY-----\nok"
            ),
            "<redacted>\n<redacted>\n<redacted>\nok"
        );
    }
}
