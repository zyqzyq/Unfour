import { useState } from "react";
import { ChevronRight } from "lucide-react";
import type { FlowAttempt, FlowRun, FlowStep, FlowStepRun } from "@unfour/command-client";
import { useI18n } from "@unfour/ui";
import { compactValue, observedValue, recordedValueAt } from "./recordedValues";
import { referencesIn, validPointer } from "./referenceGraph";
import { formatFlowRunError } from "./runStatus";

type Field = { pointer: string; name: string; path: string[] };

function AttemptRow({ attempt, number, checking, fields, inputs, steps }: {
  attempt: FlowAttempt; number: number; checking: boolean; fields: Field[]; inputs: unknown; steps: Record<string, unknown>;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  // Only successful probes have predicate operands. Failed probes can carry
  // diagnostic output with a completely different shape.
  const context = { probe: attempt.output, inputs, steps };
  const observations = attempt.error || attempt.output == null ? [] : fields.map(({ pointer, path, name }) => {
    const value = recordedValueAt(context, path);
    return <span key={pointer} className="block" title={pointer}>
      <span className="text-[var(--u-color-text-muted)]">{name} = </span>
      <strong className="font-medium">{value === undefined ? t("flow.noRecordedValue") : observedValue(value)}</strong>
    </span>;
  });
  let summary;
  if (checking) {
    summary = t("flow.checkingProbe");
  } else if (attempt.error) {
    summary = <span className="text-[var(--u-color-danger)]"><strong>{t("flow.runError")}</strong> · {compactValue(formatFlowRunError(attempt.error, t))}</span>;
  } else if (observations.length) {
    summary = observations;
  } else {
    summary = attempt.output == null ? t("flow.noRecordedValue") : observedValue(attempt.output);
  }
  return <details className="group border-b border-[var(--u-color-border)] last:border-b-0"
    onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary className="grid grid-cols-[12px_auto_auto_minmax(0,1fr)] items-baseline gap-x-2 rounded-[var(--u-radius-sm)] hover:bg-[var(--u-color-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--u-color-focus)]">
      <ChevronRight size={12} aria-hidden="true" className="self-start mt-0.5 group-open:rotate-90" />
      <span className="font-mono tabular-nums">#{number}</span>
      <span className="whitespace-nowrap text-right tabular-nums">{!checking && attempt.durationMs != null && `${attempt.durationMs} ms`}</span>
      <span className="min-w-0 break-words font-mono text-[var(--u-color-text)]">
        {summary}
      </span>
    </summary>
    {expanded && <pre className="mb-2 max-h-72 select-text overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(attempt, null, 2)}</pre>}
  </details>;
}

export function AttemptHistory({ run, definition, step }: {
  run: FlowRun; definition: FlowStep | undefined; step: FlowStepRun;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const { attempts } = step;
  if (definition?.kind !== "waitUntil" && definition?.kind !== "poll") {
    return <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{t("flow.attemptHistory")}</summary>
      {expanded && attempts.map((attempt) => <pre key={attempt.number} className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(attempt, null, 2)}</pre>)}
    </details>;
  }
  if (!attempts.length) return null;
  // The engine journals a zero-duration placeholder before dispatch and clears
  // nextCheckAt when the next probe actually starts.
  const last = attempts[attempts.length - 1];
  const checking = run.status === "running" && step.status === "running" && !step.nextCheckAt
    && last.output === null && last.error === null && last.durationMs === 0;
  const predicates = definition.kind === "waitUntil" ? [definition.successWhen, definition.failureWhen] : definition.predicate;
  const fields = [...new Set(referencesIn(predicates).filter(validPointer))].map((pointer) => {
    const path = pointer.slice(1).split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
    return { pointer, path, name: path[0] === "probe" && path.length > 1 ? path.slice(1).join(".") : path.join(".") };
  });
  // Older records decode an absent step output as null. Preserve real null
  // inside recorded objects, but omit an unavailable upstream result itself.
  const steps = Object.fromEntries(run.steps
    .filter((step) => step.status === "succeeded" && step.output != null)
    .map((step) => [step.stepId, step.output]));
  return <section aria-label={t("flow.attemptHistory")} className="nokey my-3">
    <h3 className="mb-1.5 text-xs font-semibold">{t("flow.attemptHistory")}</h3>
    <div className="rounded-[var(--u-radius-sm)] bg-[var(--u-color-surface-subtle)] px-2">
      {attempts.map((attempt, index) => <AttemptRow key={attempt.number ?? index + 1} number={attempt.number ?? index + 1}
        attempt={attempt} checking={checking && index === attempts.length - 1} fields={fields} inputs={run.context.inputs} steps={steps} />)}
    </div>
  </section>;
}
