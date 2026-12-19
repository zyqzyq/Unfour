import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { sshConnectionsQueryOptions } from "./sshWorkspaceQueries";

// Undefined means that the current layout cannot yet be used by this workspace.
function selection(workspaceId: string, { activeWorkspaceId, layoutWorkspaceId, selectedSshConnectionId }: ReturnType<typeof useWorkspaceStore.getState>) {
  if (activeWorkspaceId && activeWorkspaceId !== workspaceId) return undefined;
  if ((activeWorkspaceId || layoutWorkspaceId) && layoutWorkspaceId !== workspaceId) return undefined;
  return selectedSshConnectionId;
}

export function useSshConnectionSelection(workspaceId: string) {
  const selectedSshConnectionId = useWorkspaceStore((state) => selection(workspaceId, state));
  const setSelectedSshConnection = useCallback((id: string | null) => {
    // A save, duplicate or delete can finish between layout hydration and unmount.
    const state = useWorkspaceStore.getState();
    if (selection(workspaceId, state) !== undefined) state.setSelectedSshConnection(id);
  }, [workspaceId]);
  return { selectedSshConnectionId, setSelectedSshConnection };
}

export function useSshConnections(
  workspaceId: string,
  options?: { active?: boolean },
) {
  const active = options?.active ?? true;
  return useQuery({
    ...sshConnectionsQueryOptions(workspaceId),
    enabled: Boolean(active && workspaceId),
  });
}
