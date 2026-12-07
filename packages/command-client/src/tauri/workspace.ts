import { call } from "./invoke";
import { urlContainsCredentials } from "../sensitive-url";

export type EnvironmentImportPreview = {
  format: "unfour" | "postman";
  name: string;
  variables: { key: string; isSecret: boolean; isEnabled: boolean }[];
  conflict: boolean;
  warnings: string[];
};

export function previewEnvironmentImport(workspaceId: string) {
  return call<{content: string; preview: EnvironmentImportPreview} | null>("workspace_environment_import_preview", {workspaceId});
}

export function importEnvironment(workspaceId: string, content: string) {
  return call<WorkspaceEnvironment>("workspace_environment_import", {workspaceId, content});
}

export function exportEnvironment(workspaceId: string, environmentId: string, format: "unfour" | "postman") {
  return call<{saved: boolean}>("workspace_environment_export", {workspaceId, environmentId, format});
}
import type {
  KeyValue,
  Workspace,
  WorkspaceEnvironment,
  WorkspaceEnvironmentVariable,
  WorkspaceEnvironmentType,
  WorkspaceLayout,
  WorkspaceMcpPolicy,
  WorkspaceState,
  WorkspaceVariable,
  WorkspaceVariableInput,
} from "../types";

export function getWorkspaceState() {
  return call<WorkspaceState>("workspace_list");
}

export function createWorkspace(
  name: string,
  environmentType?: WorkspaceEnvironmentType,
  mcpPolicy?: WorkspaceMcpPolicy,
) {
  return call<Workspace>("workspace_create", { name, environmentType, mcpPolicy });
}

export function renameWorkspace(workspaceId: string, name: string, expectedName?: string) {
  return call<Workspace>("workspace_rename", { workspaceId, name, expectedName });
}

export function deleteWorkspace(workspaceId: string) {
  return call<WorkspaceState>("workspace_delete", { workspaceId });
}

export function setActiveWorkspace(workspaceId: string) {
  return call<WorkspaceState>("workspace_set_active", { workspaceId });
}

export function updateWorkspaceEnvironment(
  workspaceId: string,
  environmentType: WorkspaceEnvironmentType,
  expected?: Workspace,
) {
  return call<Workspace>("workspace_update_environment", {
    workspaceId,
    environmentType,
    expected,
  });
}

export function updateWorkspaceMcpPolicy(
  workspaceId: string,
  mcpPolicy: WorkspaceMcpPolicy,
  expected?: Workspace,
) {
  return call<Workspace>("workspace_update_mcp_policy", { workspaceId, mcpPolicy, expected });
}

export function setDefaultWorkspace(workspaceId: string) {
  return call<WorkspaceState>("workspace_set_default", { workspaceId });
}

export function getWorkspaceLayout(workspaceId: string) {
  return call<WorkspaceLayout>("workspace_layout_get", { workspaceId });
}

export function updateWorkspaceLayout(workspaceId: string, layout: WorkspaceLayout) {
  return call<WorkspaceLayout>("workspace_layout_update", {
    workspaceId,
    layout,
  });
}

export function listWorkspaceVariables(workspaceId: string) {
  return call<WorkspaceVariable[]>("workspace_variables_list", { workspaceId });
}

export function replaceWorkspaceVariables(
  workspaceId: string,
  variables: WorkspaceVariableInput[],
  expected?: WorkspaceVariable[],
) {
  return call<WorkspaceVariable[]>("workspace_variables_replace", {
    workspaceId,
    variables,
    expected,
  });
}

export function createWorkspaceVariable(
  workspaceId: string,
  input: WorkspaceVariableInput,
) {
  return call<WorkspaceVariable>("workspace_variable_create", { workspaceId, input });
}

export function updateWorkspaceVariable(
  workspaceId: string,
  variableId: string,
  input: WorkspaceVariableInput,
) {
  return call<WorkspaceVariable>("workspace_variable_update", {
    workspaceId,
    variableId,
    input,
  });
}

export function deleteWorkspaceVariable(workspaceId: string, variableId: string) {
  return call<WorkspaceVariable[]>("workspace_variable_delete", {
    workspaceId,
    variableId,
  });
}

export function listWorkspaceEnvironments(workspaceId: string) {
  return call<WorkspaceEnvironment[]>("workspace_environments_list", { workspaceId });
}

export function createWorkspaceEnvironment(workspaceId: string, name: string) {
  return call<WorkspaceEnvironment>("workspace_environment_create", {
    workspaceId,
    name,
  });
}

export function updateWorkspaceEnvironmentVariables(
  workspaceId: string,
  environmentId: string,
  name: string,
  variables: WorkspaceVariableInput[],
  expected?: WorkspaceEnvironment,
) {
  return call<WorkspaceEnvironment>("workspace_environment_update", {
    workspaceId,
    environmentId,
    name,
    variables,
    expected,
  });
}

export function updateWorkspaceEnvironmentMetadata(
  workspaceId: string,
  environmentId: string,
  name: string,
  sortOrder: number,
) {
  return call<WorkspaceEnvironment>("workspace_environment_update_metadata", {
    workspaceId,
    environmentId,
    name,
    sortOrder,
  });
}

export function reorderWorkspaceEnvironments(
  workspaceId: string,
  environmentIds: string[],
) {
  return call<WorkspaceEnvironment[]>("workspace_environments_reorder", {
    workspaceId,
    environmentIds,
  });
}

export function deleteWorkspaceEnvironment(
  workspaceId: string,
  environmentId: string,
) {
  return call<WorkspaceEnvironment[]>("workspace_environment_delete", {
    workspaceId,
    environmentId,
  });
}

