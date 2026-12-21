import { useLayoutEffect } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  listWorkspaceVariables, type ApiRoutes, type SshConnection, type WorkspaceEnvironment, type WorkspaceVariable,
} from "@unfour/command-client";
import { useApiRequestTabStore } from "../model/api-request-tab-state";
import type { ApiRequestTab } from "../model/request-tabs";
import { effectiveApiRoute, routeQueryKey, useApiRouteQuery } from "./useApiRoutes";

function reviewInputs(client: QueryClient, workspaceId: string) {
  const environment = client.getQueryData<WorkspaceEnvironment[]>(["workspace-environments", workspaceId])?.find((e) => e.isActive);
  return {
    environment,
    variables: client.getQueryState(["workspace-variables", workspaceId])?.status === "success"
      ? client.getQueryData<WorkspaceVariable[]>(["workspace-variables", workspaceId]) : undefined,
    routes: client.getQueryData<ApiRoutes>(routeQueryKey(workspaceId, null, environment?.id)),
    hosts: client.getQueryData<SshConnection[]>(["ssh-connections", workspaceId]),
  };
}

function target(tab: ApiRequestTab, inputs: ReturnType<typeof reviewInputs>) {
  if (tab.draft.temporaryHandle) return;
  const route = inputs.routes && effectiveApiRoute(inputs.routes, tab.draft.route?.route);
  if (route?.mode !== "ssh") return route?.mode;
  const host = inputs.hosts?.find((item) => item.id === route.sshConnectionId);
  return JSON.stringify([route.sshConnectionId, host?.revision]);
}

function invalidateReviews(workspaceId: string, changed: (tab: ApiRequestTab) => boolean) {
  const store = useApiRequestTabStore.getState();
  for (const tab of store.byWorkspace[workspaceId]?.tabs ?? []) {
    if (tab.source === "history" && tab.draft.historyReviewConfirmed && changed(tab)) {
      store.updateTabDraft(workspaceId, tab.id, { historyReviewConfirmed: false });
    }
  }
}

export function useHistoryReview(workspaceId: string, enabled: boolean, environmentId: string | null, needsBackgroundRoute: boolean) {
  const client = useQueryClient();
  const variables = useQuery({
    enabled,
    // Once all history tabs close, do not keep the shared variable cache alive.
    subscribed: enabled,
    networkMode: "always",
    queryKey: ["workspace-variables", workspaceId],
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["workspace-variables"] },
    queryFn: () => listWorkspaceVariables(workspaceId),
  });
  // A saved tab has a different route query. Keep observing the route shared by
  // unsaved history tabs so a background Save cannot use an obsolete review.
  useApiRouteQuery(workspaceId, null, environmentId, enabled && needsBackgroundRoute);

  useLayoutEffect(() => {
    if (!enabled) return;
    invalidateReviews(workspaceId, () => true);
    let previous = reviewInputs(client, workspaceId);
    // Subscribe synchronously. A shortcut or an awaited folder creation can
    // resume after a cache write but before the next React render.
    return client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" && event.type !== "removed") return;
      const [family, workspace] = event.query.queryKey;
      if (workspace !== workspaceId || !["workspace-environments", "workspace-variables", "api-routes", "ssh-connections"].includes(String(family))) return;
      const next = reviewInputs(client, workspaceId);
      // Structural sharing preserves these references across unchanged reads.
      invalidateReviews(workspaceId, (tab) => previous.environment !== next.environment ||
        previous.variables !== next.variables || target(tab, previous) !== target(tab, next));
      previous = next;
    });
  }, [client, enabled, workspaceId]);
  return { isSuccess: variables.isSuccess, isError: variables.isError, refetch: variables.refetch };
}

export function historyVariableVersions(client: QueryClient, workspaceId: string) {
  const { variables, environment } = reviewInputs(client, workspaceId);
  if (!variables) return;
  const revisions = (rows: WorkspaceVariable[]) => Object.fromEntries(rows.map(({ id, revision }) => [id, revision]));
  return { workspace: revisions(variables), environment: revisions(environment?.variables ?? []) };
}
