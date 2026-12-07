import { useMemo, type ReactNode } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { previewWorkspaceVariable } from "@unfour/command-client";
import type { ApiRequestTab } from "../model/request-tabs";
import { VariablePreviewContext, type PreviewField } from "./variable-preview-context";

export function RequestVariablePreview({ active, children, environmentId, tab, workspaceId }: {
  active: boolean;
  children: ReactNode;
  environmentId: string | null | undefined;
  tab: ApiRequestTab;
  workspaceId: string;
}) {
  const { id: tabId, draft: { auth, envVariables: temporaryVariables, preRequestScript } } = tab;
  const beforeScript = Boolean(preRequestScript.trim());
  const sensitiveQueryKey = auth.type === "api-key" && auth.addTo === "query" ? auth.key : undefined;
  const switching = useIsMutating({ mutationKey: ["workspace-environment-activation", workspaceId] }) > 0;
  const context = useMemo(() => active && !switching && environmentId !== undefined
    ? { workspaceId, tabId, environmentId, beforeScript, sensitiveQueryKey,
      read: (field: PreviewField) => previewWorkspaceVariable({ ...field, workspaceId, temporaryVariables }),
    } : null,
  [active, switching, workspaceId, tabId, environmentId, temporaryVariables, beforeScript, sensitiveQueryKey]);
  return <VariablePreviewContext.Provider value={context}>{children}</VariablePreviewContext.Provider>;
}