export function setActiveWorkspaceEnvironment(
  workspaceId: string,
  environmentId: string | null,
) {
  return call<WorkspaceEnvironment[]>("workspace_environment_set_active", {
    workspaceId,
    environmentId,
  });
}

export function createWorkspaceEnvironmentVariable(
  workspaceId: string,
  environmentId: string,
  input: WorkspaceVariableInput,
) {
  return call<WorkspaceEnvironmentVariable>("workspace_environment_variable_create", {
    workspaceId,
    environmentId,
    input,
  });
}

export function updateWorkspaceEnvironmentVariable(
  workspaceId: string,
  environmentId: string,
  variableId: string,
  input: WorkspaceVariableInput,
) {
  return call<WorkspaceEnvironmentVariable>("workspace_environment_variable_update", {
    workspaceId,
    environmentId,
    variableId,
    input,
  });
}

export function replaceWorkspaceEnvironmentVariables(
  workspaceId: string,
  environmentId: string,
  variables: WorkspaceVariableInput[],
) {
  return call<WorkspaceEnvironmentVariable[]>("workspace_environment_variables_replace", {
    workspaceId,
    environmentId,
    variables,
  });
}

export function deleteWorkspaceEnvironmentVariable(
  workspaceId: string,
  environmentId: string,
  variableId: string,
) {
  return call<WorkspaceEnvironmentVariable[]>("workspace_environment_variable_delete", {
    workspaceId,
    environmentId,
    variableId,
  });
}

export function resolveWorkspaceVariables(
  workspaceId: string,
  activeEnvironmentId: string | null,
  input: string,
) {
  return call<string>("workspace_variables_resolve", {
    workspaceId,
    activeEnvironmentId,
    input,
  });
}

export interface WorkspaceVariablePreviewInput {
  workspaceId: string;
  key: string;
  temporaryVariables: KeyValue[];
  fieldKey?: string;
  sensitiveFieldKey?: string;
  sensitiveField?: boolean;
}

interface VariablePreviewSource {
  source: "workspace" | "environment" | "temporary";
  environmentName?: string;
  overriddenScopes?: ("workspace" | "environment")[];
}

export type WorkspaceVariablePreview =
  | { state: "undefined"; source?: never }
  | (VariablePreviewSource & { state: "value"; value: string })
  | (VariablePreviewSource & { state: "empty" | "maskedSet" | "maskedEmpty"; value?: never });

export type WorkspaceVariablePreviewWireInput = Omit<WorkspaceVariablePreviewInput, "temporaryVariables"> & {
  temporaryVariables: { key: string; enabled: boolean; empty: boolean; containsSecretReference: boolean }[];
};

export type WorkspaceVariablePreviewWireResult = WorkspaceVariablePreview | (VariablePreviewSource & {
  state: "temporaryValue"; index: number; source: "temporary";
});

export async function previewWorkspaceVariable(input: WorkspaceVariablePreviewInput): Promise<WorkspaceVariablePreview> {
  const { workspaceId, key, fieldKey, sensitiveField, sensitiveFieldKey, temporaryVariables } = input;
  const metadata = temporaryVariables.map(({ key, enabled, value }) => ({
    key, enabled, empty: value === "", containsSecretReference: value.includes("@unfour-secret:"),
  }));
  const result = await call<WorkspaceVariablePreviewWireResult>("workspace_variable_preview", {
    input: { workspaceId, key, fieldKey, sensitiveField, sensitiveFieldKey, temporaryVariables: metadata } satisfies WorkspaceVariablePreviewWireInput,
  });
  if (result.state !== "temporaryValue") return result;
  // Rust checks the field and binding metadata. The draft alone can inspect the local URL.
  const local = temporaryVariables[result.index];
  if (!local?.enabled || local.key !== key) return { state: "undefined" };
  const origin = { source: "temporary" as const, overriddenScopes: result.overriddenScopes };
  if (local.value.includes("@unfour-secret:") || urlContainsCredentials(local.value)) {
    return { ...origin, state: "maskedSet" };
  }
  return { ...origin, state: "value", value: local.value };
}
export interface WorkspaceBundlePreview {
  name: string;
  environmentType: WorkspaceEnvironmentType;
  counts: Record<string, number>;
  reconfigure: { entityId: string; name: string; code: string; field?: string; status?: "missing" | "unchecked" | "ready" }[];
  paths?: { entityId: string; field: string; path: string }[];
}
export interface WorkspaceBundleFile {
  content: string;
  preview: WorkspaceBundlePreview | null;
  encrypted?: boolean;
}
export interface WorkspaceBundleOptions {
  /** Explicit local import choice. Omitted imports remain disabled. */
  mcpPolicy?: WorkspaceMcpPolicy;
  password?: string;
  includeSecrets?: boolean;
  keepLocalPaths?: boolean;
  pathMappings?: { from: string; to: string }[];
  pathOverrides?: { entityId: string; field: string; path: string }[];
  checkPaths?: boolean;
}
export function pickWorkspaceBundle() {
  return call<WorkspaceBundleFile | null>("workspace_bundle_pick");
}
export function previewWorkspaceBundle(content: string, options: WorkspaceBundleOptions) {
  return call<WorkspaceBundlePreview>("workspace_bundle_preview", { content, options });
}
export function importWorkspaceBundle(content: string, name: string, options: WorkspaceBundleOptions = {}) {
  return call<Workspace>("workspace_bundle_import", { content, name, options });
}
export function exportWorkspaceBundle(workspaceId: string, options: WorkspaceBundleOptions = {}) {
  return call<{saved: boolean}>("workspace_bundle_export", { workspaceId, options });
}
