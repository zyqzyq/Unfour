import { useEffect } from "react";
import type { ApiSavedRequest } from "@unfour/command-client";
import { useApiRequestTabStore } from "../model/api-request-tab-state";

export function useApiRequestSelection({
  active, loadedSavedRequests, onActiveSavedRequestChange, restoreSavedRequestId, workspaceId,
}: {
  active: boolean;
  loadedSavedRequests: ApiSavedRequest[] | undefined;
  onActiveSavedRequestChange?: (requestId: string | null) => void;
  // Undefined until the shell has hydrated this workspace's layout.
  restoreSavedRequestId?: string | null;
  workspaceId: string;
}) {
  const initialized = useApiRequestTabStore((store) => Boolean(store.byWorkspace[workspaceId]));
  const selectedId = useApiRequestTabStore((store) => store.byWorkspace[workspaceId]?.lastSavedRequestId);

  useEffect(() => {
    if (restoreSavedRequestId === undefined) return;

    const candidate = selectedId === undefined ? restoreSavedRequestId : selectedId;
    const saved = loadedSavedRequests?.find((request) => request.id === candidate);
    // A request list error is not evidence of deletion. A late layout read
    // must never replace a tab the user has already started editing.
    const nextId = loadedSavedRequests ? saved?.id ?? null : candidate;
    if (nextId !== restoreSavedRequestId) onActiveSavedRequestChange?.(nextId);
    if (initialized || !active || !loadedSavedRequests) return;
    // Initialization checks the live store too, in case an explicit open just ran.
    useApiRequestTabStore.getState().initializeWorkspace(workspaceId, saved);
  }, [active, initialized, loadedSavedRequests, onActiveSavedRequestChange, restoreSavedRequestId, selectedId, workspaceId]);
}
