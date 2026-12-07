import type { WorkspaceEnvironment, WorkspaceVariableInput } from "../../types";
import type { WorkspaceVariablePreviewWireInput, WorkspaceVariablePreviewWireResult } from "../workspace";
import { mockStore } from "./state";
import { urlContainsCredentials } from "../../sensitive-url";
import { createMockVariable, replaceMockVariables, updateMockVariable } from "./workspace-variable-records";

export function listMockWorkspaceVariables(args?: Record<string, unknown>) {
  const workspaceId = String(args?.workspaceId ?? "");
  return mockStore.workspaceVariables
    .filter((variable) => variable.workspaceId === workspaceId && !variable.deletedAt)
    .sort((left, right) => left.sortOrder - right.sortOrder);
}

export function replaceMockWorkspaceVariables(args?: Record<string, unknown>) {
  const workspaceId = String(args?.workspaceId ?? "");
  if (args?.expected != null && JSON.stringify(listMockWorkspaceVariables(args)) !== JSON.stringify(args.expected)) {
    throw { code: "ROW_CONFLICT", message: "workspace variables changed" };
  }
  const inputs = (args?.variables ?? []) as WorkspaceVariableInput[];
  const current = mockStore.workspaceVariables.filter(
    (variable) => variable.workspaceId !== workspaceId,
  );
  const now = new Date().toISOString();
  const next = replaceMockVariables(
    inputs,
    mockStore.workspaceVariables.filter((variable) => variable.workspaceId === workspaceId),
    workspaceId,
    now,
  );
  mockStore.workspaceVariables = [...current, ...next];
  return next;
}

export function createMockWorkspaceVariable(args?: Record<string, unknown>) {
  const workspaceId = String(args?.workspaceId ?? "");
  const input = args?.input as WorkspaceVariableInput;
  const now = new Date().toISOString();
  const variable = createMockVariable(input, workspaceId, now);
  mockStore.workspaceVariables.push(variable);
  return variable;
}

export function updateMockWorkspaceVariable(args?: Record<string, unknown>) {
  const workspaceId = String(args?.workspaceId ?? "");
  const variableId = String(args?.variableId ?? "");
  const input = args?.input as WorkspaceVariableInput;
  const variable = mockStore.workspaceVariables.find(
    (item) => item.id === variableId && item.workspaceId === workspaceId,
  );
  if (!variable) throw new Error("workspace variable not found");
  updateMockVariable(variable, input, variableId);
  return variable;
}

export function deleteMockWorkspaceVariable(args?: Record<string, unknown>) {
  const workspaceId = String(args?.workspaceId ?? "");
  const variableId = String(args?.variableId ?? "");
  mockStore.workspaceVariables = mockStore.workspaceVariables.filter(
    (item) => item.workspaceId !== workspaceId || item.id !== variableId,
  );
  return mockStore.workspaceVariables.filter(
    (item) => item.workspaceId === workspaceId,
  );
}

export function resolveMockWorkspaceVariables(args?: Record<string, unknown>) {
  const workspaceId = String(args?.workspaceId ?? "");
  const environmentId =
    args?.activeEnvironmentId == null ? null : String(args.activeEnvironmentId);
  const environment = environmentId
    ? mockStore.workspaceEnvironments.find(
        (item) => item.id === environmentId && item.workspaceId === workspaceId,
      )
    : null;
  if (environmentId && !environment) throw new Error("workspace environment not found");
  const values = mockBindings(workspaceId, environment);
  return resolveTemplate(String(args?.input ?? ""), values);
}

type Binding = { isSecret: boolean; overriddenScopes?: ("workspace" | "environment")[] } & (
  | { value: string; source: "environment" | "workspace"; local?: never }
  | { value?: never; source: "temporary"; local: WorkspaceVariablePreviewWireInput["temporaryVariables"][number] & { index: number } }
);

