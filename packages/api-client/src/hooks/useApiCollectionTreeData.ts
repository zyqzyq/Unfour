import type { ApiCollectionFolder } from "@unfour/command-client";
import { useSavedApiRequests } from "./useSavedApiRequests";

export function useApiCollectionTreeData(
  workspaceId: string,
  search: string,
  folders: ApiCollectionFolder[],
) {
  const searchText = search.trim().toLowerCase();
  const savedQuery = useSavedApiRequests(workspaceId);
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
  return { requests, visibleRequests };
}
