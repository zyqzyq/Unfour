import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getSystemHealth,
  getWorkspaceLayout,
  getWorkspaceState,
  listDatabaseConnections,
} from "@unfour/command-client";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { useWorkspaceEnvironmentSelection } from "@unfour/workspace-environments/selection";
import { useLayoutPersistence } from "./useLayoutPersistence";
import { useWorkspaceInit } from "./useWorkspaceInit";

/** Shell workspace queries, layout restoration and environment selection. */
export function useDesktopWorkspace() {
  const queryClient = useQueryClient();
  const { activeWorkspaceId } = useWorkspaceStore();
  const healthQuery = useQuery({ queryKey: ["system-health"], queryFn: getSystemHealth });
  const workspaceQuery = useQuery({ queryKey: ["workspaces"], meta: { cloudSyncWorkspaceId: null, localDataDomains: ["workspaces"] }, queryFn: getWorkspaceState });
  const activeWorkspace =
    workspaceQuery.data?.workspaces.find(
      (w) => w.id === (activeWorkspaceId || workspaceQuery.data.activeWorkspaceId),
    ) ?? workspaceQuery.data?.workspaces[0];
  const workspaceId = activeWorkspace?.id;
  const workspaceLayoutQuery = useQuery({
    enabled: Boolean(activeWorkspace?.id),
    queryKey: ["workspace-layout", activeWorkspace?.id],
    staleTime: Infinity,
    queryFn: () => getWorkspaceLayout(activeWorkspace?.id ?? ""),
  });
  const { activateMut, activeEnvironment, environments: workspaceEnvironments, environmentSwitching } =
    useWorkspaceEnvironmentSelection(workspaceId ?? "");
  const sidebarDatabaseConnectionsQuery = useQuery({
    enabled: Boolean(activeWorkspace?.id),
    queryKey: ["database-connections", activeWorkspace?.id],
    meta: { cloudSyncWorkspaceId: activeWorkspace?.id, localDataDomains: ["database-connections"] },
    queryFn: () => listDatabaseConnections(activeWorkspace?.id ?? ""),
  });
  useWorkspaceInit(workspaceQuery.data?.activeWorkspaceId, workspaceLayoutQuery.data, sidebarDatabaseConnectionsQuery.data);
  useLayoutPersistence(activeWorkspace?.id ?? null);
  // The store can already be back in A while the mutation observer still
  // targets B. Accept only the menu bound to the current observer options.
  const { mutate: activate } = activateMut;
  const currentMenu = useRef<typeof activate | null>(null);
  const selectEnvironment = useCallback(function select(environmentId: string | null) {
    if (currentMenu.current === select && workspaceId && useWorkspaceStore.getState().activeWorkspaceId === workspaceId) {
      activate(environmentId);
    }
  }, [activate, workspaceId]);
  useEffect(() => {
    currentMenu.current = selectEnvironment;
    return () => { currentMenu.current = null; };
  }, [selectEnvironment]);
  const refreshWorkspaceEnvironments = useCallback(() => {
    if (!activeWorkspace?.id) return;
    void queryClient.refetchQueries({ queryKey: ["workspace-environments", activeWorkspace.id] });
  }, [activeWorkspace, queryClient]);
  const refreshWorkspaces = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["workspaces"] });
  }, [queryClient]);
  return {
    activeEnvironment, activeWorkspace, healthQuery, workspaceEnvironments, workspaceQuery, environmentSwitching,
    refreshWorkspaceEnvironments, refreshWorkspaces, selectEnvironment,
  };
}

export type DesktopWorkspaceController = ReturnType<typeof useDesktopWorkspace>;
