import { createContext } from "react";
import type { WorkspaceVariablePreview, WorkspaceVariablePreviewInput } from "@unfour/command-client";

export type PreviewField = Omit<WorkspaceVariablePreviewInput, "workspaceId" | "temporaryVariables">;

export const VariablePreviewContext = createContext<{
  workspaceId: string;
  tabId: string;
  environmentId: string | null;
  read: (field: PreviewField) => Promise<WorkspaceVariablePreview>;
  beforeScript: boolean;
  sensitiveQueryKey?: string;
} | null>(null);
