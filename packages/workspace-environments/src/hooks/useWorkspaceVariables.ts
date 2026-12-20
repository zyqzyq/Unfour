import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listWorkspaceVariables,
  replaceWorkspaceVariables,
  type WorkspaceVariable,
  type WorkspaceVariableInput,
} from "@unfour/command-client";
import { variableWriteKey } from "../environment-utils";
import { replaceUnchangedList, writeVariableList } from "./writeVariableList";

export function useWorkspaceVariables(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = ["workspace-variables", workspaceId] as const;
  const query = useQuery({
    enabled: Boolean(workspaceId),
    queryKey,
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["workspace-variables"] },
    queryFn: () => listWorkspaceVariables(workspaceId),
  });
  const replaceMut = useMutation({
    mutationKey: variableWriteKey(workspaceId),
    mutationFn: ({ variables, expected }: { variables: WorkspaceVariableInput[]; expected: WorkspaceVariable[] }) =>
      writeVariableList(queryClient, queryKey, () => replaceWorkspaceVariables(workspaceId, variables, expected), replaceUnchangedList),
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });

  return {
    isLoading: query.isLoading,
    replaceMut,
    variables: query.data ?? [],
  };
}
