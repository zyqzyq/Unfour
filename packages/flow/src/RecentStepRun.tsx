import { useState } from "react";
import { Button, StatusBadge, useI18n } from "@unfour/ui";
import { flowDisplayStatus, formatFlowRunError } from "./runStatus";
import { LiveElapsed } from "./RunView";
import type { FlowRuns } from "./useFlowRuns";

const preferredFields = ["reason", "message", "error", "code", "matched", "status", "exitCode", "method", "url", "sql", "affectedRows", "exists"];
const envelopes = new Set(["body", "result", "error", "inputs"]);

// Summaries use recorded values only. Keep diagnostics inside probe/HTTP envelopes
// discoverable even when status and headers precede the body in a large response.
function summaryFields(value: unknown, prefix = ""): Array<{ path: string; key: string; text: string }> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([key, item]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      if (envelopes.has(key) && path.split(".").length <= 2 && item && typeof item === "object" && !Array.isArray(item)) {
        return summaryFields(item, path);
      }
      return [{ path, key, text: compactValue(item) }];
    });
  }
  return [{ path: "", key: "", text: compactValue(value) }];
}

function compactValue(value: unknown) {
  if (Array.isArray(value)) return value.length ? `Array(${value.length})` : "[]";
  if (value && typeof value === "object") return Object.keys(value).length ? "{…}" : "{}";
  const text = typeof value === "string" && !value.length ? '""' : String(value);
  return text.length > 156 ? text.slice(0, 155) + "…" : text;
}

function fieldPriority(key: string) {
  const index = preferredFields.indexOf(key);
  return index < 0 ? preferredFields.length : index;
}

function ValueSummary({ label, value }: { label: string; value: unknown }) {
  const { t } = useI18n();
  const fields = value === undefined ? [] : summaryFields(value)
    .sort((a, b) => fieldPriority(a.key) - fieldPriority(b.key)).slice(0, 4);
  return <section>
    <h3 className="mb-1.5 text-xs font-semibold">{label}</h3>
    {fields.length ? <dl className="space-y-1 rounded-[var(--u-radius-sm)] bg-[var(--u-color-surface-subtle)] px-2.5 py-2 font-mono text-xs">
      {fields.map(({ path, text }) => <div key={path} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
        {path && <dt className="text-[var(--u-color-text-muted)]">{path}</dt>}
        <dd className="select-text">{text}</dd>
      </div>)}
    </dl> : <p className="text-xs text-[var(--u-color-text-muted)]">{value === undefined ? t("flow.noRecordedValue") : "{}"}</p>}
  </section>;
}

export function RecentStepRun({ active, execution, saved, stepId }: {
  active: boolean; execution: FlowRuns; saved: boolean; stepId: string;
}) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { runs, runDetail } = execution;
  const muted = "text-xs text-[var(--u-color-text-muted)]";
  if (saved && (runs.isError || runDetail.isError)) {
    const failed = runs.isError ? runs : runDetail;
    return <div role="alert">{t("flow.loadFailed")} <Button size="sm" variant="secondary" onClick={() => void failed.refetch()}>{t("flow.retry")}</Button></div>;
  }
  if (!saved || runs.data?.length === 0) return <p className={muted}>{t("flow.noRuns")}</p>;
  const run = runDetail.data;
  if (!run) return <p role="status" className={muted}>{t("flow.loading")}</p>;
  const step = run.steps.find((candidate) => candidate.stepId === stepId);
  const recordedDefinition = run.definition.steps.find((candidate) => candidate.id === stepId);
  const skipped = !step || step.status === "skipped" || (step.status === "pending" && run.status !== "running");
  const status = step ? flowDisplayStatus(step) : "skipped";
  const latestAttempt = step?.attempts[step.attempts.length - 1];
  const error = step?.error ?? latestAttempt?.error;
  const failed = ["failed", "timedOut", "interrupted", "outcomeUncertain"].includes(status);
  const started = new Date(run.startedAt);
  return <section className="flow-run-view space-y-3.5">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--u-color-text-muted)]">
      <span className="font-medium">{t("flow.recordedRevision", { revision: run.definition.revision })}</span>
      <time dateTime={run.startedAt} title={run.startedAt}>{Number.isNaN(started.valueOf()) ? run.startedAt : started.toLocaleString(locale)}</time>
    </div>
    {skipped ? <p className={muted}>{t(recordedDefinition ? "flow.stepNotExecuted" : "flow.stepAbsentFromRevision")}</p> : <>
      <div className="flex items-center gap-2.5">
        <StatusBadge tone={failed ? "danger" : status === "succeeded" ? "success" : "neutral"}>{t(`flow.status.${status}`)}</StatusBadge>
        <span className={muted}>{t("flow.elapsed")} · {active && run.status === "running" && step.status === "running" && step.startedAt
          ? <LiveElapsed startedAt={step.startedAt} durationMs={step.durationMs} /> : step.durationMs} ms</span>
      </div>
      {error && <div role="alert" className="select-text rounded-[var(--u-radius-sm)] bg-[var(--u-color-danger-soft)] px-2.5 py-2 text-xs text-[var(--u-color-danger)]">
        <strong className="block font-semibold">{t(step.error ? "flow.runError" : "flow.latestError")}</strong>
        {formatFlowRunError(error, t)}
      </div>}
      <ValueSummary label={t("flow.stepOutput")} value={step.output ?? latestAttempt?.output ?? undefined} />
      <ValueSummary label={t("flow.stepInput")} value={latestAttempt?.input} />
    </>}
    {step && <details className="border-t border-[var(--u-color-border)]" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{t("flow.fullStepJson")}</summary>
      {expanded && <pre className="max-h-72 select-text overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(step, null, 2)}</pre>}
    </details>}
  </section>;
}
