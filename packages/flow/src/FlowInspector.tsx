import type { FlowDefinition } from "@unfour/command-client";
import type { FlowEditor } from "./useFlowEditor";
import type { FlowRuns } from "./useFlowRuns";
import type { FlowPageValidation } from "./flowPageValidation";
import type { Resources } from "./model";
import { IconButton, SegmentedControl, useI18n } from "@unfour/ui";
import { RefreshCw, X } from "lucide-react";
import { START, END } from "./canvasGraph";
import { InputEditor } from "./InputEditor";
import { StepEditor } from "./StepEditor";
import { RunView } from "./RunView";
import { RecentStepRun } from "./RecentStepRun";

export function FlowInspector({ active, draft, editor, execution, validation, resources }: {
  active: boolean;
  draft: FlowDefinition; editor: FlowEditor; execution: FlowRuns; validation: FlowPageValidation; resources: Resources;
}) {
  const { t } = useI18n();
  const { busy, selectedNode, setSelectedNode, setRemovingNode, contextRevision } = editor;
  const { viewingRun, currentRun, runs, runDetail, inspectorMode, setInspectorMode, showRecent } = execution;
  const selectedStep = draft.steps.find((step) => step.id === selectedNode);
  const { schemaProblems, upstream, environmentKeys } = validation;
  return (
    <aside aria-label={t(viewingRun ? "flow.runDetail" : "flow.inspector")} hidden={!selectedNode} className="flow-inspector w-[360px] min-w-0 shrink-0 overflow-auto border-l border-[var(--u-color-border)] p-4">
      <div className="flow-inspector-heading">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <strong className="min-w-0 flex-1 break-words text-[13px] font-semibold">{viewingRun ? t("flow.runDetail") : selectedStep?.name ?? t("flow.inspector")}</strong>
          {showRecent && draft.id && <IconButton size="compact" tooltipAlign="end" label={t("flow.refreshRecentRun")}
            disabled={runs.isFetching} onClick={() => void runs.refetch()}>
            <RefreshCw size={14} aria-hidden="true" className={runs.isFetching ? "motion-safe:animate-spin" : undefined} />
          </IconButton>}
          <IconButton size="compact" tooltipAlign="end" label={t("flow.closeInspector")} onClick={() => setSelectedNode(null)}><X size={14} aria-hidden="true" /></IconButton>
        </div>
        {!viewingRun && selectedStep && <SegmentedControl className="mt-1.5"
          value={inspectorMode} onChange={setInspectorMode} options={[
            { value: "config", label: t("flow.configureStep") },
            { value: "recent", label: t("flow.recentRun") },
          ]} />}
      </div>
      {viewingRun && (currentRun ? <RunView key={`${currentRun.id}:${selectedNode}`} active={active} run={currentRun} selectedStep={selectedNode} onSelectStep={setSelectedNode} onEditStep={execution.editStep} editableStepIds={draft.steps.map((step) => step.id)} /> : !runDetail.isError && <p>{t("flow.loading")}</p>)}
      {showRecent && selectedStep && <RecentStepRun key={`${runDetail.data?.id}:${selectedStep.id}`} active={active}
        execution={execution} saved={Boolean(draft.id)} stepId={selectedStep.id} />}
      <fieldset disabled={busy || viewingRun} hidden={viewingRun || showRecent}>
      <div hidden={selectedNode !== START}>
      <InputEditor key={contextRevision} definitions={draft.inputs} onChange={editor.changeInputDefinitions} onValidity={editor.schemaValidity} />
      </div>
      {schemaProblems.map((problem, index) => <p key={index} role="alert" className="py-1 text-xs text-[var(--u-color-danger)]">{problem.name}: {t(problem.key)}</p>)}
      {draft.steps.map((step, index) => (
        <div key={`${contextRevision}:${step.id}`} hidden={selectedNode !== step.id}><StepEditor
          removeDisabled={draft.steps.length <= 1}
          inputs={draft.inputs}
          before={draft.steps.filter((candidate) => upstream.get(step.id)?.has(candidate.id))}
          environmentKeys={environmentKeys}
          key={`${contextRevision}:${step.id}`}
          step={step}
          after={draft.steps.slice(index + 1)}
          resources={resources}
          onValidity={(field, valid) => editor.stepValidity(step.id, field, valid)}
          onRemove={() => setRemovingNode(step.id)}
          onChange={editor.changeStep}
        /></div>
      ))}
      {selectedNode === END && <p>{t("flow.endHelp")}</p>}
      </fieldset>
    </aside>
  );
}
