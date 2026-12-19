import { useLayoutEffect, type RefObject } from "react";
import { useI18n } from "@unfour/ui";
import type { RegisterLeaveGuard, WorkspaceLeaveItem } from "@unfour/workspace-core";
import { useApiRequestTabStore } from "../model/api-request-tab-state";
import { requestTabNeedsCloseConfirmation } from "../model/request-tabs";

export function useApiLeaveGuard(
  register: RegisterLeaveGuard | undefined,
  currentWorkspaceId: string,
  saveDialogTabId: string | null,
  closeDialogTabId: string | null,
  saveDialogPending: RefObject<boolean>,
) {
  const { t } = useI18n();
  useLayoutEffect(() => register?.((reason) => {
    // A workspace switch preserves tab drafts, but not uncommitted naming inputs.
    const items: WorkspaceLeaveItem[] = [];
    for (const { workspaceId, tabs } of Object.values(useApiRequestTabStore.getState().byWorkspace)) {
      if (reason !== "window" && workspaceId !== currentWorkspaceId) continue;
      tabs.forEach((tab, index) => {
        const tabId = tab.id;
        const naming = workspaceId === currentWorkspaceId && tabId === saveDialogTabId;
        if (!naming && !tab.nameEditing && (reason === "workspace" || !requestTabNeedsCloseConfirmation(tab))) return;
        items.push({
          id: tabId,
          workspaceId,
          exclusive: naming || (workspaceId === currentWorkspaceId && tabId === closeDialogTabId),
          // Even imported names may be URLs containing credentials.
          label: t("api.tabs.leaveRequest", { number: index + 1 }),
          busy: tab.saving || (naming && saveDialogPending.current),
          review: () => useApiRequestTabStore.getState().setActiveTab(workspaceId, tabId),
        });
      });
    }
    return items;
  }), [closeDialogTabId, currentWorkspaceId, register, saveDialogPending, saveDialogTabId, t]);
}
