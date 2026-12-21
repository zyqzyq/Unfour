import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  deleteSshTask,
  duplicateSshTask,
  getSshTask,
  listSshTasks,
  reorderSshTasks,
  saveSshTask,
  type SshConnection,
  type SshTask,
  type SshTaskSaveInput,
} from "@unfour/command-client";
import type { RegisterLeaveGuard, WorkspaceLeaveItem } from "@unfour/workspace-core";
import {
  Button,
  ConfirmDialog,
  ErrorState,
  SegmentedControl,
  SplitPane,
  Tabs,
  useFeedbackErrorHandler,
  useI18n,
} from "@unfour/ui";
import { TaskEditor } from "./TaskEditor";
import { TaskHistory } from "./TaskHistory";
import { TaskList } from "./TaskList";
import { TaskRunDialog } from "./TaskRunDialog";
import { TaskRunPanel } from "./TaskRunPanel";
import { TaskWorkspaceEmpty } from "./TaskWorkspaceEmpty";
import { SshSidebarButton } from "./SshSidebarButton";
import { dockerImageExportTemplate, taskDetailToDraft } from "../model/task-template";
import { useSshTaskRunSession } from "../hooks/useSshTaskRunSession";
import { useSshTaskRunQueries } from "../hooks/useSshTaskRunQueries";
import { liveSshWork } from "../model/live-ssh-work";
import {
  closeTaskTab,
  createEmptyTaskEditorState,
  hydrateTaskTab,
  isTaskTabDirty,
  openNewTaskTab,
  openSavedTaskTab,
  persistTaskTab,
  removeTaskTabs,
  updateTaskTabDraft,
  updateTaskTabView,
  taskDraftContent,
  type SshTaskDetailView,
} from "../model/task-editor-tabs";

