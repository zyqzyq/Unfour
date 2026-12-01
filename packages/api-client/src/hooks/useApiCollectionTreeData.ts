import { useQuery } from "@tanstack/react-query";
import { LOCAL_DATA_LIST_STALE_TIME_MS } from "@unfour/command-client/local-data-policy";
import {
  listApiHistory,
  listSavedApiRequests,
  type ApiCollectionFolder,
} from "@unfour/command-client";

export function useApiCollectionTreeData(
  workspaceId: string,
  search: string,
  folders: ApiCollectionFolder[],
) {
  const searchText = search.trim().toLowerCase();
  const savedQuery = useQuery({
    enabled: Boolean(workspaceId),
    queryKey: ["api-saved", workspaceId],
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["api-requests"] },
    staleTime: LOCAL_DATA_LIST_STALE_TIME_MS,
    queryFn: () => listSavedApiRequests(workspaceId),
  });
  const historyQuery = useQuery({
    enabled: Boolean(workspaceId),
    queryKey: ["api-history", workspaceId],
    queryFn: () => listApiHistory(workspaceId),
    select: (items) => {
      if (!searchText) return items;
      return items.filter((item) =>
        [item.name ?? "", item.url, item.method, String(item.status ?? "")]
          .some((value) => value.toLowerCase().includes(searchText)),
      );
    },
  });
  const requests = savedQuery.data ?? [];
  const folderNameById = new Map(folders.map((folder) => [folder.id, folder.name]));
  const visibleRequests = requests.filter((request) =>
    searchText
      ? [
          request.name,
          request.url,
          request.method,
          request.parentFolderId
            ? (folderNameById.get(request.parentFolderId) ?? "")
            : "",
        ].some((value) => value.toLowerCase().includes(searchText))
      : true,
  );
  // Keep the full list for name validation even when search hides a conflict.
  return { requests, visibleRequests, historyQuery };
}
