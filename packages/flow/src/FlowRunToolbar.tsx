import type { RefObject } from "react";
import { Button, useI18n } from "@unfour/ui";
import type { FlowEditor } from "./useFlowEditor";
import type { FlowRuns } from "./useFlowRuns";
import type { FlowPageValidation } from "./flowPageValidation";
import { RunDuration, RunStatusBadge, RunTime } from "./RunMetadata";
import { flowDisplayStatus } from "./runStatus";
import { runConditionSummary } from "./runConditions";

export function FlowRunToolbar({ active, editor, execution, validation, backToEditor }: {
  active: boolean;
  editor: FlowEditor; execution: FlowRuns; validation: FlowPageValidation;
  backToEditor: RefObject<HTMLButtonElement | null>;
}) {
  const { t } = useI18n();
  const { busy, dirty, setSelectedNode } = editor;
  const { viewingRun, currentRun, runDetail, attentionStep, projection } = execution;
  const { definitionBlocked } = validation;
  if (!viewingRun) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--u-color-border)] bg-[var(--u-color-primary-soft)] px-4 py-2.5">
      <strong className="text-xs text-[var(--u-color-primary)]">{t("flow.viewingRun")}</strong>
      {currentRun ? <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums text-[var(--u-color-text-muted)]">
        <span>{t("flow.results.execution")}</span>
        <RunStatusBadge status={flowDisplayStatus(currentRun)} />
        <strong className="font-semibold text-[var(--u-color-text)]">{runConditionSummary(currentRun, t)}</strong>
        <RunTime value={currentRun.startedAt} />
        <span title={t("flow.elapsed")}><RunDuration active={active} run={currentRun} /></span>
        <span>r{currentRun.definition.revision}</span>
      </div> : <span className="text-xs">{t(runDetail.isError ? "flow.loadFailed" : "flow.loading")}</span>}
      {runDetail.isError && <div role="alert">{t("flow.loadFailed")} <Button size="sm" variant="secondary" onClick={() => void runDetail.refetch()}>{t("flow.retry")}</Button></div>}
      <Button ref={backToEditor} variant="secondary" size="sm" onClick={execution.backToEditor}>{t("flow.backToEditor")}</Button>
      {attentionStep && <Button className="max-w-full whitespace-normal break-all text-left" variant="secondary" size="sm" onClick={() => setSelectedNode(attentionStep.stepId)}>{t("flow.locateStep", { name: currentRun?.definition.steps.find((step) => step.id === attentionStep.stepId)?.name ?? attentionStep.stepId })} · {t(`flow.status.${flowDisplayStatus(attentionStep)}`)}</Button>}
      {currentRun && currentRun.status !== "running" && <Button variant="secondary" size="sm" disabled={busy || dirty || definitionBlocked} title={dirty ? t("flow.saveBeforeRun") : t("flow.runAgainHelp")} onClick={execution.runAgain}>{t("flow.runAgain")}</Button>}
      {currentRun?.status === "running" && <Button variant="secondary" size="sm" disabled={busy} onClick={() => void execution.cancelRun()}>{t("flow.cancel")}</Button>}
      {currentRun && !projection && <p className="w-full text-xs text-[var(--u-color-text-muted)]">{t("flow.runProjectionUnavailable")}</p>}
      {currentRun && currentRun.status !== "running" && (dirty || definitionBlocked) && <p className="w-full text-xs">{t("flow.runAgainBlocked")}</p>}
    </div>
  );
}
