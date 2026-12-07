import { useMemo, type ReactNode } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { previewWorkspaceVariable } from "@unfour/command-client";
import type { ApiRequestTab } from "../model/request-tabs";
import { VariablePreviewContext } from "./variable-preview-context";

export function RequestVariablePreview({ active, children, environmentId, tab, workspaceId }: {
  active: boolean;
  children: ReactNode;
  environmentId: string | null | undefined;
  tab: ApiRequestTab;
  workspaceId: string;
}) {
  const { id: tabId, draft: { envVariables: temporaryVariables, preRequestScript } } = tab;
  const beforeScript = Boolean(preRequestScript.trim());
  const switching = useIsMutating({ mutationKey: ["workspace-environment-activation", workspaceId] }) > 0;
  const context = useMemo(() => active && !switching && environmentId !== undefined
    ? { workspaceId, tabId, environmentId, beforeScript,
      read: (key: string) => previewWorkspaceVariable({ key, workspaceId, temporaryVariables }),
    } : null,
  [active, switching, workspaceId, tabId, environmentId, temporaryVariables, beforeScript]);
  return <VariablePreviewContext.Provider value={context}>{children}</VariablePreviewContext.Provider>;
}
