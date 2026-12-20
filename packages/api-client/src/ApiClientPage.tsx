import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, EditorHistoryScope, EmptyState, useI18n } from "@unfour/ui";
import { onWorkspaceDeleted, useWorkspaceStore, type RegisterLeaveGuard } from "@unfour/workspace-core";
import { formatError } from "./model/api-request-state";
import { historyReplayBlock, historyReplayError } from "./model/history-replay";
import { useApiLeaveGuard } from "./hooks/useApiLeaveGuard";
import { resetApiRequestTabStore, useApiRequestTabStore } from "./model/api-request-tab-state";
import { useApiRequestTabs } from "./hooks/useApiRequestTabs";
import { useApiRequestSelection } from "./hooks/useApiRequestSelection";
import { useApiCollections } from "./hooks/useApiCollections";
import { useApiCollectionFolders } from "./hooks/useApiCollectionFolders";
import { deriveTabResponseState, getTabSaveState, requestTabBusy, requestTabNeedsCloseConfirmation, type ApiRequestTab } from "./model/request-tabs";
import type { ApiOpenIntent, RequestDraft } from "./model/types";
import { ApiRequestTabs } from "./components/ApiRequestTabs";
import type { SaveIdentity } from "./components/ApiSaveDialog";
import { findDuplicateRequestName } from "./request-utils";
import { ApiClientSidebar } from "./components/ApiClientSidebar";
import { ApiRecentRequests } from "./components/ApiRecentRequests";
import { ApiClientDialogs } from "./components/ApiClientDialogs";
import { ApiRequestWorkspace } from "./components/ApiRequestWorkspace";
import { ApiCurlImport } from "./components/ApiCurlImport";

type ApiClientPageProps = {
  active?: boolean;
  onActiveSavedRequestChange?: (requestId: string | null) => void;
  onShellSidebarChange?: (sidebar: ReactNode | null) => void;
  openIntent: ApiOpenIntent | null;
  registerLeaveGuard?: RegisterLeaveGuard;
  restoreSavedRequestId?: string | null;
  workspaceId: string;
};

export function ApiClientPage(props: ApiClientPageProps) {
  // Drafts live in the store. Dialogs and close queues belong to just one workspace.
  useEffect(() => onWorkspaceDeleted(resetApiRequestTabStore), []);
  const byWorkspace = useApiRequestTabStore((state) => state.byWorkspace);
  const current = byWorkspace[props.workspaceId];
  const active = current?.tabs.find((tab) => tab.id === current.activeTabId);
  const open = new Set(Object.values(byWorkspace).flatMap(({ tabs }) => tabs.map((tab) => tab.editorId)));
  return (
    <EditorHistoryScope open={open} owner={active?.editorId}>
      <WorkspaceApiClient key={props.workspaceId} {...props} />
    </EditorHistoryScope>
  );
}

function isInitialBlankRequest(tab: ApiRequestTab) {
  return tab.source === "new" && tab.id === "new:1" && !tab.nameEditing &&
    !tab.draft.temporaryHandle && !tab.execution && !tab.lastRequest &&
    deriveTabResponseState(tab) === "idle" && !requestTabNeedsCloseConfirmation(tab);
}

