import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { listSavedApiRequests, type ApiSavedRequest } from "@unfour/command-client";
import { LOCAL_DATA_LIST_STALE_TIME_MS } from "@unfour/command-client/local-data-policy";

// The tree and the editor share a cache. Apply the same scope before a
// background refresh can replace an open draft or its saved selection.
export function useSavedApiRequests(workspaceId: string) {
  return useQuery({
    networkMode: "always",
    enabled: Boolean(workspaceId),
    queryKey: ["api-saved", workspaceId],
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["api-requests"] },
    staleTime: LOCAL_DATA_LIST_STALE_TIME_MS,
    queryFn: () => listSavedApiRequests(workspaceId),
    select: useCallback((requests: ApiSavedRequest[]) =>
      requests.filter((request) => request.workspaceId === workspaceId && !request.deletedAt), [workspaceId]),
  });
}
