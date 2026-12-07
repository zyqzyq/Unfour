import { useEffect, useState } from "react";
import type { FlowRunSummary } from "@unfour/command-client";
import { StatusBadge, useI18n } from "@unfour/ui";
import { flowDisplayStatus } from "./runStatus";

export function RunTime({ value }: { value: string }) {
  const { locale } = useI18n();
  const date = new Date(value);
  return <time dateTime={value} title={value}>{Number.isNaN(date.valueOf()) ? value : date.toLocaleString(locale)}</time>;
}

export function RunStatusBadge({ status }: { status: ReturnType<typeof flowDisplayStatus> }) {
  const { t } = useI18n();
  const failed = ["validationFailed", "failed", "timedOut", "interrupted", "outcomeUncertain"].includes(status);
  return <StatusBadge className="justify-self-start" tone={failed ? "danger" : status === "succeeded" ? "success" : "neutral"}>{t(`flow.status.${status}`)}</StatusBadge>;
}

function formatDuration(ms: number, locale: string) {
  const [unit, divisor] = ms < 1000 ? ["millisecond", 1] as const
    : ms < 60_000 ? ["second", 1000] as const
    : ms < 3_600_000 ? ["minute", 60_000] as const : ["hour", 3_600_000] as const;
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1 }).format(ms / divisor);
}

export function RunDuration({ active, run }: { active: boolean; run: FlowRunSummary }) {
  const { locale } = useI18n();
  if (!run.finishedAt && run.status === "running") return <LiveElapsed active={active} startedAt={run.startedAt} durationMs={0} readable />;
  const ms = run.finishedAt ? Date.parse(run.finishedAt) - Date.parse(run.startedAt) : NaN;
  return Number.isFinite(ms) && ms >= 0 ? formatDuration(ms, locale) : "—";
}

export function LiveElapsed({ active = true, startedAt, durationMs, readable = false }: { active?: boolean; startedAt: string; durationMs: number; readable?: boolean }) {
  const { locale } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval>;
    function sync() {
      clearInterval(timer);
      if (document.visibilityState === "hidden") return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 250);
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", sync); };
  }, [active]);
  const start = Date.parse(startedAt);
  const elapsed = Number.isFinite(start) ? Math.max(durationMs, now - start, 0) : durationMs;
  return readable ? formatDuration(elapsed, locale) : elapsed;
}