function WorkspaceApiClient({
  active = true, onActiveSavedRequestChange, onShellSidebarChange, openIntent,
  registerLeaveGuard, restoreSavedRequestId, workspaceId,
}: ApiClientPageProps) {
  const { t } = useI18n();
  const {
    activeEnvironment,
    reviewVariables,
    routing,
    activeTab,
    closeTab,
    closeTabs,
    collectionStatus,
    cancelTab,
    newRequest,
    openHistory,
    openSaved,
    loadedSavedRequests,
    reloadTab,
    saveTab,
    savedRequests,
    selectTab,
    sendTab,
    setCollectionStatus,
    setRequestTab,
    setResponseTab,
    state,
    updateDraft,
  } = useApiRequestTabs(workspaceId);
  const { collections, createMut: createCollectionMut } =
    useApiCollections(workspaceId);
  const { createFolderMut, folders } = useApiCollectionFolders(workspaceId);
  const [saveDialogTabId, setSaveDialogTabId] = useState<string | null>(null);
  const [saveDialogError, setSaveDialogError] = useState<string | null>(null);
  const [saveDialogPending, setSaveDialogPending] = useState(false);
  const saveDialogPendingRef = useRef(false);
  const [closeDialogTabId, setCloseDialogTabId] = useState<string | null>(null);
  useApiLeaveGuard(registerLeaveGuard, workspaceId, saveDialogTabId, closeDialogTabId, saveDialogPendingRef);
  const closeAfterSaveRef = useRef<string | null>(null);
  const pendingCloseQueueRef = useRef<string[]>([]);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const consumedOpenIntent = useRef<{ workspaceId: string; nonce: number } | null>(null);
  const pendingHistory = useRef<{ tabId: string; save: boolean } | null>(null);
  const pendingSend = useRef<{
    tab: ApiRequestTab;
    selected: boolean;
    workspaceId: string;
    environmentId: string | null | undefined;
  } | null>(null);
  const environmentId = routing.environmentStatus === "success" ? activeEnvironment?.id ?? null : undefined;

  const redirectToReview = useCallback((tab: ApiRequestTab) => {
    if (tab.source !== "history" || !historyReplayBlock(tab)) return false;
    if (tab.id !== activeTab?.id) selectTab(tab.id);
    // Wait for a background tab to render and the menu or close dialog to release focus.
    requestAnimationFrame(() => {
      const target = pageRef.current?.querySelector<HTMLElement>("[data-history-review]");
      if (target?.dataset.historyReview === tab.id) target.focus();
    });
    return true;
  }, [activeTab?.id, selectTab]);

  const handleSend = useCallback((tab: ApiRequestTab) => {
    if (!redirectToReview(tab)) sendTab(tab);
  }, [redirectToReview, sendTab]);

  const saveExisting = useCallback((tab: ApiRequestTab) => {
    const { name, collectionId, parentFolderId } = tab.draft;
    if (findDuplicateRequestName(savedRequests, name, collectionId, parentFolderId, tab.savedRequestId ?? undefined)) {
      setCollectionStatus(t("api.save.duplicateName", { name }));
      return null;
    }
    return saveTab(tab);
  }, [saveTab, savedRequests, setCollectionStatus, t]);

  const requestSave = useCallback(
    (tab: ApiRequestTab, nameOverride?: string) => {
      if (nameOverride !== undefined) {
        updateDraft(tab.id, { name: nameOverride });
        tab = { ...tab, draft: { ...tab.draft, name: nameOverride } };
      }
      if (tab.savedRequestId) {
        void saveExisting(tab);
      } else if (!redirectToReview(tab)) {
        // Saving the initial, untouched tab can precede layout hydration.
        useApiRequestTabStore.getState().initializeWorkspace(workspaceId);
        setSaveDialogError(null);
        setSaveDialogTabId(tab.id);
      }
    },
    [redirectToReview, saveExisting, updateDraft, workspaceId],
  );

  const handleRequestNameCommit = useCallback(
    (tab: ApiRequestTab, name: string) => {
      const nextName = name.trim();
      if (!nextName && tab.savedRequestId) {
        return;
      }
      updateDraft(tab.id, { name: nextName });
    },
    [updateDraft],
  );

  const createRequest = useCallback((draft?: RequestDraft) => {
    pendingHistory.current = null;
    pendingSend.current = null;
    newRequest(draft);
  }, [newRequest]);
  const handleNewRequest = useCallback(() => createRequest(), [createRequest]);

  const handleSelectTab = useCallback((tabId: string) => {
    pendingHistory.current = null;
    if (pendingSend.current?.tab.id !== tabId) pendingSend.current = null;
    selectTab(tabId);
  }, [selectTab]);

  const handleOpenIntent = useCallback((intent: ApiOpenIntent) => {
    pendingHistory.current = null;
    pendingSend.current = null;
    if (intent.kind === "new") newRequest();
    else if (intent.kind === "saved") {
      const tab = openSaved(intent.requestId);
      if (tab && intent.action === "send") {
        pendingSend.current = { tab, workspaceId, environmentId, selected: false };
      }
    } else {
      const pending = { tabId: `history:${intent.historyId}`, save: intent.action === "save" };
      pendingHistory.current = pending;
      void openHistory(intent.historyId, () => Boolean(pageRef.current) && pendingHistory.current === pending &&
        !document.querySelector('[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])'));
    }
  }, [environmentId, newRequest, openHistory, openSaved, workspaceId]);

  useEffect(() => {
    if (!openIntent) return;
    if (consumedOpenIntent.current?.workspaceId === workspaceId && consumedOpenIntent.current.nonce === openIntent.nonce) return;
    // Wait for saved data, then consume the action once even if that query refreshes.
    if (openIntent.kind === "saved" && !savedRequests.some((item) => item.id === openIntent.requestId)) return;
    consumedOpenIntent.current = { workspaceId, nonce: openIntent.nonce };
    handleOpenIntent(openIntent);
  }, [handleOpenIntent, openIntent, savedRequests, workspaceId]);

  useApiRequestSelection({ active, loadedSavedRequests, onActiveSavedRequestChange, restoreSavedRequestId, workspaceId });

  useEffect(() => {
    const pending = pendingHistory.current;
    if (!pending) return;
    if (!active || saveDialogTabId || closeDialogTabId) {
      pendingHistory.current = null;
    } else if (activeTab?.id === pending.tabId) {
      pendingHistory.current = null;
      if (pending.save) requestSave(activeTab);
    }
  }, [active, activeTab, openIntent, requestSave, state, closeDialogTabId, saveDialogTabId]);

  // openSaved publishes a new tab slice even when its target is already active.
  useEffect(() => {
    const pending = pendingSend.current;
    if (!pending) return;
    if (!active || workspaceId !== pending.workspaceId) {
      pendingSend.current = null;
      return;
    }
    // openSaved can select the target during the effect above. Wait for that
    // selection to render, but never wait for a previously selected tab to return.
    if (activeTab?.id !== pending.tab.id) {
      if (pending.selected) pendingSend.current = null;
      return;
    }
    pending.selected = true;
    if (pending.environmentId === undefined) pending.environmentId = environmentId;
    const sameRequest = activeTab.draft === pending.tab.draft && pending.environmentId === environmentId;
    if (sameRequest && routing.pending) return;
    pendingSend.current = null;
    if (sameRequest) sendTab(activeTab);
  }, [active, activeTab, environmentId, openIntent, routing.pending, sendTab, state, workspaceId]);

  useEffect(() => {
    if (!active) return;
    function onKeyDown(event: KeyboardEvent) {
      // Bubble-phase listener: editors and inputs get first refusal. Portalled
      // interaction layers also own shortcuts when focus has not moved yet.
      if (
        !(event.ctrlKey || event.metaKey) || !activeTab ||
        event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.repeat || event.altKey || event.shiftKey ||
        saveDialogTabId || closeDialogTabId ||
        document.querySelector(
          '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [role="menu"][data-state="open"], [role="listbox"][data-state="open"]',
        )
      ) {
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        handleSend(activeTab);
      }
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        requestSave(activeTab);
      }
      if (event.key.toLowerCase() === "l") {
        event.preventDefault();
        urlInputRef.current?.focus();
        urlInputRef.current?.select();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, activeTab, closeDialogTabId, handleSend, requestSave, saveDialogTabId]);

  const saveDialogTab =
    state.tabs.find((tab) => tab.id === saveDialogTabId) ?? null;
  const closeDialogTab =
    state.tabs.find((tab) => tab.id === closeDialogTabId) ?? null;

  function continuePendingCloseQueue(savedTabId?: string) {
    // Edits may have arrived while waiting for a save, including on later tabs.
    if (!pageRef.current) return;
    const tabs = useApiRequestTabStore.getState().byWorkspace[workspaceId]?.tabs ?? state.tabs;
    if (savedTabId) {
      const saved = tabs.find((tab) => tab.id === savedTabId);
      if (!saved || saved.nameEditing || requestTabNeedsCloseConfirmation(saved)) {
        pendingCloseQueueRef.current = [];
        return;
      }
      closeTab(savedTabId);
    }
    const immediateIds: string[] = [];
    while (pendingCloseQueueRef.current.length) {
      const tabId = pendingCloseQueueRef.current.shift();
      const tab = tabs.find((item) => item.id === tabId);
      if (!tab || requestTabBusy(tab) || tab.nameEditing) continue;
      if (!requestTabNeedsCloseConfirmation(tab)) {
        immediateIds.push(tab.id);
        continue;
      }
      setCloseDialogTabId(tab.id);
      break;
    }
    if (immediateIds.length) closeTabs(immediateIds);
  }

  function requestClose(tab: ApiRequestTab) {
    requestCloseMany([tab]);
  }

  function requestCloseMany(tabsToClose: ApiRequestTab[]) {
    pendingHistory.current = null;
    if (tabsToClose.some((tab) => tab.id === pendingSend.current?.tab.id)) pendingSend.current = null;
    pendingCloseQueueRef.current = tabsToClose.filter((tab) => !requestTabBusy(tab)).map((tab) => tab.id);
    continuePendingCloseQueue();
  }

  function requestCloseSavedTabs() {
    requestCloseMany(
      state.tabs.filter((tab) => getTabSaveState(tab) === "saved"),
    );
  }

  function requestCloseTabsLeftOf(anchor: ApiRequestTab) {
    const index = state.tabs.findIndex((tab) => tab.id === anchor.id);
    if (index > 0) {
      requestCloseMany(state.tabs.slice(0, index));
    }
  }

  function requestCloseTabsRightOf(anchor: ApiRequestTab) {
    const index = state.tabs.findIndex((tab) => tab.id === anchor.id);
    if (index >= 0) {
      requestCloseMany(state.tabs.slice(index + 1));
    }
  }

  async function saveWithIdentity(identity: SaveIdentity) {
    if (!saveDialogTab || saveDialogPendingRef.current) {
      return;
    }
    const originalId = saveDialogTab.id;
    const rememberLocation = () => useApiRequestTabStore.getState().rememberSaveIdentity(workspaceId, originalId, identity);
    // The environment can change during naming or while creating the destination.
    // Keep resolved IDs so the next attempt cannot create a second folder.
    const interrupted = () => {
      if (!pageRef.current) return true;
      const live = useApiRequestTabStore.getState().byWorkspace[workspaceId]?.tabs.find((tab) => tab.id === originalId);
      const replayError = historyReplayError(live ?? saveDialogTab, t);
      if (!replayError) return false;
      if (live && redirectToReview(live)) {
        rememberLocation();
        closeAfterSaveRef.current = null;
        pendingCloseQueueRef.current = [];
        setSaveDialogTabId(null);
      } else setSaveDialogError(replayError);
      return true;
    };
    if (interrupted()) return;
    saveDialogPendingRef.current = true;
    setSaveDialogPending(true);
    setSaveDialogError(null);
    let createdLocation = false;
    try {
      if (identity.createCollectionName || (identity.newFolderName && !identity.collectionId)) {
        const created = await createCollectionMut.mutateAsync(
          identity.createCollectionName || t("api.collection.defaultCollection"),
        );
        createdLocation = true;
        identity = { ...identity, collectionId: created.id, createCollectionName: undefined };
        if (interrupted()) return;
      }
      if (identity.newFolderName && identity.collectionId) {
        const folder = await createFolderMut.mutateAsync({
          collectionId: identity.collectionId, name: identity.newFolderName, parentFolderId: identity.parentFolderId,
        });
        createdLocation = true;
        identity = { ...identity, parentFolderId: folder.id, newFolderName: undefined };
        if (interrupted()) return;
      }
      const savedRequestId = await saveTab(saveDialogTab, {
        collectionId: identity.collectionId,
        name: identity.name,
        parentFolderId: identity.parentFolderId,
      });
      if (savedRequestId) {
        setSaveDialogError(null);
        setSaveDialogTabId(null);
        if (closeAfterSaveRef.current === originalId) {
          closeAfterSaveRef.current = null;
          continuePendingCloseQueue(`saved:${savedRequestId}`);
        }
      }
    } catch (error) {
      if (createdLocation) rememberLocation();
      setSaveDialogError(formatError(error));
    } finally {
      saveDialogPendingRef.current = false;
      setSaveDialogPending(false);
    }
  }

  async function saveThenClose(tab: ApiRequestTab) {
    setCloseDialogTabId(null);
    if (!tab.savedRequestId) {
      if (redirectToReview(tab)) {
        pendingCloseQueueRef.current = [];
        return;
      }
      closeAfterSaveRef.current = tab.id;
      setSaveDialogError(null);
      setSaveDialogTabId(tab.id);
      return;
    }
    const queue = pendingCloseQueueRef.current;
    if (await saveExisting(tab) && queue === pendingCloseQueueRef.current) {
      continuePendingCloseQueue(tab.id);
    }
  }

  const usesShellSidebar = Boolean(onShellSidebarChange);
  const expandSidebar = useWorkspaceStore((store) => store.sidebarCollapsed ? store.toggleSidebar : undefined);
  const requestAccess = active && usesShellSidebar && expandSidebar && !saveDialogTabId && !closeDialogTabId &&
    state.tabs.length <= 1 && (!activeTab || isInitialBlankRequest(activeTab)) ? (
      <ApiRecentRequests
        onExpandSidebar={expandSidebar}
        onOpenIntent={handleOpenIntent}
        requests={loadedSavedRequests ?? []}
      />
    ) : undefined;
  const sidebar = useMemo(
    () => (
      <ApiClientSidebar
        onNewRequest={handleNewRequest}
        onOpenIntent={handleOpenIntent}
        selectedId={activeTab?.savedRequestId ?? null}
        shellSlot={usesShellSidebar}
        workspaceId={workspaceId}
      />
    ),
    [
      activeTab?.savedRequestId,
      handleNewRequest,
      handleOpenIntent,
      usesShellSidebar,
      workspaceId,
    ],
  );

  useEffect(() => {
    if (!onShellSidebarChange) {
      return;
    }
    onShellSidebarChange(sidebar);
    return () => onShellSidebarChange(null);
  }, [onShellSidebarChange, sidebar]);

  return (
    <div ref={pageRef} className="flex h-full min-h-0 flex-col bg-[var(--u-color-bg)]">
      <div className="flex min-h-0 flex-1">
        {!usesShellSidebar && sidebar}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <ApiRequestTabs
            endControl={<ApiCurlImport key={workspaceId} onImport={createRequest} />}
            activeId={state.activeTabId}
            onClose={requestClose}
            onCloseAll={() => requestCloseMany(state.tabs)}
            onCloseLeft={requestCloseTabsLeftOf}
            onCloseRight={requestCloseTabsRightOf}
            onCloseSaved={requestCloseSavedTabs}
            onNew={handleNewRequest}
            onSelect={handleSelectTab}
            tabs={state.tabs}
          />
          {!activeTab ? (
            <EmptyState className="m-3 flex-1 overflow-y-auto">
              <div className="my-auto min-w-0 space-y-2">
                <div>{t("api.empty.noRequestOpen")}</div>
                {requestAccess}
                <Button onClick={handleNewRequest} type="button">
                  {t("common.actions.newRequest")}
                </Button>
              </div>
            </EmptyState>
          ) : (
            <ApiRequestWorkspace
              active={active}
              idleContent={requestAccess}
              environmentId={environmentId}
              routing={routing}
              reviewVariables={reviewVariables}
              environmentName={activeEnvironment?.name}
              workspaceId={workspaceId}
              activeTab={activeTab}
              collectionStatus={collectionStatus}
              onRequestNameCommit={handleRequestNameCommit}
              onRequestTabChange={setRequestTab}
              onResponseTabChange={setResponseTab}
              onSave={requestSave}
              onReload={(tab) => void reloadTab(tab)}
              onCopyDraft={(tab) => createRequest({ ...tab.draft, collectionId: null, parentFolderId: null })}
              onSend={handleSend}
              onStop={(tab) => void cancelTab(tab)}
              onUpdateDraft={updateDraft}
              urlInputRef={urlInputRef}
            />
          )}
        </div>
      </div>
      <ApiClientDialogs
        onRestoreFocus={() => pageRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()}
        closeDialogTab={closeDialogTab}
        collections={collections}
        folders={folders}
        onCancelClose={() => { pendingCloseQueueRef.current = []; setCloseDialogTabId(null); }}
        onCancelSave={() => {
          if (saveDialogPendingRef.current) {
            return;
          }
          closeAfterSaveRef.current = null;
          pendingCloseQueueRef.current = [];
          setSaveDialogError(null);
          setSaveDialogTabId(null);
        }}
        saveDialogError={saveDialogError ?? saveDialogTab?.saveError ?? null}
        saveDialogPending={saveDialogPending}
        onDiscardClose={() => { if (closeDialogTab) closeTab(closeDialogTab.id); setCloseDialogTabId(null); continuePendingCloseQueue(); }}
        onSaveClose={() => closeDialogTab && void saveThenClose(closeDialogTab)}
        onSaveIdentity={(identity) => void saveWithIdentity(identity)}
        savedRequests={savedRequests}
        saveDialogTab={saveDialogTab}
      />
    </div>
  );
}
