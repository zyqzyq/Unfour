import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { deleteFlow, getFlow, saveFlow, type FlowDefinition, type FlowInputDefinition, type FlowStep, type WorkspaceEnvironment } from "@unfour/command-client";
import { useI18n } from "@unfour/ui";
import { START, END, removalImpact, removeCanvasStep } from "./canvasGraph";
import { normalizeInputs } from "./model";
import type { FlowWorkspaceData } from "./useFlowWorkspaceData";

// A cancelled dialog can leave private values behind. Drop changed bindings
// while retaining unrelated JSON extension keys and runtime prefills.
function changedInputNames(before: FlowInputDefinition[], after: FlowInputDefinition[]) {
  const previous = new Map(before.map((field) => [field.name, field]));
  const changed = new Set(previous.keys());
  for (const field of after) {
    const old = previous.get(field.name);
    if (old && old.type === field.type && old.secret === field.secret && old.default === field.default) {
      changed.delete(field.name);
    } else {
      changed.add(field.name);
    }
  }
  return changed;
}

export function useFlowEditor(workspaceId: string, flows: FlowWorkspaceData["flows"], environments: FlowWorkspaceData["environments"]) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<FlowDefinition | null>(null);
  const [savedDefinition, setSavedDefinition] = useState<FlowDefinition>();
  const [selectedNode, setSelectedNode] = useState<string | null>(START);
  const [removingNode, setRemovingNode] = useState<string | null>(null);
  const [contextRevision, setContextRevision] = useState(0);
  const [inputs, setInputs] = useState<Record<string, unknown>>({});
  // Rejected edits live outside the parsed draft. Steps may be named "run"
  // or "schema", so keep definition errors by canvas node, separate from runs.
  const [invalidNodes, setInvalidNodes] = useState(new Map<string, string[]>());
  // A null key denotes the entire run JSON object. Any string is a legal input name.
  const [invalidInputs, setInvalidInputs] = useState(new Set<string | null>());
  const changed = useMemo(() => draft && (!savedDefinition ||
    JSON.stringify(draft) !== JSON.stringify(savedDefinition)), [draft, savedDefinition]);
  const dirty = Boolean(changed || (draft && invalidNodes.size));
  const [secretInputNames, setSecretInputNames] = useState("");
  const [runEnvironment, setRunEnvironment] = useState({ id: "", pending: false });
  const [runDialog, setRunDialog] = useState(false);
  const [revisionConflict, setRevisionConflict] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<"delete" | null>(null);
  const [pendingSelection, setPendingSelection] = useState<{ flow: FlowDefinition | null; latest?: boolean; runtimeInputs?: Record<string, unknown> } | null>(null);
  // Keep the revision pinned for run confirmations and dirty drafts, but make
  // external edits/deletions visible as soon as the definitions query refreshes.
  const externallyChanged = Boolean(draft?.id && flows.isSuccess &&
    flows.data?.find((flow) => flow.id === draft.id)?.revision !== draft.revision);

  // Keep an untouched default pending through failures; any successful retry
  // can initialize it. Manual choices and new dialog contexts replace it.
  useEffect(() => {
    if (!runDialog || !runEnvironment.pending || !environments.isSuccess) return;
    const id = environments.data.find((environment) => environment.isActive)?.id ?? "";
    setRunEnvironment((current) => current === runEnvironment ? { id, pending: false } : current);
  }, [runDialog, runEnvironment, environments.isSuccess, environments.data]);

  // Selection and explicit discard share one reset. Query refreshes never replace a draft.
  const resetSelection = useCallback((flow: FlowDefinition | null) => {
    const normalized = flow && { ...flow, inputs: normalizeInputs(flow.inputs) };
    setDraft(normalized);
    setSavedDefinition(normalized?.id ? normalized : undefined);
    const first = flow?.steps[0];
    setSelectedNode(!flow?.id && first?.kind === "action" && !first.action.resourceId ? first.id : START);
    setRemovingNode(null);
    setInputs({});
    setSecretInputNames("");
    setRunEnvironment({ id: "", pending: false });
    setInvalidNodes(new Map());
    setInvalidInputs(new Set());
    setRunDialog(false);
    setConfirm(null);
    setError("");
    setRevisionConflict(false);
    setContextRevision((revision) => revision + 1);
  }, []);

  function update(value: FlowDefinition) {
    setDraft(value);
  }
  // Save, delete, run and cancel use the same pending/error gate as before.
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      const detail = cause as { code?: string; message?: string };
      if (detail.code === "cloud_sync_flow_payload_too_large") {
        setError(t("flow.syncPayloadTooLarge"));
        return;
      }
      if (detail.code === "cloud_sync_flow_unsafe_definition") {
        setError(t("flow.syncUnsafeDefinition"));
        return;
      }
      if (detail.code === "FLOW_CONFIRMATION_STALE") {
        setRevisionConflict(true);
        setRunDialog(false);
        setError(t("flow.confirmationStale"));
        return;
      }
      if (detail.code === "FLOW_REVISION_CONFLICT") setRevisionConflict(true);
      setError(`${t("flow.operationFailed")} ${detail.code ?? ""} ${detail.message ?? String(cause)}`);
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (!draft) return;
    return perform(async () => {
      // The shared busy gate also covers reads, runs and post-save refreshes.
      let saved: FlowDefinition;
      setSaving(true);
      try {
        saved = await saveFlow(draft);
      } finally {
        setSaving(false);
      }
      const queryKey = ["flows", workspaceId];
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<FlowDefinition[]>(queryKey, (current = []) => {
        const latest = current.find((flow) => flow.id === saved.id);
        if (latest && latest.revision > saved.revision) return current;
        return latest ? current.map((flow) => flow.id === saved.id ? saved : flow) : [...current, saved];
      });
      setDraft(saved);
      setSavedDefinition(saved);
      setRevisionConflict(false);
      await queryClient.invalidateQueries({ queryKey });
    });
  }
  function deleteDefinition() {
    if (!draft) return;
    return perform(async () => {
      await deleteFlow(workspaceId, draft.id, draft.revision);
      setDraft(null);
      setSavedDefinition(undefined);
      setConfirm(null);
      await flows.refetch();
    });
  }
  function reloadLatest() {
    if (!draft) return;
    return perform(async () => {
      const latest = await getFlow(workspaceId, draft.id);
      setPendingSelection({ flow: latest, latest: true });
    });
  }
  function discardSelection(reset: (flow: FlowDefinition | null) => void) {
    if (pendingSelection) {
      const latest = pendingSelection.flow;
      if (pendingSelection.latest && latest) {
        queryClient.setQueryData<FlowDefinition[]>(["flows", workspaceId], (cached) =>
          cached?.map((flow) => flow.id === latest.id ? latest : flow));
      }
      reset(pendingSelection.flow);
      if (pendingSelection.runtimeInputs) setInputs(pendingSelection.runtimeInputs);
    }
    setPendingSelection(null);
  }
  function changeInputDefinitions(definitions: FlowInputDefinition[]) {
    if (!draft) return;
    const reset = changedInputNames(draft.inputs, definitions);
    if (reset.size) {
      setInputs((values) => Object.fromEntries(Object.entries(values).filter(([name]) => !reset.has(name))));
      setSecretInputNames((names) => names.split(",").filter((name) => !reset.has(name.trim())).join(","));
      setInvalidInputs((state) => new Set([...state].filter((key) => key === null || !reset.has(key))));
    }
    update({ ...draft, inputs: definitions });
  }
  function schemaValidity(key: string, valid: boolean) {
    stepValidity(START, key, valid);
  }
  function stepValidity(stepId: string, field: string, valid: boolean) {
    setInvalidNodes((state) => {
      const fields = state.get(stepId) ?? [];
      const errors = valid
        ? fields.filter((key) => key !== field && !key.startsWith(field + ":"))
        : fields.includes(field) ? fields : [...fields, field];
      if (fields.length === errors.length) return state;
      const next = new Map(state);
      if (errors.length) next.set(stepId, errors);
      else next.delete(stepId);
      return next;
    });
  }
  function changeStep(value: FlowStep) {
    if (draft) update({ ...draft, steps: draft.steps.map((step) => step.id === value.id ? value : step) });
  }
  const impact = draft && removingNode ? removalImpact(draft, removingNode) : null;
  function removeStep() {
    if (impact?.references.length) { setRemovingNode(null); return; }
    if (!draft || !removingNode || draft.steps.length <= 1) return;
    update(removeCanvasStep(draft, removingNode));
    setInvalidNodes((state) => {
      const next = new Map(state);
      next.delete(removingNode);
      return next;
    });
    setSelectedNode(START);
    setRemovingNode(null);
  }
  function openRun() {
    // Snapshot on open. Only an unresolved default may fill this selection;
    // manual choices (including workspace-only), resets and reopens replace it.
    const available = queryClient.getQueryData<WorkspaceEnvironment[]>(["workspace-environments", workspaceId]);
    const selection = { id: available?.find((environment) => environment.isActive)?.id ?? "", pending: !available };
    setRunEnvironment(selection);
    if (selection.pending) void environments.refetch({ cancelRefetch: false });
    setInvalidInputs(new Set());
    setRunDialog(true);
  }
  function setEnvironmentId(id: string) {
    setRunEnvironment({ id, pending: false });
  }
  function runValidity(key: string | null, valid: boolean) {
    setInvalidInputs((state) => {
      const next = new Set(state);
      if (valid) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  function restoreEditorSelection() {
    if (draft && selectedNode !== END && !draft.steps.some((step) => step.id === selectedNode)) setSelectedNode(START);
  }
  return {
    draft, savedDefinition, dirty, selectedNode, setSelectedNode, removingNode, setRemovingNode, contextRevision,
    inputs, setInputs, invalidNodes, invalidRunInputs: invalidInputs.size > 0,
    secretInputNames, setSecretInputNames, environmentId: runEnvironment.id, environmentPending: runEnvironment.pending, setEnvironmentId,
    runDialog, setRunDialog, revisionConflict: revisionConflict || externallyChanged, error, busy, saving, confirm, setConfirm, pendingSelection, setPendingSelection,
    resetSelection, update, perform, save, deleteDefinition, reloadLatest, discardSelection,
    changeInputDefinitions, schemaValidity, stepValidity, changeStep, impact, removeStep, openRun, runValidity, restoreEditorSelection,
  };
}

export type FlowEditor = ReturnType<typeof useFlowEditor>;
