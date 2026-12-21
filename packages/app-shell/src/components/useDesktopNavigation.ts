import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { setActiveWorkspace as setActiveWorkspaceCommand, type Workspace, type WorkspaceState, type WorkspaceTab } from "@unfour/command-client";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { useFeedbackErrorHandler } from "@unfour/ui";
import type { DesktopWorkspaceController } from "./useDesktopWorkspace";
import type { useFeatureModulePreload } from "./useFeatureModulePreload";
import { canDiscard, sameItem, useLeaveGuards, type LeaveItem } from "./useLeaveGuards";
import type { WorkspaceLeaveOptions } from "./workspace-leave-context";

type Leave =
  | { kind: "close-window"; action: () => void }
  | { kind: "activate-workspace"; workspaceId: string }
  | { kind: "workspace-action"; action: () => void; options?: WorkspaceLeaveOptions }
  | { kind: "select-module"; tabId: string };

function guardReason(leave: Leave) {
  if (leave.kind === "select-module") return null;
  if (leave.kind === "close-window") return "window";
  if (leave.kind === "workspace-action" && leave.options?.deleting) return "delete";
  return "workspace";
}

function useWorkspaceActivation(preserveEditors: boolean) {
  const queryClient = useQueryClient();
  const handleError = useFeedbackErrorHandler();
  const { activeWorkspaceId, setActiveWorkspace } = useWorkspaceStore();
  return useMutation({
    mutationFn: setActiveWorkspaceCommand,
    onMutate: async (workspaceId) => {
      await queryClient.cancelQueries({ queryKey: ["workspaces"] });
      // Unmounting a workspace destroys local drafts and temporary terminals.
      // Keep them alive until the backend has accepted a guarded switch.
      if (preserveEditors) return;
      const previousState = queryClient.getQueryData<WorkspaceState>(["workspaces"]);
      const previousWorkspaceId = activeWorkspaceId;
      if (previousState) {
        queryClient.setQueryData<WorkspaceState>(["workspaces"], { ...previousState, activeWorkspaceId: workspaceId });
      }
      setActiveWorkspace(workspaceId);
      return { previousState, previousWorkspaceId };
    },
    onSuccess: (state) => {
      queryClient.setQueryData<WorkspaceState>(["workspaces"], state);
      setActiveWorkspace(state.activeWorkspaceId);
    },
    onError: (error, _workspaceId, context) => {
      if (context?.previousState) queryClient.setQueryData(["workspaces"], context.previousState);
      const rollbackWorkspaceId = context?.previousWorkspaceId ?? context?.previousState?.activeWorkspaceId;
      if (rollbackWorkspaceId) setActiveWorkspace(rollbackWorkspaceId);
      handleError(error, { key: "feedback.workspace.activateFailed" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
  });
}

/** Navigation and leave protection shared by the workbench and native window. */
export function useDesktopNavigation({ workspaces, activeWorkspace, activeEnvironmentId, tabs, setActiveTab, preloadFeature }: {
  workspaces?: readonly Workspace[];
  activeWorkspace: DesktopWorkspaceController["activeWorkspace"];
  activeEnvironmentId: string | null;
  tabs: readonly WorkspaceTab[];
  setActiveTab: (tabId: string) => void;
  preloadFeature: ReturnType<typeof useFeatureModulePreload>;
}) {
  const [variableManagerRequest, setVariableManagerRequest] = useState<{
    environmentId: string | null; workspaceId: string;
  } | null>(null);
  const [variableManagerDirty, setVariableManagerDirty] = useState(false);
  const [flowDirty, setFlowDirty] = useState(false);
  const [flowSaving, setFlowSaving] = useState(false);
  const [variableManagerSaving, setVariableManagerSaving] = useState(false);
  const guards = useLeaveGuards();
  const [pending, setPending] = useState<{ leave: Leave; items: LeaveItem[]; blocksSwitch: boolean } | null>(null);
  const pendingReview = useRef<LeaveItem | null>(null);
  const layoutWorkspaceId = useWorkspaceStore((state) => state.layoutWorkspaceId);
  const closeVariableManager = useCallback(() => {
    setVariableManagerRequest(null);
    setVariableManagerDirty(false);
    setVariableManagerSaving(false);
  }, []);
  // Lifecycle actions (create/delete) can fail or be cancelled by their own
  // dialogs. Only clear the manager once its workspace has actually changed.
  const workspaceId = activeWorkspace?.id;
  if (variableManagerRequest && workspaceId !== variableManagerRequest.workspaceId) {
    closeVariableManager();
  }
  // Mutation result objects change on every render. Depend on their stable
  // action so feature slot updates do not recreate the shell extension context
  // and trigger another Database status-bar publication indefinitely.
  const guardedSwitch = pending?.leave.kind === "activate-workspace";
  const { mutate: activateWorkspace, isPending: activatingWorkspace } = useWorkspaceActivation(guardedSwitch);
  const confirmingLeave = guardedSwitch && activatingWorkspace;
  const variableManagerOpen = variableManagerRequest !== null && variableManagerRequest.workspaceId === workspaceId;
  const handleManageVariables = useCallback(() => {
    if (!activeWorkspace || variableManagerOpen) return;
    setVariableManagerRequest({ environmentId: activeEnvironmentId, workspaceId: activeWorkspace.id });
  }, [activeEnvironmentId, activeWorkspace, variableManagerOpen]);
  const protectVariables = variableManagerOpen && (variableManagerDirty || variableManagerSaving);
  const collect = useCallback((leave: Leave) => {
    const reason = guardReason(leave);
    const items = reason ? guards.collect(reason)
      .filter((item) => !workspaces || workspaces.some((ws) => ws.id === item.workspaceId)) : [];
    if (workspaceId && leave.kind !== "select-module" && (flowDirty || flowSaving)) {
      items.unshift({ module: "flow", workspaceId, label: "", busy: flowSaving });
    }
    if (workspaceId && protectVariables) {
      items.unshift({ module: "variables", workspaceId, label: "", busy: variableManagerSaving });
    }
    // Review may switch workspaces only if doing so would not abandon another editor.
    const blocksSwitch = protectVariables || flowDirty || flowSaving ||
      (reason === "window" && items.some((item) => item.workspaceId !== workspaceId) && guards.collect("workspace").length > 0);
    return { leave, items, blocksSwitch };
  }, [workspaceId, workspaces, flowDirty, flowSaving, guards, protectVariables, variableManagerSaving]);
  const applyLeave = useCallback((leave: Leave) => {
    setPending(null);
    if (leave.kind === "close-window" || leave.kind === "workspace-action") return leave.action();
    if (variableManagerOpen) closeVariableManager();
    if (leave.kind === "select-module") setActiveTab(leave.tabId);
    else activateWorkspace(leave.workspaceId);
  }, [activateWorkspace, closeVariableManager, setActiveTab, variableManagerOpen]);
  const requestLeave = useCallback((leave: Leave) => {
    if (pending) return;
    const decision = collect(leave);
    if (decision.items.length) setPending(decision);
    else applyLeave(leave);
  }, [applyLeave, collect, pending]);
  const requestWindowClose = (action: () => void) => requestLeave({ kind: "close-window", action });
  const requestWorkspaceLeave = useCallback((action: () => void, options?: WorkspaceLeaveOptions) => {
    if (!activatingWorkspace) requestLeave({ kind: "workspace-action", action, options });
  }, [activatingWorkspace, requestLeave]);
  const handleSelectModule = useCallback((tabId: string) => {
    const kind = tabs.find((tab) => tab.id === tabId)?.kind;
    if (kind) void preloadFeature(kind).catch(() => undefined);
    requestLeave({ kind: "select-module", tabId });
  }, [preloadFeature, requestLeave, tabs]);
  const handleActivateWorkspace = useCallback((workspaceId: string) => {
    if (workspaceId === activeWorkspace?.id || activatingWorkspace) return;
    requestLeave({ kind: "activate-workspace", workspaceId });
  }, [activatingWorkspace, activeWorkspace?.id, requestLeave]);
  const confirmLeave = () => {
    if (!pending || confirmingLeave) return;
    // A save or transfer can start while the dialog is open. Never discard a
    // new, unlisted item or interrupt a save on an earlier confirmation.
    const decision = collect(pending.leave);
    if (!canDiscard(pending.items, decision.items)) {
      setPending(decision);
      return;
    }
    if (pending.leave.kind === "activate-workspace") {
      activateWorkspace(pending.leave.workspaceId, {
        onSuccess: closeVariableManager,
        onSettled: () => setPending(null),
      });
      return;
    }
    applyLeave(pending.leave);
  };
  const cancelLeave = () => { if (!confirmingLeave) setPending(null); };
  const focusEditor = useCallback((item: LeaveItem) => {
    const tab = tabs.find((entry) => entry.kind === item.module);
    if (tab) setActiveTab(tab.id);
    item.review?.();
  }, [setActiveTab, tabs]);
  // Wait for layout restoration so it cannot override the selected editor.
  useEffect(() => {
    const item = pendingReview.current;
    if (!item || activatingWorkspace) return;
    if (activeWorkspace?.id === item.workspaceId && layoutWorkspaceId !== item.workspaceId) return;
    pendingReview.current = null;
    if (activeWorkspace?.id === item.workspaceId) focusEditor(item);
  }, [activatingWorkspace, activeWorkspace?.id, focusEditor, layoutWorkspaceId]);
  const canReviewIn = (item: LeaveItem, decision: typeof pending) => {
    if (!decision || item.busy || (item.running && !item.review) || (!item.exclusive && decision.items.some((entry) => entry.exclusive))) return false;
    if (item.module === "variables") return true;
    if (protectVariables || (!item.review && item.module !== "flow")) return false;
    return item.workspaceId === workspaceId || (!activatingWorkspace && !decision.blocksSwitch);
  };
  const canReview = (item: LeaveItem) => canReviewIn(item, pending);
  const reviewItem = (selected: LeaveItem) => {
    if (!pending || confirmingLeave || !canReview(selected)) return;
    const decision = collect(pending.leave);
    const item = decision.items.find((current) => sameItem(current, selected));
    if (!item || !canReviewIn(item, decision)) {
      setPending(decision.items.length ? decision : null);
      return;
    }
    if (pending.leave.kind === "workspace-action") pending.leave.options?.onReview?.();
    cancelLeave();
    if (item.module === "variables") return;
    if (variableManagerOpen) closeVariableManager();
    if (item.workspaceId === activeWorkspace?.id) focusEditor(item);
    else {
      pendingReview.current = item;
      activateWorkspace(item.workspaceId);
    }
  };
  return {
    flowDirty, setFlowDirty, setFlowSaving, setVariableManagerSaving, requestWorkspaceLeave, requestWindowClose, guards,
    variableManagerRequest, variableManagerOpen, pendingLeave: pending?.leave ?? null, setVariableManagerDirty,
    leaveItems: pending?.items ?? [], reviewItem, canReview, confirmingLeave,
    closeVariableManager, confirmLeave, cancelLeave,
    handleManageVariables, handleSelectModule, handleActivateWorkspace,
  };
}

export type DesktopNavigationController = ReturnType<typeof useDesktopNavigation>;
