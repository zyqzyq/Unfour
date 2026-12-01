import { useMemo } from "react";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createApiCollection,
  deleteApiCollection,
  listApiCollections,
  renameApiCollection,
  reorderApiCollections,
  type ApiCollection,
} from "@unfour/command-client";
import { useFeedbackErrorHandler } from "@unfour/ui";
import { LOCAL_DATA_LIST_STALE_TIME_MS } from "@unfour/command-client/local-data-policy";

const collectionReorderKey = ["api-collections-reorder"] as const;

/**
 * Shared CRUD for API collections. All mutations invalidate the
 * `["api-collections", workspaceId]` query; delete also invalidates
 * `["api-saved", workspaceId]` because the backend cascade soft-deletes the
 * collection's saved requests.
 */
export function useApiCollections(workspaceId: string) {
  const queryClient = useQueryClient();
  const handleError = useFeedbackErrorHandler();

  const query = useQuery({
    enabled: Boolean(workspaceId),
    queryKey: ["api-collections", workspaceId],
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["api-collections"] },
    staleTime: LOCAL_DATA_LIST_STALE_TIME_MS,
    queryFn: () => listApiCollections(workspaceId),
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["api-collections", workspaceId] });

  const createMut = useMutation({
    mutationFn: (name: string) => createApiCollection(workspaceId, name),
    onSuccess: invalidate,
    onError: (error) =>
      handleError(error, { key: "feedback.api.collectionCreateFailed" }),
  });
  const renameMut = useMutation({
    mutationFn: (input: { id: string; name: string; expectedUpdatedAt?: string }) =>
      renameApiCollection(workspaceId, input.id, input.name, input.expectedUpdatedAt),
    onSuccess: invalidate,
    onError: (error) =>
      handleError(error, { key: "feedback.api.collectionRenameFailed" }),
  });
  const reorderKey = [...collectionReorderKey, workspaceId];
  const reorderMut = useMutation({
    mutationKey: reorderKey,
    mutationFn: (collectionIds: string[]) => reorderApiCollections(workspaceId, collectionIds),
    onSuccess: (ordered) => queryClient.setQueryData(["api-collections", workspaceId], ordered),
    onError: (error) => handleError(error, { key: "feedback.api.collectionReorderFailed" }),
    onSettled: () => { void invalidate(); },
  });
  const deleteMut = useMutation({
    mutationFn: (collectionId: string) =>
      deleteApiCollection(workspaceId, collectionId),
    onSuccess: () => {
      invalidate();
      queryClient.invalidateQueries({
        queryKey: ["api-collection-folders", workspaceId],
      });
      queryClient.invalidateQueries({ queryKey: ["api-saved", workspaceId] });
    },
    onError: (error) =>
      handleError(error, { key: "feedback.api.collectionDeleteFailed" }),
  });
  // A sidebar remount and the save dialog must see the same pending workspace order.
  const pendingReorders = useMutationState({
    filters: { mutationKey: collectionReorderKey, status: "pending" },
    select: (mutation) => ({
      workspaceId: mutation.options.mutationKey?.[1],
      ids: mutation.state.variables as string[],
    }),
  });
  const pendingOrder = pendingReorders.find((entry) => entry.workspaceId === workspaceId)?.ids;
  const collections = useMemo<ApiCollection[]>(() => {
    const records = query.data ?? [];
    if (!pendingOrder || records.length !== pendingOrder.length) return records;
    const byId = new Map(records.map((record) => [record.id, record]));
    if (pendingOrder.some((id) => !byId.has(id))) return records;
    return pendingOrder.map((id, sortOrder) => ({ ...byId.get(id)!, sortOrder }));
  }, [query.data, pendingOrder]);

  function reorderCollections(ids: string[]) {
    if (!queryClient.isMutating({ mutationKey: reorderKey, exact: true })) {
      reorderMut.mutate(ids);
    }
  }

  return {
    collections,
    createMut,
    deleteMut,
    isLoading: query.isLoading,
    renameMut,
    reorderCollections,
    reorderPending: Boolean(pendingOrder),
  };
}
