use std::collections::HashMap;
use std::sync::OnceLock;
use unfour_core::models::{
    KeyValue, TemporaryVariablePreviewInput, VariableScope, VariableSource, WorkspaceEnvironment,
    WorkspaceVariable, WorkspaceVariablePreview,
};
use unfour_core::redaction::{
    is_sensitive_flow_name, is_sensitive_workspace_variable, url_contains_credentials,
};
use unfour_core::{AppError, AppResult};

enum BindingValue {
    Text(String),
    // The draft owns the actual value. It never crosses preview IPC.
    Local {
        index: usize,
        empty: bool,
        contains_secret_reference: bool,
    },
}

struct Binding {
    value: BindingValue,
    is_secret: bool,
    scope: VariableScope,
    overridden_scopes: Vec<VariableScope>,
}

/// Ephemeral values and provenance shared by execution and read-only preview.
pub struct WorkspaceVariableResolver {
    values: HashMap<String, Binding>,
    environment_name: Option<String>,
    secrets: OnceLock<Vec<String>>,
}

impl WorkspaceVariableResolver {
    pub(super) fn new(
        workspace: &[WorkspaceVariable],
        environment: Option<&WorkspaceEnvironment>,
        overrides: &[KeyValue],
    ) -> Self {
        let mut resolver = Self {
            values: HashMap::new(),
            secrets: OnceLock::new(),
            environment_name: environment.map(|env| env.name.clone()),
        };
        for variable in workspace.iter().filter(|v| v.is_enabled) {
            resolver.bind(
                &variable.key,
                BindingValue::Text(variable.value.clone()),
                VariableScope::Workspace,
                variable.is_secret,
            );
        }
        for variable in environment
            .iter()
            .flat_map(|e| &e.variables)
            .filter(|v| v.is_enabled)
        {
            resolver.bind(
                &variable.key,
                BindingValue::Text(variable.value.clone()),
                VariableScope::Environment,
                variable.is_secret,
            );
        }
        for variable in overrides.iter().filter(|v| v.enabled) {
            resolver.bind(
                &variable.key,
                BindingValue::Text(variable.value.clone()),
                VariableScope::Temporary,
                false,
            );
        }
        resolver
    }

    fn bind(&mut self, key: &str, value: BindingValue, scope: VariableScope, mut is_secret: bool) {
        self.secrets.take();
        let mut overridden_scopes = Vec::new();
        if let Some(previous) = self.values.remove(key) {
            overridden_scopes = previous.overridden_scopes;
            if previous.scope != scope {
                overridden_scopes.push(previous.scope);
            }
            if scope == VariableScope::Temporary {
                is_secret |= previous.is_secret;
            }
        }
        self.values.insert(
            key.into(),
            Binding {
                value,
                is_secret,
                scope,
                overridden_scopes,
            },
        );
    }

    pub(super) fn overlay_preview_variables(
        &mut self,
        overrides: &[TemporaryVariablePreviewInput],
    ) {
        for (index, variable) in overrides.iter().enumerate().filter(|(_, v)| v.enabled) {
            self.bind(
                &variable.key,
                BindingValue::Local {
                    index,
                    empty: variable.empty,
                    contains_secret_reference: variable.contains_secret_reference,
                },
                VariableScope::Temporary,
                false,
            );
        }
    }

    pub(super) fn preview(
        &self,
        key: &str,
        field_key: Option<&str>,
        sensitive_field_key: Option<&str>,
        sensitive_field: bool,
    ) -> WorkspaceVariablePreview {
        let Some(binding) = self.values.get(key) else {
            return WorkspaceVariablePreview::Undefined;
        };
        let origin = VariableSource {
            source: binding.scope,
            overridden_scopes: binding.overridden_scopes.clone(),
            environment_name: if binding.scope == VariableScope::Environment {
                self.environment_name.clone()
            } else {
                None
            },
        };
        // A template in the field name can resolve to Authorization, Cookie, etc.
        // Until its name resolves, a public projection would be unsafe.
        let (empty, secret) = match &binding.value {
            BindingValue::Text(value) => (
                value.is_empty(),
                is_sensitive_workspace_variable(key, value, binding.is_secret)
                    || url_contains_credentials(value),
            ),
            BindingValue::Local {
                empty,
                contains_secret_reference,
                ..
            } => (
                *empty,
                *contains_secret_reference
                    || is_sensitive_workspace_variable(key, "", binding.is_secret),
            ),
        };
        let masked = sensitive_field
            || secret
            || field_key.is_some_and(|field| self.sensitive_field_name(field, sensitive_field_key));
        match (masked, empty, &binding.value) {
            (true, true, _) => WorkspaceVariablePreview::MaskedEmpty(origin),
            (true, false, _) => WorkspaceVariablePreview::MaskedSet(origin),
            (false, true, _) => WorkspaceVariablePreview::Empty(origin),
            (false, false, BindingValue::Local { index, .. }) => {
                WorkspaceVariablePreview::TemporaryValue {
                    index: *index,
                    origin,
                }
            }
            (false, false, BindingValue::Text(value)) => WorkspaceVariablePreview::Value {
                origin,
                value: value.clone(),
            },
        }
    }

    fn sensitive_field_name(&self, field_key: &str, sensitive_field_key: Option<&str>) -> bool {
        let Ok(name) = self.resolve(field_key) else {
            return true;
        };
        is_sensitive_flow_name(&name)
            || sensitive_field_key.is_some_and(|alias| {
                self.resolve(alias)
                    .map_or(true, |alias| name.trim().eq_ignore_ascii_case(alias.trim()))
            })
    }

    pub fn resolve(&self, input: &str) -> AppResult<String> {
        let mut output = String::with_capacity(input.len());
        let mut rest = input;
        while let Some(start) = rest.find("{{") {
            output.push_str(&rest[..start]);
            let after_start = &rest[start + 2..];
            let Some(end) = after_start.find("}}") else {
                output.push_str(&rest[start..]);
                rest = "";
                break;
            };
            let key = after_start[..end].trim();
            if key.is_empty() {
                output.push_str("{{}}");
            } else if let Some(Binding {
                value: BindingValue::Text(value),
                ..
            }) = self.values.get(key)
            {
                output.push_str(value);
            } else {
                return Err(AppError::Validation(format!("unresolved variable: {key}")));
            }
            rest = &after_start[end + 2..];
        }
        output.push_str(rest);
        Ok(output)
    }

    pub fn secret_values(&self) -> &[String] {
        self.secrets.get_or_init(|| {
            self.values
                .iter()
                .filter_map(|(key, binding)| {
                    let BindingValue::Text(value) = &binding.value else {
                        return None;
                    };
                    (!value.is_empty()
                        && is_sensitive_workspace_variable(key, value, binding.is_secret))
                    .then(|| value.clone())
                })
                .collect()
        })
    }

    pub fn resolve_json(&self, input: &str) -> AppResult<String> {
        fn resolve(
            value: &mut serde_json::Value,
            resolver: &WorkspaceVariableResolver,
        ) -> AppResult<()> {
            match value {
                serde_json::Value::String(text) => *text = resolver.resolve(text)?,
                serde_json::Value::Object(fields) => {
                    for child in fields.values_mut() {
                        resolve(child, resolver)?;
                    }
                }
                serde_json::Value::Array(items) => {
                    for child in items {
                        resolve(child, resolver)?;
                    }
                }
                _ => {}
            }
            Ok(())
        }
        let mut json = serde_json::from_str(input)?;
        resolve(&mut json, self)?;
        Ok(serde_json::to_string(&json)?)
    }
}
