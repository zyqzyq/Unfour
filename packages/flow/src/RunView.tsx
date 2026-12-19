import { LiveElapsed, RunStatusBadge, RunTime } from "./RunMetadata";
import type { FlowRun } from "@unfour/command-client";
import { Button, Select, useI18n } from "@unfour/ui";
import { flowDisplayStatus, formatFlowRunError } from "./runStatus";
import { AttemptHistory } from "./AttemptHistory";
import { ConditionResults } from "./ConditionResults";
import { recordedStepName } from "./runConditions";

export function RunView({ active = true, run, cancel, selectedStep, onSelectStep, onEditStep, editableStepIds = [] }: { active?: boolean; run: FlowRun; cancel?: () => void; selectedStep?: string | null; onSelectStep?: (id: string) => void; onEditStep?: (id: string) => void; editableStepIds?: string[] }) {
  const { t } = useI18n();
  return <section className="flow-run-view space-y-3 break-words">
    <div className="space-y-2 rounded-[var(--u-radius-md)] bg-[var(--u-color-surface-subtle)] p-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span>{t("flow.results.execution")}</span>
        <RunStatusBadge status={flowDisplayStatus(run)} />
        <code>r{run.definition.revision}</code>
        {run.status === "running" && cancel && <Button variant="secondary" onClick={cancel}>{t("flow.cancel")}</Button>}
      </div>
      <ConditionResults run={run} onSelectStep={onSelectStep} />
    </div>
    <code className="break-all text-xs">{run.id}</code>
    <p className="text-xs">{t("flow.recordedEnvironment")}: {run.context.environmentId ?? t("flow.workspaceOnly")}</p>
    {run.error && <p role="alert">{formatFlowRunError(run.error, t)}</p>}
    <p className="text-xs">{t("flow.startedAt")}: <RunTime value={run.startedAt} /></p>
    {run.finishedAt && <p className="text-xs">{t("flow.finishedAt")}: <RunTime value={run.finishedAt} /></p>}
    {onSelectStep && <label className="grid gap-1 text-xs">{t("flow.recordedNode")}
      <Select value={run.steps.some((step) => step.stepId === selectedStep) ? selectedStep ?? "" : ""} onChange={(event) => { if (event.target.value) onSelectStep(event.target.value); }} options={[
        { value: "", label: t("flow.selectRecordedNode") },
        ...run.steps.map((step) => {
          const definition = run.definition.steps.find((candidate) => candidate.id === step.stepId);
          const name = definition ? recordedStepName(run, definition) : step.stepId;
          return { value: step.stepId, label: `${name} · ${t(`flow.status.${flowDisplayStatus(step)}`)}` };
        }),
      ]} />
    </label>}
    {selectedStep !== undefined && !run.steps.some((step) => step.stepId === selectedStep) && <p className="text-xs text-[var(--u-color-text-muted)]">{t("flow.selectRunNode")}</p>}
    {run.steps.filter((step) => selectedStep === undefined || step.stepId === selectedStep).map((step) => {
      const definition = run.definition.steps.find((candidate) => candidate.id === step.stepId);
      const latest = [...step.attempts].reverse().find((attempt) => attempt.output != null);
      const latestError = [...step.attempts].reverse().find((attempt) => attempt.error);
      return <details key={step.stepId} className="flow-run-step" open={selectedStep !== undefined || ["running", "failed", "timedOut", "interrupted"].includes(step.status)}>
        <summary className="cursor-pointer">
          {definition?.name} · {t(`flow.status.${flowDisplayStatus(step)}`)} · {t("flow.elapsed")}: {active && run.status === "running" && step.status === "running" && step.startedAt
            ? <LiveElapsed startedAt={step.startedAt} durationMs={step.durationMs} /> : step.durationMs} ms · {step.attempts.length} {t("flow.attempts")}
        </summary>
        {onEditStep && (editableStepIds.includes(step.stepId)
          ? <Button size="sm" variant="secondary" onClick={() => onEditStep(step.stepId)}>{t("flow.editStep")}</Button>
          : <p className="text-xs text-[var(--u-color-text-muted)]">{t("flow.stepRemoved")}</p>)}
        {step.error && <p role="alert" className="text-[var(--u-color-danger)]">{formatFlowRunError(step.error, t)}</p>}
        {step.startedAt && <p className="text-xs">{t("flow.startedAt")}: <RunTime value={step.startedAt} /></p>}
        <AttemptHistory run={run} definition={definition} step={step} />
        <p className="mt-2 text-xs text-[var(--u-color-text-muted)]">{t("flow.inputValues")}</p>
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(step.attempts[step.attempts.length - 1]?.input ?? null, null, 2)}</pre>
        {step.nextCheckAt && step.status === "running" && <p className="text-xs">{t("flow.nextCheck")}: <RunTime value={step.nextCheckAt} /></p>}
        <p className="mt-2 text-xs text-[var(--u-color-text-muted)]">{t("flow.latestResult")}</p>
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(step.output ?? latest?.output ?? null, null, 2)}</pre>
        {latestError?.error && <><p className="text-xs text-[var(--u-color-text-muted)]">{t("flow.latestError")} · #{latestError.number}</p><p role="alert">{formatFlowRunError(latestError.error, t)}</p></>}
      </details>;
    })}
    <details><summary>{t("flow.snapshot")}</summary><pre className="overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify({ definition: run.definition, context: run.context, resources: run.resources }, null, 2)}</pre></details>
  </section>;
}
