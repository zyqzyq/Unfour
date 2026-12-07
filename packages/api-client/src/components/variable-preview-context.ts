import { createContext } from "react";
import type { WorkspaceVariablePreview } from "@unfour/command-client";

export const VariablePreviewContext = createContext<{
  workspaceId: string;
  tabId: string;
  environmentId: string | null;
  read: (key: string) => Promise<WorkspaceVariablePreview>;
  beforeScript: boolean;
} | null>(null);