function mockBindings(workspaceId: string, environment?: WorkspaceEnvironment | null, temporary: WorkspaceVariablePreviewWireInput["temporaryVariables"] = []) {
  const values = new Map<string, Binding>();
  function bind(key: string, binding: Binding) {
    const previous = values.get(key);
    if (previous) {
      binding.overriddenScopes = previous.source !== "temporary" && previous.source !== binding.source
        ? [...previous.overriddenScopes ?? [], previous.source] : previous.overriddenScopes;
    }
    values.set(key, binding);
  }
  for (const variable of listMockWorkspaceVariables({ workspaceId })) {
    if (variable.isEnabled) bind(variable.key, { ...variable, source: "workspace" });
  }
  for (const variable of environment?.variables ?? []) {
    if (variable.isEnabled && !variable.deletedAt) bind(variable.key, { ...variable, source: "environment" });
  }
  for (const [index, variable] of temporary.entries()) {
    if (!variable.enabled) continue;
    const isSecret = values.get(variable.key)?.isSecret ?? false;
    bind(variable.key, { local: { ...variable, index }, isSecret, source: "temporary" });
  }
  return values;
}

function resolveTemplate(input: string, values: Map<string, Binding>) {
  return input.replace(/\{\{([\s\S]*?)\}\}/g, (_token, rawKey: string) => {
    const key = rawKey.trim();
    if (!key) return "{{}}";
    const binding = values.get(key);
    if (binding?.value === undefined) throw new Error(`unresolved variable: ${key}`);
    return binding.value;
  });
}

// Mirrors unfour_core::redaction::is_sensitive_flow_name.
function sensitiveName(key: string) {
  return /authorization|cookie|password|passwd|secret|token|apikey|privatekey|passphrase|credential|licensekey/
    .test(key.toLowerCase().replace(/[_ -]/g, ""));
}

function sensitiveFieldName(fieldKey: string, alias: string | undefined, values: Map<string, Binding>) {
  try {
    const field = resolveTemplate(fieldKey, values);
    return sensitiveName(field) || (alias !== undefined
      && field.trim().toLowerCase() === resolveTemplate(alias, values).trim().toLowerCase());
  } catch {
    return true;
  }
}

export function previewMockWorkspaceVariable(args?: Record<string, unknown>): WorkspaceVariablePreviewWireResult {
  const input = args?.input as WorkspaceVariablePreviewWireInput;
  const env = mockStore.workspaceEnvironments.find((env) =>
    env.workspaceId === input.workspaceId && env.isActive && !env.deletedAt);
  const values = mockBindings(input.workspaceId, env, input.temporaryVariables);
  const variable = values.get(input.key);
  if (!variable) return { state: "undefined" };
  return projectBinding(input, variable, values, env?.name);
}

function projectBinding(input: WorkspaceVariablePreviewWireInput, variable: Binding, values: Map<string, Binding>, environmentName?: string): WorkspaceVariablePreviewWireResult {
  const origin = { source: variable.source, ...(variable.source === "environment" && { environmentName }),
    ...(variable.overriddenScopes && { overriddenScopes: variable.overriddenScopes }) };
  const sensitiveValue = variable.local ? variable.local.containsSecretReference
    : variable.value.includes("@unfour-secret:") || urlContainsCredentials(variable.value);
  const empty = variable.local ? variable.local.empty : variable.value === "";
  const masked = input.sensitiveField || variable.isSecret || sensitiveName(input.key) || sensitiveValue
    || (input.fieldKey !== undefined && sensitiveFieldName(input.fieldKey, input.sensitiveFieldKey, values));
  if (masked) return { ...origin, state: empty ? "maskedEmpty" : "maskedSet" };
  if (empty) return { ...origin, state: "empty" };
  if (variable.local) return { ...origin, source: "temporary", state: "temporaryValue", index: variable.local.index };
  return { ...origin, state: "value", value: variable.value };
}
