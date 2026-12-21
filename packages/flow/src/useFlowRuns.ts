import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { cancelFlowRun, getFlowRun, listFlowRuns, type runFlow } from "@unfour/command-client";
import { useI18n } from "@unfour/ui";
import { START } from "./canvasGraph";
import type { FlowEditor } from "./useFlowEditor";
import type { FlowPageValidation } from "./flowPageValidation";

function useRunRecords(workspaceId: string, editor: FlowEditor, active: boolean) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [inspectorMode, setInspectorMode] = useState<"config" | "recent">("config");
  const flowId = editor.draft?.id;
  const showRecent = !selectedRun && inspectorMode === "recent" && Boolean(editor.draft?.steps.some((step) => step.id === editor.selectedNode));
  const runs = useQuery({
    queryKey: ["flow-runs", workspaceId, flowId],
    queryFn: () => listFlowRuns(workspaceId, flowId!),
    enabled: active && Boolean(flowId) && (historyOpen || showRecent),
    refetchInterval: (query) => query.state.data?.some((run) => run.status === "running") ? 500 : 5000,
  });
  // History summaries arrive newest first. Both views share the same detail cache.
  const detailId = selectedRun ?? (showRecent ? runs.data?.[0]?.id : null);
  const runDetail = useQuery({
    queryKey: ["flow-run", workspaceId, detailId],
    queryFn: () => getFlowRun(workspaceId, detailId!),
    enabled: active && Boolean(detailId),
    refetchInterval: (query) => query.state.data?.status === "running" ? 500 : false,
  });
  return { runs, runDetail, selectedRun, setHistoryOpen, setSelectedRun, inspectorMode, setInspectorMode, showRecent };
}

export function useFlowRuns(workspaceId: string, editor: FlowEditor, active: boolean, launch: typeof runFlow) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { draft, dirty, busy } = editor;
  const { runs, runDetail, selectedRun, setSelectedRun, setHistoryOpen, inspectorMode, setInspectorMode, showRecent } = useRunRecords(workspaceId, editor, active);
  const currentRun = selectedRun ? runDetail.data : undefined;
  useEffect(() => {
    if (currentRun && currentRun.status !== "running") {
      void queryClient.invalidateQueries({ queryKey: ["flow-runs", workspaceId, currentRun.flowId] });
    }
  }, [currentRun, queryClient, workspaceId]);

  const resetSelection = useCallback(() => {
    setInspectorMode("config");
    setHistoryOpen(false);
    setSelectedRun(null);
  }, [setHistoryOpen, setInspectorMode, setSelectedRun]);
  function selectRun(id: string) {
    setInspectorMode("config");
    setSelectedRun(id);
    editor.setSelectedNode(START);
  }
  function backToEditor() {
    setSelectedRun(null);
    editor.restoreEditorSelection();
  }
  function editStep(id: string) {
    setSelectedRun(null);
    setInspectorMode("config");
    editor.setSelectedNode(id);
  }
  function runAgain() {
    setSelectedRun(null);
    editor.setSelectedNode(START);
    editor.openRun();
  }
  function startRun(validation: FlowPageValidation) {
    if (!draft) return;
    return editor.perform(async () => {
      if (validation.invalidRun || dirty || editor.environmentPending) return;
      const run = await launch({
        workspaceId, flowId: draft.id, environmentId: editor.environmentId || null,
        inputs: validation.resolvedInputs, secretInputNames: validation.manualSecrets,
        initiator: "human", confirmEffects: true,
      }, draft.revision);
      queryClient.setQueryData(["flow-run", workspaceId, run.id], run);
      selectRun(run.id);
      editor.setRunDialog(false);
      await queryClient.invalidateQueries({ queryKey: ["flow-runs", workspaceId, draft.id] });
    });
  }
  function cancelRun() {
    if (!currentRun || !draft) return;
    return editor.perform(async () => {
      await cancelFlowRun(workspaceId, currentRun.id);
      await runDetail.refetch();
      await queryClient.invalidateQueries({ queryKey: ["flow-runs", workspaceId, draft.id] });
    });
  }
  const viewingRun = selectedRun !== null;
  const attentionStep = currentRun?.steps.find((step) => ["running", "failed", "timedOut", "interrupted"].includes(step.status));
  const projection = !dirty && currentRun?.flowId === draft?.id && currentRun?.definition.revision === draft?.revision ? currentRun : undefined;
  function blockedReason(validation: FlowPageValidation) {
    const selection = validation.resourceProblems.find((problem) => problem.needsSelection);
    return busy ? t("flow.operationPending") : viewingRun ? t("flow.backToEditor")
      : selection ? t(selection.key)
      : dirty || !draft?.id ? t("flow.saveBeforeRun")
        : validation.invalidEditor || validation.resourceProblems.length > 0 ? t("flow.invalidEditors") : "";
  }
  return {
    inspectorMode, setInspectorMode, showRecent,
    runs, runDetail, currentRun, selectedRun, setHistoryOpen, resetSelection,
    selectRun, backToEditor, editStep, runAgain, startRun, cancelRun,
    viewingRun, attentionStep, projection, blockedReason,
  };
}

export type FlowRuns = ReturnType<typeof useFlowRuns>;
