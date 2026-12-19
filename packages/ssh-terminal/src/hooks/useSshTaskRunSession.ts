import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  cancelSshTaskRun,
  interruptLegacySshTaskRun,
  clearSshTaskRuns,
  getSshTask,
  isTemporarySshTaskRun,
  type SshTaskDetail,
  type SshTaskRun,
} from "@unfour/command-client";
import { useFeedback, useFeedbackErrorHandler, useI18n } from "@unfour/ui";
import { useSshTaskRunOutput } from "./useSshTaskRunOutput";
import { useTemporaryTaskRunCache } from "./useTemporaryTaskRunCache";

import { useTaskRunDialogState } from "./useTaskRunDialogState";

export function useSshTaskRunSession({
  active,
  handleError,
  workspaceId,
}: {
  active: boolean;
  handleError: ReturnType<typeof useFeedbackErrorHandler>;
  workspaceId: string;
}) {
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const { t } = useI18n();
  const noteActivityWarning = (warnings?: string[]) => {
    if (warnings?.includes("ACTIVITY_RECORD_FAILED")) {
      feedback.info(t("feedback.activityRecordFailed"));
    }
  };
  const showCompletionWarning = (run: SshTaskRun) => noteActivityWarning(run.warnings);
  const [activeRun, setActiveRunState] = useState<SshTaskRun | null>(null);
  const [activeRunTask, setActiveRunTask] = useState<SshTaskDetail | null>(null);
  const [usingStartedDefinition, setUsingStartedDefinition] = useState(false);
  const workspaceScope = useMemo(() => ({ workspaceId }), [workspaceId]);
  const mountedScopeRef = useRef<typeof workspaceScope | null>(null);
  const sessionGenerationRef = useRef(0);
  const historySelectionVersionRef = useRef(0);
  const historySelectionTaskIdRef = useRef<string | null>(null);

  useEffect(() => {
    mountedScopeRef.current = workspaceScope;
    sessionGenerationRef.current += 1;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- A run selection belongs to the current workspace.
    setActiveRunState(null);
    setActiveRunTask(null);
    return () => {
      mountedScopeRef.current = null;
      sessionGenerationRef.current += 1;
    };
  }, [workspaceScope]);

  const setActiveRun = useCallback<typeof setActiveRunState>((run) => {
    historySelectionVersionRef.current += 1;
    historySelectionTaskIdRef.current = null;
    setActiveRunState(run);
  }, []);

  const dialog = useTaskRunDialogState({ workspaceId, handleError, onAccepted: (run) => trackTemporaryRun(run), onStarted: (run, detail) => {
    setActiveRun(run);
    setActiveRunTask(detail);
    setUsingStartedDefinition(true);
    showCompletionWarning(run);
  } });

  const {
    eventsByRun, getRunningTaskCount, forgetRunningTask, historyLogByRun, historyLogLoading, loadHistoryLog, clearTaskOutput, clearRunOutput,
  } = useSshTaskRunOutput({ active, activeRunId: activeRun?.id ?? null, handleError, workspaceId });

  const { track: trackTemporaryRun, contains: hasTemporaryRun } = useTemporaryTaskRunCache(workspaceId, clearRunOutput, setActiveRunState);

  const cancelMutation = useMutation({
    networkMode: "always",
    mutationFn: ({ workspaceId, id }: Pick<SshTaskRun, "workspaceId" | "id">) =>
      cancelSshTaskRun({ workspaceId, runId: id }),
    onSuccess: (run) => {
      showCompletionWarning(run);
      if (run.status !== "running") refreshRecoveredRun(run);
    },
    onError: (error) => handleError(error, { key: "feedback.ssh.taskCancelFailed" }),
  });
  const settleSelectedRun = useCallback((run: SshTaskRun) => {
    // A cancellation result or the existing history refresh can arrive even
    // if the live channel missed the final event.
    if (run.status !== "running") forgetRunningTask(run.id);
    setActiveRunState((current) => current?.workspaceId === run.workspaceId && current.id === run.id ? run : current);
  }, [forgetRunningTask]);
  const closeRemovedRun = useCallback((run: SshTaskRun) => {
    if (isTemporarySshTaskRun(run)) clearRunOutput(run.id);
    else forgetRunningTask(run.id);
    setActiveRunState((current) => current?.workspaceId === run.workspaceId && current.id === run.id && (current.status === "running" || isTemporarySshTaskRun(current)) ? null : current);
  }, [clearRunOutput, forgetRunningTask]);
  function refreshRecoveredRun(run: SshTaskRun) {
    settleSelectedRun(run);
    void queryClient.invalidateQueries({ queryKey: ["ssh-task-runs", run.workspaceId, run.taskId] });
  }
  const repairMutation = useMutation({
    mutationFn: (run: SshTaskRun) => interruptLegacySshTaskRun(run.workspaceId, run.id),
    onSuccess: refreshRecoveredRun,
    onError: (error) => handleError(error, { key: "ssh.tasks.run.repairFailed" }),
  });
  const clearMutation = useMutation({
    mutationFn: async (taskId: string) => {
      const generation = sessionGenerationRef.current;
      const isCurrent = () => mountedScopeRef.current === workspaceScope && generation === sessionGenerationRef.current;
      try {
        const result = await clearSshTaskRuns({ workspaceId, taskId });
        if (isCurrent()) {
          if (historySelectionTaskIdRef.current === taskId) historySelectionVersionRef.current += 1;
          clearTaskOutput(taskId);
          noteActivityWarning(result?.warnings);
        }
        // The backend mutation still changed this workspace if the view moved.
        queryClient.invalidateQueries({ queryKey: ["ssh-task-runs", workspaceId, taskId] });
        return result;
      } catch (error) {
        if (isCurrent()) handleError(error, { key: "feedback.ssh.taskHistoryClearFailed" });
        throw error;
      }
    },
  });
  const openHistoryRun = useCallback(
    async (run: SshTaskRun) => {
      if (mountedScopeRef.current !== workspaceScope) return;
      trackTemporaryRun(run);
      const generation = sessionGenerationRef.current;
      const selectionVersion = ++historySelectionVersionRef.current;
      historySelectionTaskIdRef.current = run.taskId;
      const isCurrent = () => mountedScopeRef.current === workspaceScope && generation === sessionGenerationRef.current &&
        selectionVersion === historySelectionVersionRef.current && (!isTemporarySshTaskRun(run) || hasTemporaryRun(run.id));
      try {
        const detail = await queryClient.fetchQuery({
          queryKey: ["ssh-task", workspaceId, run.taskId],
          meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["ssh-tasks"] },
          queryFn: () => getSshTask(workspaceId, run.taskId),
        });
        if (!isCurrent()) return;
        setActiveRunState(run);
        setActiveRunTask(detail);
        setUsingStartedDefinition(false);

        await loadHistoryLog(run.id, run.taskId);
      } catch (error) {
        if (isCurrent()) handleError(error, { key: "feedback.ssh.taskLoadFailed" });
      }
    },
    [handleError, hasTemporaryRun, loadHistoryLog, queryClient, trackTemporaryRun, workspaceScope, workspaceId],
  );

  return {
    ...dialog,
    activeRun, activeRunTask, usingStartedDefinition, cancelMutation, clearMutation, repairMutation,
    eventsByRun, getRunningTaskCount, historyLogByRun, historyLogLoading, openHistoryRun,
    setActiveRun, setActiveRunTask, settleSelectedRun, closeRemovedRun,
  };
}
