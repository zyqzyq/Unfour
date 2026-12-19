import { useMemo } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  createWorkspaceEnvironment,
  deleteWorkspaceEnvironment,
  listWorkspaceEnvironments,
  setActiveWorkspaceEnvironment,
  updateWorkspaceEnvironmentVariables,
  type WorkspaceEnvironment,
  type WorkspaceVariableInput,
} from "@unfour/command-client";
import { useFeedbackErrorHandler } from "@unfour/ui";
import { variableWriteKey } from "../environment-utils";

// Activation and deletion return entire lists. If another operation changed
// the cache during IPC, the list may already be stale. Only reread on overlap.
async function writeEnvironmentList(
  client: QueryClient,
  workspaceId: string,
  write: () => Promise<WorkspaceEnvironment[]>,
) {
  const queryKey = ["workspace-environments", workspaceId];
  const before = client.getQueryData(queryKey);
  const saved = await write();
  await client.cancelQueries({ queryKey });
  if (client.getQueryData(queryKey) === before) client.setQueryData(queryKey, saved);
  else await client.invalidateQueries({ queryKey, refetchType: "all" });
  return saved;
}

export function useWorkspaceEnvironmentSelection(workspaceId: string) {
  const queryClient = useQueryClient();
  const handleError = useFeedbackErrorHandler();
  const queryKey = ["workspace-environments", workspaceId] as const;
  const mutationKey = ["workspace-environment-activation", workspaceId];
  const environmentSwitching = useIsMutating({ mutationKey }) > 0;
  const query = useQuery({
    enabled: Boolean(workspaceId),
    queryKey,
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["environments"] },
    queryFn: () => listWorkspaceEnvironments(workspaceId),
    refetchOnWindowFocus: true,
  });
  const activateMut = useMutation({
    mutationKey,
    scope: { id: `workspace-environment-activation:${workspaceId}` },
    mutationFn: (environmentId: string | null) =>
      writeEnvironmentList(queryClient, workspaceId, () => setActiveWorkspaceEnvironment(workspaceId, environmentId)),
    onError: (error) => handleError(error, { key: "feedback.api.environmentActivateFailed" }),
  });
  const environments = useMemo(() => query.data ?? [], [query.data]);
  return {
    activateMut,
    activeEnvironment: environments.find((environment) => environment.isActive) ?? null,
    environments,
    environmentSwitching,
    isLoading: query.isLoading,
  };
}

export function useWorkspaceEnvironments(workspaceId: string) {
  const selection = useWorkspaceEnvironmentSelection(workspaceId);
  const queryClient = useQueryClient();
  const handleError = useFeedbackErrorHandler();
  const queryKey = ["workspace-environments", workspaceId] as const;
  const mutationKey = variableWriteKey(workspaceId);
  const mergeEnvironment = async (saved: WorkspaceEnvironment) => {
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<WorkspaceEnvironment[]>(queryKey, (current = []) => {
      const index = current.findIndex((environment) => environment.id === saved.id);
      if (index < 0) return [...current, saved];
      return current.map((environment) =>
        environment.id === saved.id && environment.revision <= saved.revision
          ? { ...saved, isActive: environment.isActive } : environment,
      );
    });
  };
  const createMut = useMutation({
    mutationKey,
    mutationFn: (name: string) => createWorkspaceEnvironment(workspaceId, name),
    // Use mutation results only — do not invalidate here. create→update save
    // can race a stale list refetch and wipe variables just written by update.
    onSuccess: mergeEnvironment,
  });
  const updateMut = useMutation({
    mutationKey,
    mutationFn: (input: {
      id: string;
      name: string;
      variables: WorkspaceVariableInput[];
      expected?: WorkspaceEnvironment;
    }) =>
      updateWorkspaceEnvironmentVariables(
        workspaceId,
        input.id,
        input.name,
        input.variables,
        input.expected,
      ),
    onSuccess: mergeEnvironment,
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
  const deleteMut = useMutation({
    mutationKey,
    mutationFn: (environmentId: string) =>
      writeEnvironmentList(queryClient, workspaceId, () => deleteWorkspaceEnvironment(workspaceId, environmentId)),
    onError: (error) =>
      handleError(error, { key: "feedback.api.environmentDeleteFailed" }),
  });
  return { ...selection, createMut, deleteMut, updateMut };
}
