export { useWorkspaceStore } from "./workspace-store";
export { resolveWorkspaceMcpPolicy } from "./workspace-mcp-policy";
export {
  DEFAULT_SIDEBAR_WIDTHS,
  MODULE_SIDEBAR_CONFIG,
  normalizeModuleSidebarWidth,
  normalizeSidebarWidths,
} from "./sidebar-layout";
export type {
  ModuleSidebarConfig,
  ModuleSidebarKind,
} from "./sidebar-layout";
export { resolveWorkspaceVariables } from "@unfour/command-client";

// A failed or cancelled deletion must leave open documents intact. Let each
// mounted feature release its own state only after a committed deletion.
const deletionListeners = new Set<(workspaceId: string) => void>();

export function onWorkspaceDeleted(listener: (workspaceId: string) => void) {
  deletionListeners.add(listener);
  return () => { deletionListeners.delete(listener); };
}

export function notifyWorkspaceDeleted(workspaceId: string) {
  for (const listener of deletionListeners) listener(workspaceId);
}

/** Supplied on demand by the owning editor. Never include draft contents or credentials. */
export type WorkspaceLeaveItem = {
  workspaceId: string;
  /** Opaque editor identity, separate from a mutable or non-unique display label. */
  id?: string;
  label: string;
  review?: () => void;
  /** An open editor dialog must be resolved before navigating to other items. */
  exclusive?: boolean;
  busy?: boolean;
  running?: boolean;
};

export type RegisterLeaveGuard = (
  guard: (reason: "workspace" | "delete" | "window") => WorkspaceLeaveItem[],
) => () => void;

export type {
  ApiEnvironment,
  Workspace,
  WorkspaceEnvironment,
  WorkspaceEnvironmentVariable,
  WorkspaceLayout,
  WorkspaceLayoutCompat,
  WorkspaceSidebarWidths,
  WorkspaceState,
  WorkspaceTab,
  WorkspaceVariable,
  WorkspaceVariableInput,
} from "@unfour/command-client";
