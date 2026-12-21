import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateWorkspaceLayout } from "@unfour/command-client";
import { useFeedbackErrorHandler } from "@unfour/ui";
import { useWorkspaceStore } from "@unfour/workspace-core";

export function useLayoutPersistence(activeWorkspaceId: string | null) {
  const {
    activeTabId,
    bottomPanelHeight,
    layoutWorkspaceId,
    rightInspectorWidth,
    selectedApiRequestId,
    selectedDatabaseConnectionId,
    selectedSshConnectionId,
    sidebarCollapsed,
    sidebarWidths,
    snapshotLayout,
    tabs,
  } = useWorkspaceStore();
  const handleError = useFeedbackErrorHandler();
  const client = useQueryClient();

  const layoutMutation = useMutation({
    mutationKey: ["workspace-layout", activeWorkspaceId],
    scope: { id: `workspace-layout:${activeWorkspaceId}` },
    mutationFn: (layout: ReturnType<typeof snapshotLayout>) => updateWorkspaceLayout(layout.workspaceId, layout),
    onError: (error) => handleError(error, { key: "feedback.layout.saveFailed" }),
  });

  // React Query's mutate function is stable; the result object is not.
  const persistLayout = layoutMutation.mutate;
  const previous = useRef<{ workspaceId: string; requestId: string | null; sshId: string | null } | null>(null);

  useEffect(() => {
    if (!activeWorkspaceId || layoutWorkspaceId !== activeWorkspaceId) {
      return;
    }

    // Snapshot before queuing a write. Switching workspaces must not drop
    // the last API/SSH choice or replace it with another workspace's layout.
    const save = () => {
      const snapshot = snapshotLayout(activeWorkspaceId);
      const queryKey = ["workspace-layout", activeWorkspaceId];
      // Re-entry must see the newest queued layout, even if the first write
      // is still in flight. Older acknowledgements never update this cache.
      void client.cancelQueries({ queryKey, exact: true });
      client.setQueryData(queryKey, snapshot);
      persistLayout(snapshot);
    };
    const selectionChanged = previous.current?.workspaceId === activeWorkspaceId
      && (previous.current.requestId !== selectedApiRequestId || previous.current.sshId !== selectedSshConnectionId);
    previous.current = { workspaceId: activeWorkspaceId, requestId: selectedApiRequestId, sshId: selectedSshConnectionId };
    if (selectionChanged) {
      save();
      return;
    }
    const timeout = window.setTimeout(save, 350);

    return () => window.clearTimeout(timeout);
  }, [
    activeTabId,
    client,
    activeWorkspaceId,
    layoutWorkspaceId,
    persistLayout,
    snapshotLayout,
    selectedApiRequestId,
    selectedDatabaseConnectionId,
    selectedSshConnectionId,
    sidebarCollapsed,
    sidebarWidths,
    bottomPanelHeight,
    rightInspectorWidth,
    tabs,
  ]);

  return { layoutMutation, snapshotLayout };
}
