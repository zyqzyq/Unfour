import { useState } from "react";
import type { FlowRunSummary } from "@unfour/command-client";
import { Button, Popover, PopoverContent, PopoverTrigger, useI18n } from "@unfour/ui";
import { History } from "lucide-react";
import { RunDuration, RunStatusBadge, RunTime } from "./RunMetadata";
import { flowDisplayStatus } from "./runStatus";

export function RunHistory({ active, runs, loading, failed, disabled, selected, onSelect, onOpenChange, onRetry }: {
  active: boolean;
  runs: FlowRunSummary[]; loading: boolean; failed: boolean; disabled: boolean;
  selected: string | null; onSelect: (id: string) => void; onOpenChange: (open: boolean) => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <Popover open={open} onOpenChange={(next) => { setOpen(next); onOpenChange(next); }}>
    <PopoverTrigger asChild><Button variant="secondary" disabled={disabled}><History aria-hidden="true" size={14} />{t("flow.history")}</Button></PopoverTrigger>
    <PopoverContent align="end" aria-label={t("flow.history")} className="max-h-80 w-[22rem] max-w-[calc(100vw-16px)] overflow-y-auto p-2">
      <strong>{t("flow.history")}</strong>
      {loading && <p className="py-2">{t("flow.loading")}</p>}
      {failed && <div role="alert">{t("flow.loadFailed")} <Button size="sm" variant="secondary" onClick={onRetry}>{t("flow.retry")}</Button></div>}
      {!loading && !failed && !runs.length && <p className="py-2">{t("flow.noRuns")}</p>}
      {runs.length > 0 && <div className="mt-2 grid grid-cols-[7rem_1fr_auto] gap-2 px-3 text-xs text-[var(--u-color-text-muted)]">
        <span>{t("flow.results.execution")}</span>
        <span>{t("flow.startedAt")}</span>
        <span>{t("flow.elapsed")}</span>
      </div>}
      {[...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).map((run) => (
        <Button key={run.id} variant="ghost" aria-pressed={selected === run.id}
          className="mt-1 grid h-auto min-h-8 w-full grid-cols-[7rem_1fr_auto] gap-2 py-1.5 text-left text-xs tabular-nums aria-pressed:border-[var(--u-color-primary)] aria-pressed:bg-[var(--u-color-primary-soft)]"
          onClick={() => { onSelect(run.id); setOpen(false); onOpenChange(false); }}>
          <RunStatusBadge status={flowDisplayStatus(run)} />
          <RunTime value={run.startedAt} />
          <span className="text-[var(--u-color-text-muted)]" title={t("flow.elapsed")}><RunDuration active={active} run={run} /></span>
        </Button>
      ))}
    </PopoverContent>
  </Popover>;
}