// eslint-disable-next-line max-lines-per-function -- coordinates task tabs, queries, mutations, sidebar content, and task-run dialogs in one page boundary
export function SshTasksPage({
  active = true,
  connections,
  onOpenConnections,
  onReviewTask,
  onShellSidebarChange,
  registerLeaveGuard,
  workspaceId,
}: {
  active?: boolean;
  connections: SshConnection[];
  onOpenConnections: () => void;
  onReviewTask?: () => void;
  onShellSidebarChange?: (sidebar: ReactNode | null) => void;
  registerLeaveGuard?: RegisterLeaveGuard;
  workspaceId: string;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const handleError = useFeedbackErrorHandler();
  const [editorState, setEditorState] = useState(createEmptyTaskEditorState);
  const [closeTabId, setCloseTabId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SshTask | null>(null);
  const [clearTaskId, setClearTaskId] = useState<string | null>(null);
  const nextNewTabIdRef = useRef(0);
  const runPreparationRef = useRef(false);
  const navigationVersionRef = useRef(0);
  const runSession = useSshTaskRunSession({
    active,
    handleError,
    workspaceId,
  });
  const {
    activeRun,
    activeRunTask,
    cancelMutation,
    changeRunEnvironment,
    clearMutation,
    eventsByRun,
    historyLogByRun,
    historyLogLoading,
    openHistoryRun,
    prepareRun,
    runConnectionId,
    runDialogTask,
    runEnvironmentId,
    runEnvironmentLoadFailed,
    runEnvironments,
    runInputSources,
    runInputs,
    runMutation,
    runSecretInputs,
    runAutomaticSecretInputs,
    runInputScopeKey,
    setActiveRun,
    setActiveRunTask,
    setRunConnectionId,
    closeRunDialog,
    runPreparing,
    runNotice,
    restorePreviousRun,
    toggleSecretInput,
    setRunInputs,
  } = runSession;

  const tasksQuery = useQuery({
    enabled: Boolean(active && workspaceId),
    queryKey: ["ssh-tasks", workspaceId],
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["ssh-tasks"] },
    queryFn: () => listSshTasks(workspaceId),
  });
  const tasks = useMemo(
    () => (tasksQuery.data ?? []).filter((task) => task.workspaceId === workspaceId && !task.deletedAt),
    [tasksQuery.data, workspaceId],
  );
  const { refetch: refetchTasks } = tasksQuery;
  const activeTab =
    editorState.tabs.find((tab) => tab.id === editorState.activeTabId) ?? null;
  const activeTaskId = activeTab?.taskId ?? null;
  const draft = activeTab?.draft ?? null;
  const showHistory = activeTab?.view === "history";

  const detailQuery = useQuery({
    queryKey: ["ssh-task", workspaceId, activeTaskId],
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["ssh-tasks"] },
    queryFn: async () => {
      const detail = await getSshTask(workspaceId, activeTaskId!);
      if (detail.task.workspaceId !== workspaceId || detail.task.id !== activeTaskId || detail.task.deletedAt) {
        throw new Error("Unexpected SSH task");
      }
      return detail;
    },
    enabled: Boolean(active && activeTaskId),
  });
  const runsQuery = useSshTaskRunQueries({
    workspaceId, historyTaskId: showHistory ? activeTaskId : null, selected: activeRun, active,
    onSettled: runSession.settleSelectedRun, onRemoved: runSession.closeRemovedRun,
  });

  useEffect(() => {
    const detail = detailQuery.data;
    if (!detail || !activeTab || activeTab.taskId !== detail.task.id || isTaskTabDirty(activeTab) || taskDraftContent(activeTab.baseline) === taskDraftContent(taskDetailToDraft(detail))) {
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- React Query detail hydration seeds the matching editor tab without replacing other drafts
    setEditorState((current) => hydrateTaskTab(current, activeTab.id, taskDetailToDraft(detail)));
  }, [activeTab, detailQuery.data]);

  const saveMutation = useMutation({
    mutationFn: ({ draft: input }: { draft: SshTaskSaveInput; tabId: string }) =>
      saveSshTask(input),
    onSuccess: async (detail, { tabId }) => {
      const task = detail.task;
      const detailKey = ["ssh-task", task.workspaceId, task.id];
      const listKey = ["ssh-tasks", task.workspaceId];
      await Promise.all([
        queryClient.cancelQueries({ queryKey: detailKey, exact: true }),
        queryClient.cancelQueries({ queryKey: listKey, exact: true }),
      ]);
      queryClient.setQueryData(detailKey, detail);
      queryClient.setQueryData<SshTask[]>(listKey, (current = []) =>
        current.some((row) => row.id === task.id)
          ? current.map((row) => row.id === task.id ? task : row)
          : [...current, task],
      );
      const savedDraft = taskDetailToDraft(detail);
      setEditorState((current) => persistTaskTab(current, tabId, savedDraft));
      void queryClient.invalidateQueries({ queryKey: listKey, exact: true });
      void queryClient.invalidateQueries({ queryKey: detailKey, exact: true });
    },
    onError: (error, { draft }) => {
      void queryClient.invalidateQueries({ queryKey: ["ssh-task", workspaceId, draft.id], exact: true });
      void queryClient.invalidateQueries({ queryKey: ["ssh-tasks", workspaceId], exact: true });
      handleError(error, { key: "feedback.ssh.taskSaveFailed" });
    },
  });
  const duplicateMutation = useMutation({
    mutationFn: (taskId: string) => duplicateSshTask(workspaceId, taskId),
    onSuccess: (detail) => {
      const savedDraft = taskDetailToDraft(detail);
      setEditorState((current) => {
        const opened = openSavedTaskTab(current, detail.task.id);
        return hydrateTaskTab(opened, opened.activeTabId!, savedDraft);
      });
      queryClient.setQueryData(["ssh-task", workspaceId, detail.task.id], detail);
      queryClient.invalidateQueries({ queryKey: ["ssh-tasks", workspaceId] });
    },
    onError: (error) => handleError(error, { key: "feedback.ssh.taskDuplicateFailed" }),
  });
  const deleteMutation = useMutation({
    mutationFn: (taskId: string) => deleteSshTask(workspaceId, taskId),
    onSuccess: (_, taskId) => {
      setEditorState((current) => removeTaskTabs(current, taskId));
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ["ssh-tasks", workspaceId] });
    },
    onError: (error) => handleError(error, { key: "feedback.ssh.taskDeleteFailed" }),
  });
  const reorderMutation = useMutation({
    mutationFn: (taskIds: string[]) => reorderSshTasks({ workspaceId, taskIds }),
    onMutate: async (taskIds) => {
      await queryClient.cancelQueries({ queryKey: ["ssh-tasks", workspaceId] });
      const previous = queryClient.getQueryData<SshTask[]>(["ssh-tasks", workspaceId]);
      const positions = new Map(taskIds.map((taskId, index) => [taskId, index]));
      queryClient.setQueryData<SshTask[]>(["ssh-tasks", workspaceId], (current) =>
        (current ?? [])
          .map((task) => ({
            ...task,
            sortOrder: positions.get(task.id) ?? task.sortOrder,
          }))
          .sort((left, right) => left.sortOrder - right.sortOrder),
      );
      return { previous };
    },
    onError: (error, _taskIds, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["ssh-tasks", workspaceId], context.previous);
      }
      handleError(error, {
        message: t("ssh.tasks.list.reorderFailed"),
      });
    },
    onSuccess: (nextTasks) => {
      queryClient.setQueryData(["ssh-tasks", workspaceId], nextTasks);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["ssh-tasks", workspaceId] });
    },
  });
  const duplicateTask = duplicateMutation.mutate;
  const reorderTasks = reorderMutation.mutate;
  const saveTask = saveMutation.mutateAsync;
  const externalChange = Boolean(activeTaskId && activeTab?.baseline && (
    (tasksQuery.isSuccess && !tasks.some((task) => task.id === activeTaskId)) ||
    (detailQuery.data && taskDraftContent(activeTab.baseline) !== taskDraftContent(taskDetailToDraft(detailQuery.data)))
  ));

  const newTask = useCallback(
    (template?: SshTaskSaveInput) => {
      navigationVersionRef.current += 1;
      closeRunDialog();
      const tabId = `new:${++nextNewTabIdRef.current}`;
      setEditorState((current) =>
        openNewTaskTab(
          current,
          tabId,
          template ?? {
            workspaceId,
            name: "",
            description: "",
            defaultConnectionId: null,
            steps: [],
          },
        ),
      );
    },
    [closeRunDialog, workspaceId],
  );

  const selectTask = useCallback((taskId: string) => {
    navigationVersionRef.current += 1;
    closeRunDialog();
    setEditorState((current) => openSavedTaskTab(current, taskId));
  }, [closeRunDialog]);

  const selectTab = useCallback((tabId: string) => {
    navigationVersionRef.current += 1;
    closeRunDialog();
    setEditorState((current) => current.tabs.some((tab) => tab.id === tabId)
      ? { ...current, activeTabId: tabId } : current);
  }, [closeRunDialog]);

  const savingTabId = saveMutation.isPending ? saveMutation.variables?.tabId : undefined;
  // Hidden task tabs are still mounted, but switching workspaces tears down the whole editor.
  useLayoutEffect(() => registerLeaveGuard?.((reason) => {
    const items: WorkspaceLeaveItem[] = [];
    for (const tab of editorState.tabs) {
      const busy = savingTabId === tab.id;
      if (!busy && !isTaskTabDirty(tab)) continue;
      const title = tab.draft?.name.trim() || tab.baseline?.name || t("ssh.tasks.editor.untitled");
      items.push({
        workspaceId, id: tab.id, label: `SSH · ${title}`, busy,
        review: () => { onReviewTask?.(); selectTab(tab.id); },
      });
    }
    if (reason !== "workspace") {
      const { tasks, pendingStarts } = liveSshWork(queryClient);
      for (const [owner, ids] of tasks) {
        if (reason === "delete" && owner !== workspaceId) continue;
        items.push({ workspaceId: owner, id: JSON.stringify([...ids].sort()), label: `SSH · ${t("ssh.tasks.list.title")} (${ids.size})`, running: true });
      }
      for (const start of pendingStarts) {
        if (reason === "delete" && start.workspaceId !== workspaceId) continue;
        items.push({ workspaceId: start.workspaceId, id: start.id, label: `SSH · ${t("ssh.tasks.list.title")}`, running: true });
      }
    }
    return items;
  }), [editorState.tabs, onReviewTask, queryClient, registerLeaveGuard, savingTabId, selectTab, t, workspaceId]);

  const saveActiveDraft = useCallback(async () => {
    if (!activeTab?.draft || externalChange) return null;
    if (!activeTab.draft.name.trim()) {
      handleError(new Error(t("ssh.tasks.editor.nameRequired")), {
        message: t("ssh.tasks.editor.nameRequired"),
      });
      return null;
    }
    return saveTask({ draft: activeTab.draft, tabId: activeTab.id });
  }, [activeTab, externalChange, handleError, saveTask, t]);

  const runActiveTask = useCallback(async () => {
    if (!activeTab?.draft || runPreparationRef.current || externalChange) return;
    const currentDraft = activeTab.draft;
    if (!currentDraft.name.trim()) {
      handleError(new Error(t("ssh.tasks.editor.nameRequired")), {
        message: t("ssh.tasks.editor.nameRequired"),
      });
      return;
    }
    if (currentDraft.steps.every((step) => !step.enabled)) {
      handleError(new Error(t("ssh.tasks.editor.runNeedsSteps")), {
        message: t("ssh.tasks.editor.runNeedsSteps"),
      });
      return;
    }
    const navigationVersion = navigationVersionRef.current;
    runPreparationRef.current = true;
    try {
      let taskId = currentDraft.id ?? null;
      if (!taskId || isTaskTabDirty(activeTab)) {
        const detail = await saveActiveDraft();
        if (!detail) return;
        taskId = detail.task.id;
      }
      if (navigationVersion === navigationVersionRef.current) await prepareRun(taskId);
    } finally {
      runPreparationRef.current = false;
    }
  }, [activeTab, externalChange, handleError, prepareRun, saveActiveDraft, t]);

  const handleListRun = useCallback(
    (task: SshTask) => void prepareRun(task.id),
    [prepareRun],
  );
  const handleDuplicate = useCallback(
    (task: SshTask) => duplicateTask(task.id),
    [duplicateTask],
  );
  const handleExample = useCallback(
    () => newTask(dockerImageExportTemplate(workspaceId, t)),
    [newTask, workspaceId, t],
  );

  const shellSidebar = useMemo(
    () => (
      <TaskList
        key={workspaceId}
        failed={tasksQuery.isError}
        loading={tasksQuery.isLoading}
        onDelete={setDeleteTarget}
        onDuplicate={handleDuplicate}
        onExample={handleExample}
        onNew={newTask}
        onOpenConnections={onOpenConnections}
        onReorder={reorderTasks}
        onRun={handleListRun}
        onRetry={() => void refetchTasks()}
        onSelect={selectTask}
        reordering={reorderMutation.isPending}
        retrying={tasksQuery.isFetching}
        selectedTaskId={activeTaskId}
        tasks={tasks}
      />
    ),
    [
      activeTaskId,
      handleDuplicate,
      handleExample,
      handleListRun,
      newTask,
      onOpenConnections,
      reorderMutation.isPending,
      reorderTasks,
      selectTask,
      tasks,
      tasksQuery.isError,
      tasksQuery.isFetching,
      tasksQuery.isLoading,
      refetchTasks,
      workspaceId,
    ],
  );

  useEffect(() => {
    if (!active || !onShellSidebarChange) return;
    onShellSidebarChange(shellSidebar);
    return () => onShellSidebarChange(null);
  }, [active, onShellSidebarChange, shellSidebar]);

  useEffect(() => {
    if (!active) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (!draft || !activeTab || saveMutation.isPending) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!draft.name.trim() || saveMutation.isPending || externalChange) return;
        saveMutation.mutate({ draft, tabId: activeTab.id });
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        void runActiveTask();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, activeTab, draft, externalChange, runActiveTask, saveMutation]);

  function requestCloseTab(tabId: string) {
    navigationVersionRef.current += 1;
    closeRunDialog();
    const tab = editorState.tabs.find((item) => item.id === tabId);
    if (tab && isTaskTabDirty(tab)) {
      setCloseTabId(tabId);
      return;
    }
    setEditorState((current) => closeTaskTab(current, tabId));
  }

  async function saveAndCloseTab() {
    if (!closeTabId) return;
    const tab = editorState.tabs.find((item) => item.id === closeTabId);
    if (!tab?.draft) {
      setCloseTabId(null);
      return;
    }
    if (!tab.draft.name.trim()) {
      handleError(new Error(t("ssh.tasks.editor.nameRequired")), {
        message: t("ssh.tasks.editor.nameRequired"),
      });
      return;
    }
    try {
      const detail = await saveTask({ draft: tab.draft, tabId: tab.id });
      setEditorState((current) => {
        const savedTabId =
          current.tabs.find((item) => item.taskId === detail.task.id)?.id ?? closeTabId;
        return closeTaskTab(current, savedTabId);
      });
      setCloseTabId(null);
    } catch {
      // Mutation onError already reports feedback.
    }
  }

  function discardAndCloseTab() {
    if (!closeTabId) return;
    setEditorState((current) => closeTaskTab(current, closeTabId));
    setCloseTabId(null);
  }

  function updateDraft(nextDraft: SshTaskSaveInput) {
    if (!activeTab) return;
    setEditorState((current) => updateTaskTabDraft(current, activeTab.id, nextDraft));
  }

  function updateDetailView(view: SshTaskDetailView) {
    if (!activeTab) return;
    setEditorState((current) => updateTaskTabView(current, activeTab.id, view));
  }

  const closeTarget = editorState.tabs.find((tab) => tab.id === closeTabId) ?? null;
  const runDisabledReason = !draft
    ? null
    : !draft.name.trim()
      ? t("ssh.tasks.editor.nameRequired")
      : draft.steps.every((step) => !step.enabled)
        ? t("ssh.tasks.editor.runNeedsSteps")
        : null;
  const taskTabs = editorState.tabs.map((tab) => {
    const task = tab.taskId ? tasks.find((item) => item.id === tab.taskId) : null;
    const title = tab.draft?.name.trim() || task?.name || t("ssh.tasks.editor.untitled");
    const dirty = isTaskTabDirty(tab);
    return {
      id: tab.id,
      title,
      draggable: false,
      meta: dirty ? (
        <span
          aria-label={t("ssh.tasks.tabs.unsaved")}
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--u-color-primary)]"
          title={t("ssh.tasks.tabs.unsaved")}
        />
      ) : undefined,
    };
  });

  const failedLoadQuery = tasksQuery.isError && !tasks.length && !activeTab ? tasksQuery
    : detailQuery.isError && !draft ? detailQuery : null;
  const editorPane = failedLoadQuery ? (
      <ErrorState className="min-h-0 flex-1">
        <span role="alert">{t(activeTab ? "ssh.tasks.editor.loadFailed" : "ssh.tasks.list.loadFailed")}</span>{" "}
        <Button disabled={failedLoadQuery.isFetching} onClick={() => void failedLoadQuery.refetch()} size="sm" variant="secondary">
          {t("ssh.tasks.actions.retry")}
        </Button>
        <SshSidebarButton />
      </ErrorState>
    ) : draft ? (
      <TaskEditor
        connections={connections}
        draft={draft}
        key={activeTab?.id ?? "draft"}
        onChange={updateDraft}
        onRun={() => void runActiveTask()}
        onSave={() => !externalChange && activeTab && saveMutation.mutate({ draft, tabId: activeTab.id })}
        runDisabledReason={externalChange ? t("common.externalChange") : runDisabledReason}
        saveDisabled={externalChange}
        saving={saveMutation.isPending}
      />
    ) : (
      <TaskWorkspaceEmpty
        loading={Boolean(activeTab) || tasksQuery.isLoading}
        onExample={handleExample}
        onNew={() => newTask()}
        onSelect={selectTask}
        tasks={tasks}
      />
    );

  const historyPane =
    activeTaskId && draft ? (
      <TaskHistory
        clearing={clearMutation.isPending && clearMutation.variables === activeTaskId}
        failed={runsQuery.isError}
        loading={runsQuery.isLoading}
        onClear={() => setClearTaskId(activeTaskId)}
        onSelectRun={(run) => void openHistoryRun(run)}
        onInterruptLegacy={(run) => runSession.repairMutation.mutate(run)}
        onRerun={(run) => void prepareRun(run.taskId, run)}
        onRetry={() => void runsQuery.refetch()}
        retrying={runsQuery.isFetching}
        runs={runsQuery.data ?? []}
        selectedRunId={activeRun?.id}
      />
    ) : (
      <div className="flex min-h-0 flex-1 items-center justify-center border-t border-[var(--u-color-border)] text-[12px] text-[var(--u-color-text-muted)]">
        {t("ssh.tasks.history.saveFirst")}
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 bg-[var(--u-color-surface)]">
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Tabs
          activeId={activeTab?.id ?? ""}
          endControl={
            activeTab ? (
              <SegmentedControl
                className="w-[196px]"
                onChange={updateDetailView}
                options={[
                  { label: t("ssh.tasks.tabs.editor"), value: "editor" },
                  { label: t("ssh.tasks.tabs.history"), value: "history" },
                ]}
                value={activeTab.view}
              />
            ) : undefined
          }
          onClose={requestCloseTab}
          onSelect={selectTab}
          tabs={taskTabs}
        />
        {externalChange && <div role="alert" className="px-3 py-2 text-[12px] text-[var(--u-color-text-muted)]">
          {t("common.externalChange")}{" "}
          <Button size="sm" variant="outline" onClick={() => {
            if (!activeTab) return;
            if (!tasks.some((task) => task.id === activeTaskId)) setEditorState((current) => closeTaskTab(current, activeTab.id));
            else if (detailQuery.data) setEditorState((current) => persistTaskTab(current, activeTab.id, taskDetailToDraft(detailQuery.data)));
          }}>{t("common.reloadLatest")}</Button>
        </div>}
        {draft && showHistory ? (
          <SplitPane
            className="min-h-0 flex-1"
            defaultRatio={62}
            minPaneSize={140}
            orientation="vertical"
            resizable
          >
            {editorPane}
            {historyPane}
          </SplitPane>
        ) : (
          editorPane
        )}
        {activeRun && activeRunTask && (
          <TaskRunPanel
            cancelling={cancelMutation.isPending && cancelMutation.variables.id === activeRun.id}
            events={eventsByRun[activeRun.id] ?? []}
            logLoading={historyLogLoading && historyLogByRun[activeRun.id] === undefined}
            logText={historyLogByRun[activeRun.id] ?? null}
            onCancel={() => cancelMutation.mutate({ workspaceId: activeRun.workspaceId, id: activeRun.id })}
            onRerun={() => void prepareRun(activeRun.taskId, activeRun)}
            onClose={() => {
              setActiveRun(null);
              setActiveRunTask(null);
            }}
            run={activeRun}
            task={activeRunTask}
            usingStartedDefinition={runSession.usingStartedDefinition}
          />
        )}
      </main>

      <TaskRunDialog
        automaticSecretInputNames={runAutomaticSecretInputs}
        connectionId={runConnectionId}
        connections={connections}
        environmentId={runEnvironmentId}
        temporaryHandle={runSession.runTemporaryHandle}
        temporarySessions={runSession.runTemporarySessions}
        temporaryLoading={runSession.runTemporaryLoading}
        onTemporaryChange={runSession.setRunTemporaryHandle}
        temporaryExecutionMode={runSession.runTemporaryExecutionMode}
        onTemporaryExecutionModeChange={runSession.setRunTemporaryExecutionMode}
        terminalReady={runSession.runTerminalReady}
        onTerminalReadyChange={runSession.setRunTerminalReady}
        environmentLoadFailed={runEnvironmentLoadFailed}
        environments={runEnvironments.map(({ id, name }) => ({ id, name }))}
        error={runMutation.error}
        inputSources={runInputSources}
        inputValues={runInputs}
        inputScopeKey={runInputScopeKey}
        onConnectionChange={setRunConnectionId}
        onEnvironmentChange={changeRunEnvironment}
        onInputChange={(name, value) =>
          setRunInputs((current) => ({ ...current, [name]: value }))
        }
        onOpenChange={(open) => !open && closeRunDialog()}
        onUsePrevious={() => void restorePreviousRun()}
        onToggleSecret={toggleSecretInput}
        notice={runNotice}
        onRun={() => runMutation.mutate()}
        open={runDialogTask !== null}
        pending={runMutation.isPending || runPreparing}
        secretInputNames={runSecretInputs}
        task={runDialogTask}
      />
      <ConfirmDialog
        confirmLabel={t("ssh.tasks.tabs.saveAndClose")}
        description={
          closeTarget
            ? t("ssh.tasks.tabs.unsavedDescription", {
                name:
                  closeTarget.draft?.name.trim() || t("ssh.tasks.editor.untitled"),
              })
            : ""
        }
        onConfirm={() => void saveAndCloseTab()}
        onOpenChange={(open) => !open && setCloseTabId(null)}
        onSecondary={discardAndCloseTab}
        open={closeTarget !== null}
        pending={saveMutation.isPending}
        secondaryLabel={t("ssh.tasks.tabs.discard")}
        secondaryTone="danger"
        title={t("ssh.tasks.tabs.unsavedTitle")}
        tone="default"
      />
      <ConfirmDialog
        confirmLabel={t("ssh.tasks.actions.delete")}
        description={
          deleteTarget ? t("ssh.tasks.confirmDelete", { name: deleteTarget.name }) : ""
        }
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        open={deleteTarget !== null}
        pending={deleteMutation.isPending}
        title={t("ssh.tasks.confirmDeleteTitle")}
      />
      <ConfirmDialog
        confirmLabel={t("ssh.tasks.history.clear")}
        description={t("ssh.tasks.history.clearDescription")}
        onConfirm={() =>
          clearTaskId &&
          clearMutation.mutate(clearTaskId, { onSuccess: () => setClearTaskId(null) })
        }
        onOpenChange={(open) => !open && setClearTaskId(null)}
        open={clearTaskId !== null}
        pending={clearMutation.isPending}
        title={t("ssh.tasks.history.clearTitle")}
      />
    </div>
  );
}
