import { useRef } from "react";
import type { Workspace } from "@unfour/command-client";
import {
  Button, Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, useI18n,
} from "@unfour/ui";
import type { DesktopNavigationController } from "./useDesktopNavigation";

export function UnsavedWorkDialog({ navigation, workspaces }: {
  navigation: DesktopNavigationController;
  workspaces: readonly Workspace[];
}) {
  const { t } = useI18n();
  const cancel = useRef<HTMLButtonElement>(null);
  const { leaveItems: items, cancelLeave, confirmLeave, canReview, reviewItem, confirmingLeave } = navigation;
  const closing = navigation.pendingLeave?.kind === "close-window";
  const deleting = navigation.pendingLeave?.kind === "workspace-action" && navigation.pendingLeave.options?.deleting;
  const busy = items.some((item) => item.busy);
  const running = items.some((item) => item.running);
  const drafts = items.some((item) => !item.running);
  const confirmLabel = deleting ? t("app.workspace.dialog.deleteTitle")
    : drafts ? t(closing ? "app.leave.discardAndClose" : "app.leave.discard")
    : t(closing ? "app.leave.disconnect" : "app.leave.leaveWorkspace");
  const orderedItems = running ? [...items.filter((item) => !item.running), ...items.filter((item) => item.running)] : items;
  const blocked = items.some((item) => (item.review || (item.module === "flow" && !item.running)) && !item.busy && !canReview(item));
  return (
    <Dialog open onOpenChange={(open) => !open && cancelLeave()}>
      <DialogContent onOpenAutoFocus={(event) => {
        event.preventDefault();
        cancel.current?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>{t(drafts ? "app.leave.title" : "app.leave.active")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <DialogDescription>
            {drafts && t("app.leave.description")} {running && t("app.leave.interrupt")}
          </DialogDescription>
          <ul className="divide-y divide-[var(--u-color-border)]">
            {orderedItems.map((item, index) => {
              const name = workspaces.find((workspace) => workspace.id === item.workspaceId)?.name;
              const label = item.module === "variables" ? t("app.leave.variables")
                : item.module === "flow" ? t("flow.title") : item.label;
              return (
                <li className="flex items-center gap-3 py-2" key={index}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate" title={label}>{label}</div>
                    <div className="truncate text-xs text-[var(--u-color-text-muted)]">
                      {name}{item.running && ` · ${t("app.leave.running")}`}
                    </div>
                  </div>
                  {canReview(item) && (
                    <Button disabled={confirmingLeave} onClick={() => reviewItem(item)} size="sm" variant="outline">
                      {t("app.leave.review")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {busy && <p role="status">{t(items.some((item) => item.busy && item.running) ? "app.leave.waitForRun" : "app.leave.busy")}</p>}
          {blocked && <p>{t("app.leave.reviewFirst")}</p>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={confirmingLeave} onClick={cancelLeave} ref={cancel} variant="ghost">{t("common.confirm.cancel")}</Button>
          <Button disabled={busy || confirmingLeave} onClick={confirmLeave} variant="danger">
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
