import { call } from "./invoke";

export type McpBuildKind = "dev" | "release";

export interface McpBinaryPathResult {
  /** Command or absolute path the external MCP client should invoke. */
  path: string;
  /** Whether the command is available for the current build. */
  found: boolean;
  /** Build kind, so the UI can tailor its guidance. */
  buildKind: McpBuildKind;
}

export type McpClient = "codex" | "cursor";
export type McpClientStatus = "notConfigured" | "configured" | "outdated" | "error";

export interface McpClientStatusResult {
  client: McpClient;
  status: McpClientStatus;
  configPath: string;
}

export function getMcpBinaryPath() {
  return call<McpBinaryPathResult>("mcp_binary_path");
}

export function getMcpClientStatus(client: McpClient) {
  return call<McpClientStatusResult>("mcp_client_status", { client });
}

export function configureMcpClient(client: McpClient) {
  return call<McpClientStatusResult>("mcp_client_configure", { client });
}

export interface DshMcpProfile {
  name: string;
  status: McpClientStatus;
  configPath: string;
  detail?: string | null;
  source?: {
    layer: "profile" | "global";
    kind: "manager" | "client";
    path: string;
    issue?: "conflict" | "disabled" | null;
  } | null;
}

export interface DshMcpProfiles {
  profiles: DshMcpProfile[];
  configSnippet: string;
}

export function getDshMcpProfiles() {
  return call<DshMcpProfiles>("get_dsh_mcp_profiles");
}

export function configureDshMcpProfile(profile: string) {
  return call<DshMcpProfile>("configure_dsh_mcp_profile", { profile });
}
