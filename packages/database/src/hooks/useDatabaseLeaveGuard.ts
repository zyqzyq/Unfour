import { useLayoutEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "@unfour/ui";
import type { RegisterLeaveGuard, WorkspaceLeaveItem } from "@unfour/workspace-core";
import { useDatabaseTabStore } from "../model/database-tab-state";
import { queryTabHasUnsavedDraft } from "../model/query-tab-draft";
import { savedSqlQueryKey } from "./useSavedSql";

export function useDatabaseLeaveGuard(
  register: RegisterLeaveGuard | undefined,
  currentWorkspaceId: string,
  savingRowsIn?: string,
) {
  const { t } = useI18n();
  const client = useQueryClient();
  useLayoutEffect(() => register?.((reason) => {
    if (reason === "workspace") return [];
    const items: WorkspaceLeaveItem[] = [];
    const { byWorkspace, setActiveTabId } = useDatabaseTabStore.getState();
    // The editor and the sidebar own separate mutation observers. Check the
    // shared cache at close time, even if the editor has since unmounted.
    const workspaces = new Set([currentWorkspaceId, ...Object.keys(byWorkspace)]);
    for (const workspaceId of workspaces) {
      if (reason === "delete" && workspaceId !== currentWorkspaceId) continue;
      if (workspaceId === savingRowsIn || client.isMutating({ mutationKey: savedSqlQueryKey(workspaceId) })) {
        items.push({ workspaceId, label: t("database.leaveSaving"), busy: true });
      }
      const tabs = byWorkspace[workspaceId]?.tabs ?? [];
      // The page stays mounted across workspace changes. A batch still belongs
      // to the tab where it started, even while another workspace is visible.
      if (reason === "window" && tabs.some((tab) => tab.kind === "query" && tab.executionRunId)) {
        items.push({ workspaceId, label: t("database.leaveRunning"), running: true });
      }
      tabs.forEach((tab, index) => {
        if (tab.kind === "redis") return;
        if (tab.kind === "query" ? !queryTabHasUnsavedDraft(tab) : !tab.pendingChanges.length) return;
        const id = tab.id;
        items.push({
          workspaceId,
          // Table tab identifiers contain the connection and full table path.
          id: tab.kind === "query" ? id : undefined,
          label: t(tab.kind === "table" ? "database.leaveTable" : "database.leaveQuery", { number: index + 1 }),
          review: () => setActiveTabId(workspaceId, id),
        });
      });
    }
    return items;
  }), [client, currentWorkspaceId, register, savingRowsIn, t]);
}
