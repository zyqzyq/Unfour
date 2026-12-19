import { Button, useI18n } from "@unfour/ui";
import { Plus, Workflow } from "lucide-react";
import type { SshTask } from "@unfour/command-client";
import { sortTasksForView } from "../model/task-list-order";
import { SshSidebarButton } from "./SshSidebarButton";

export function TaskWorkspaceEmpty({
  loading,
  onExample,
  onNew,
  onSelect,
  tasks,
}: {
  loading?: boolean;
  onExample: () => void;
  onNew: () => void;
  onSelect: (taskId: string) => void;
  tasks: SshTask[];
}) {
  const { t } = useI18n();

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--u-color-text-muted)]">
        {t("ssh.tasks.list.loading")}
      </div>
    );
  }

  const recent = sortTasksForView(tasks, "updated").slice(0, 3);
  const hasTasks = recent.length > 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto px-6 py-3 text-center">
      <Workflow className="text-[var(--u-color-text-soft)]" size={28} />
      <div className="max-w-[360px]">
        <p className="text-[13px] font-medium text-[var(--u-color-text)]">
          {hasTasks ? t("ssh.tasks.list.selectTitle") : t("ssh.tasks.list.emptyTitle")}
        </p>
        <p className="mt-1 text-[12px] text-[var(--u-color-text-muted)]">
          {hasTasks
            ? t("ssh.tasks.list.selectTask")
            : t("ssh.tasks.list.emptyDescription")}
        </p>
      </div>
      {hasTasks && (
        <div className="flex w-full max-w-[320px] flex-col gap-1" role="group" aria-label={t("ssh.tasks.list.sort.updated")}>
          <span className="text-[length:var(--u-font-size-caption)] text-[var(--u-color-text-muted)]">
            {t("ssh.tasks.list.sort.updated")}
          </span>
          {recent.map((task) => (
            <Button
              aria-label={t("ssh.tasks.list.openRecent", { name: task.name })}
              key={task.id}
              onClick={() => onSelect(task.id)}
              size="sm"
              title={task.name}
              type="button"
              variant="ghost"
            >
              <span className="truncate">{task.name}</span>
            </Button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <SshSidebarButton />
        <Button onClick={onNew} size="sm">
          <Plus size={13} />
          {t("ssh.tasks.actions.new")}
        </Button>
        {!hasTasks ? (
          <Button onClick={onExample} size="sm" variant="secondary">
            {t("ssh.tasks.actions.dockerExample")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
