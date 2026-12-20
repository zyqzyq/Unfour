import { useMemo } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { replaceUnchangedList, writeVariableList } from "./writeVariableList";

// A variable-only edit does not bump its parent environment revision.
// Structural sharing keeps unchanged rows stable across cache updates.
function mergeEnvironmentResult(
  before: WorkspaceEnvironment[] | undefined,
  rows: WorkspaceEnvironment[],
  saved: WorkspaceEnvironment,
) {
  const existing = rows.find((row) => row.id === saved.id);
  if (existing !== before?.find((row) => row.id === saved.id)) return undefined;
  if (!existing) return [...rows, saved];
  if (existing.revision > saved.revision) return undefined;
  return rows.map((row) => row === existing ? { ...saved, isActive: row.isActive } : row);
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
      writeVariableList(queryClient, queryKey, () => setActiveWorkspaceEnvironment(workspaceId, environmentId), replaceUnchangedList),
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
  const createMut = useMutation({
    mutationKey,
    mutationFn: (name: string) =>
      writeVariableList(queryClient, queryKey, () => createWorkspaceEnvironment(workspaceId, name), mergeEnvironmentResult),
  });
  const updateMut = useMutation({
    mutationKey,
    mutationFn: (input: {
      id: string;
      name: string;
      variables: WorkspaceVariableInput[];
      expected?: WorkspaceEnvironment;
    }) => writeVariableList(queryClient, queryKey, () =>
      updateWorkspaceEnvironmentVariables(
        workspaceId,
        input.id,
        input.name,
        input.variables,
        input.expected,
      ), mergeEnvironmentResult),
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });
  const deleteMut = useMutation({
    mutationKey,
    mutationFn: (environmentId: string) =>
      writeVariableList(queryClient, queryKey, () => deleteWorkspaceEnvironment(workspaceId, environmentId), replaceUnchangedList),
    onError: (error) =>
      handleError(error, { key: "feedback.api.environmentDeleteFailed" }),
  });
  return { ...selection, createMut, deleteMut, updateMut };
}
