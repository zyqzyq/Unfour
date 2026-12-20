import { attachMultipartBindings } from "./multipart";
import type {
  ApiHistoryDetail,
  ApiHistorySummary,
  ApiRequestInput,
  ApiResponse,
  ApiSavedRequest,
  RequestExecutionResult,
} from "@unfour/command-client";
import {
  bodyFieldsFromInput,
  defaultAuthConfig,
  historyDetailToInput,
  parseKeyValues,
  parseAuthConfig,
  queryFromUrl,
  reconcileDraftPatch,
  savedRequestToInput,
  syncUrlQuery,
} from "../request-utils";
import type {
  ApiSplitDirection,
  RequestDraft,
  RequestParamsTab,
  ResponseTab,
} from "./types";

import type { ApiHistoryGroup, ApiRequestTab, ApiTabsState, SaveIdentity } from "./request-tab-types";
import { normalizeRequestDraft } from "./request-tab-state";

export * from "./request-tab-presentation";
export * from "./request-tab-state";
export * from "./request-tab-types";

export function emptyApiTabsState(workspaceId: string): ApiTabsState {
  return {
    activeTabId: null,
    splitDirection: "vertical",
    tabs: [],
    workspaceId,
  };
}

export function requestTabBusy(tab: ApiRequestTab): boolean {
  return tab.saving || tab.sending || tab.cancelling;
}

export function requestTabNeedsCloseConfirmation(tab: ApiRequestTab): boolean {
  return requestTabBusy(tab) || requestTabHasChanges(tab);
}

export function requestTabHasChanges(tab: ApiRequestTab): boolean {
  if (tab.pendingLocation) return true;
  if (tab.baseline !== null) {
    return normalizeRequestDraft(tab.draft) !== tab.baseline;
  }
  if (tab.source === "new") {
    return normalizeRequestDraft(tab.draft) !== normalizeRequestDraft(emptyDraft());
  }
  return true;
}

export function createNewRequestTab(
  state: ApiTabsState,
  id: string,
): ApiTabsState {
  const tab: ApiRequestTab = {
    baseline: null,
    cancelling: false,
    draft: emptyDraft(),
    editorId: crypto.randomUUID(),
    execution: null,
    id,
    executionId: null,
    requestTab: "query",
    lastRequest: null,
    response: null,
    responseTab: "body",
    saveError: null,
    savedRequestId: null,
    sendError: null,
    sendErrorCode: null,
    sending: false,
    saving: false,
    source: "new",
    sourceId: null,
  };
  return {
    ...state,
    activeTabId: id,
    tabs: [...state.tabs, tab],
  };
}

export function openSavedRequest(
  state: ApiTabsState,
  saved: ApiSavedRequest,
): ApiTabsState {
  const id = `saved:${saved.id}`;
  if (state.tabs.some((tab) => tab.id === id)) {
    return { ...state, activeTabId: id, tabs: state.tabs.map((tab) => tab.id === id ? refreshSavedTab(tab, saved, state.workspaceId) : tab) };
  }

  const draft = inputToDraft(savedRequestToInput(saved, state.workspaceId));
  return {
    ...state,
    activeTabId: id,
    tabs: [
      ...state.tabs,
      {
        baseline: normalizeRequestDraft(draft),
        cancelling: false,
        draft,
        editorId: crypto.randomUUID(),
        execution: null,
        id,
        executionId: null,
        requestTab: "query",
        lastRequest: null,
        response: null,
        responseTab: "body",
        saveError: null,
        savedRequestId: saved.id,
        savedRevision: saved.revision,
        sendError: null,
        sendErrorCode: null,
        sending: false,
        saving: false,
        source: "saved",
        sourceId: saved.id,
      },
    ],
  };
}

function refreshSavedTab(tab: ApiRequestTab, saved: ApiSavedRequest | undefined, workspaceId: string): ApiRequestTab {
  if (tab.saving) return tab;
  if (!saved) return tab.externalChange === "deleted" ? tab : { ...tab, externalChange: "deleted" };
  const draft = inputToDraft(savedRequestToInput(saved, workspaceId));
  draft.temporaryHandle = tab.draft.temporaryHandle;
  draft.temporaryExecutionMode = tab.draft.temporaryExecutionMode;
  const baseline = normalizeRequestDraft(draft);
  if (saved.revision === tab.savedRevision && baseline === tab.baseline && !tab.externalChange) return tab;
  if (tab.nameEditing || normalizeRequestDraft(tab.draft) !== tab.baseline) {
    return tab.externalChange === "updated" ? tab : { ...tab, externalChange: "updated" };
  }
  draft.multipartParts = attachMultipartBindings(draft.multipartParts, tab.draft.multipartParts);
  draft.envVariables = tab.draft.envVariables;
  const editorId = draft.preRequestScript === tab.draft.preRequestScript && draft.postResponseScript === tab.draft.postResponseScript
    ? tab.editorId : crypto.randomUUID();
  return { ...tab, editorId, draft, baseline, savedRevision: saved.revision, externalChange: undefined, saveError: null };
}

/** Query refreshes may replace clean drafts, but never unsaved edits or execution results. */
export function reconcileSavedRequests(state: ApiTabsState, requests: ApiSavedRequest[]): ApiTabsState {
  const byId = new Map(requests.map((request) => [request.id, request]));
  const tabs = state.tabs.map((tab) => tab.savedRequestId
    ? refreshSavedTab(tab, byId.get(tab.savedRequestId), state.workspaceId) : tab);
  return tabs.every((tab, index) => tab === state.tabs[index]) ? state : { ...state, tabs };
}

export function reloadSavedRequest(state: ApiTabsState, tabId: string, saved: ApiSavedRequest): ApiTabsState {
  return updateTab(state, tabId, (tab) => {
    if (tab.saving || tab.savedRequestId !== saved.id) return tab;
    const draft = inputToDraft(savedRequestToInput(saved, state.workspaceId));
    draft.temporaryHandle = tab.draft.temporaryHandle;
    draft.temporaryExecutionMode = tab.draft.temporaryExecutionMode;
    return { ...tab, editorId: crypto.randomUUID(), draft, baseline: normalizeRequestDraft(draft), savedRevision: saved.revision, externalChange: undefined, saveError: null };
  });
}

export function openHistoryRequest(
  state: ApiTabsState,
  history: ApiHistoryDetail,
): ApiTabsState {
  const id = `history:${history.id}`;
  const request = historyDetailToInput(history);
  if (state.tabs.some((tab) => tab.id === id)) {
    return { ...state, activeTabId: id };
  }

  const draft = inputToDraft(request);
  return {
    ...state,
    activeTabId: id,
    tabs: [
      ...state.tabs,
      {
        // The snapshot is the comparison point for closing, never a saved template.
        baseline: normalizeRequestDraft(draft),
        cancelling: false,
        draft,
        editorId: crypto.randomUUID(),
        execution: null,
        id,
        executionId: null,
        requestTab: "query",
        lastRequest: request,
        response: historyResponse(history),
        responseTab: "body",
        saveError: null,
        savedRequestId: null,
        sendError: null,
        sendErrorCode: null,
        sending: false,
        saving: false,
        source: "history",
        sourceId: history.id,
      },
    ],
  };
}

export function updateTabDraft(
  state: ApiTabsState,
  tabId: string,
  patch: Partial<RequestDraft>,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => {
    const keys = Object.keys(patch);
    const draft = reconcileDraftPatch(tab.draft, {
      ...patch,
      // Confirm only the exact request/target currently displayed, once.
      terminalConfirmed: keys.every((key) => key === "terminalConfirmed") ? patch.terminalConfirmed : false,
    });
    // Naming and choosing a save location do not change the reviewed request.
    if (tab.source === "history" && keys.some((key) =>
      !["historyReviewConfirmed", "terminalConfirmed", "name", "collectionId", "parentFolderId"].includes(key)
    )) {
      draft.historyReviewConfirmed = false;
    }
    return { ...tab, draft, saveError: null };
  });
}

export function setActiveApiTab(
  state: ApiTabsState,
  tabId: string,
): ApiTabsState {
  return state.tabs.some((tab) => tab.id === tabId)
    ? { ...state, activeTabId: tabId, tabs: state.activeTabId === tabId ? state.tabs : state.tabs.map((tab) => tab.draft.terminalConfirmed ? { ...tab, draft: { ...tab.draft, terminalConfirmed: false } } : tab) }
    : state;
}

export function rememberSaveIdentity(state: ApiTabsState, tabId: string, identity: SaveIdentity): ApiTabsState {
  const { name, collectionId, parentFolderId, createCollectionName, newFolderName } = identity;
  return updateTab(state, tabId, (tab) => ({
    ...tab,
    draft: { ...tab.draft, name, collectionId, parentFolderId, terminalConfirmed: false },
    pendingLocation: createCollectionName || newFolderName ? { createCollectionName, newFolderName } : undefined,
  }));
}

export function setTabRequestPanel(
  state: ApiTabsState,
  tabId: string,
  requestTab: RequestParamsTab,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({ ...tab, requestTab }));
}

export function setTabResponsePanel(
  state: ApiTabsState,
  tabId: string,
  responseTab: ResponseTab,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({ ...tab, responseTab }));
}

export function startTabSend(
  state: ApiTabsState,
  tabId: string,
  _request: ApiRequestInput | null = null,
  executionId: string | null = null,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({
    ...tab,
    // Only a backend-sanitized executed request may populate this panel.
    draft: { ...tab.draft, terminalConfirmed: false },
    lastRequest: null,
    cancelling: false,
    cancelError: null,
    execution: null,
    executionId,
    response: null,
    sendError: null,
    sendErrorCode: null,
    sending: true,
  }));
}

export function completeTabSend(
  state: ApiTabsState,
  tabId: string,
  execution: RequestExecutionResult,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({
    ...tab,
    execution,
    cancelling: false,
    cancelError: null,
    executionId: null,
    response: execution.response,
    lastRequest: execution.response?.requestSnapshot ?? null,
    sendError: execution.httpError,
    sendErrorCode: execution.httpErrorCode,
    sending: false,
  }));
}

export function failTabSend(
  state: ApiTabsState,
  tabId: string,
  error: string,
  errorCode: string | null = null,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({
    ...tab,
    response: null,
    cancelling: false,
    cancelError: null,
    executionId: null,
    sendError: error,
    sendErrorCode: errorCode,
    sending: false,
  }));
}

export function startTabCancel(state: ApiTabsState, tabId: string): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({
    ...tab,
    cancelling: tab.sending,
    cancelError: null,
  }));
}

export function failTabCancel(state: ApiTabsState, tabId: string, executionId: string, error: string): ApiTabsState {
  return updateTab(state, tabId, (tab) => tab.sending && tab.executionId === executionId
    ? { ...tab, cancelling: false, cancelError: error }
    : tab);
}

export function startTabSave(
  state: ApiTabsState,
  tabId: string,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({
    ...tab,
    saveError: null,
    saving: true,
    savingDraft: JSON.stringify(tab.draft),
  }));
}

function editsSinceSubmit(submitted: RequestDraft, current: RequestDraft): Partial<RequestDraft> {
  const edits: Partial<RequestDraft> = {};
  for (const key of Object.keys(current) as Array<keyof RequestDraft>) {
    if (JSON.stringify(current[key]) !== JSON.stringify(submitted[key])) {
      edits[key] = current[key] as never;
    }
  }
  return edits;
}

function draftAfterSave(tab: ApiRequestTab, savedDraft: RequestDraft): RequestDraft {
  if (!tab.savingDraft) return savedDraft;
  try {
    const submitted = JSON.parse(tab.savingDraft) as RequestDraft;
    return { ...savedDraft, ...editsSinceSubmit(submitted, tab.draft) };
  } catch {
    return savedDraft;
  }
}

export function completeTabSave(
  state: ApiTabsState,
  tabId: string,
  saved: ApiSavedRequest,
): ApiTabsState {
  const nextId = `saved:${saved.id}`;
  const savedDraft = inputToDraft(savedRequestToInput(saved, state.workspaceId));
  savedDraft.temporaryHandle = state.tabs.find((tab) => tab.id === tabId)?.draft.temporaryHandle;
  savedDraft.temporaryExecutionMode = state.tabs.find((tab) => tab.id === tabId)?.draft.temporaryExecutionMode;
  savedDraft.multipartParts = attachMultipartBindings(
    savedDraft.multipartParts,
    state.tabs.find((tab) => tab.id === tabId)?.draft.multipartParts ?? [],
  );
  const existingIndex = state.tabs.findIndex(
    (tab) => tab.id === nextId && tab.id !== tabId,
  );
  const tabs = state.tabs
    .filter((_, index) => index !== existingIndex)
    .map((tab) =>
      tab.id === tabId
        ? {
            ...tab,
            baseline: normalizeRequestDraft(savedDraft),
            draft: draftAfterSave(tab, savedDraft),
            id: nextId,
            saveError: null,
            savedRequestId: saved.id,
            pendingLocation: undefined,
            savedRevision: saved.revision,
            externalChange: undefined,
            saving: false,
            savingDraft: undefined,
            source: "saved" as const,
            sourceId: saved.id,
          }
        : tab,
    );

  return {
    ...state,
    activeTabId: state.activeTabId === tabId ? nextId : state.activeTabId,
    tabs,
  };
}

export function failTabSave(
  state: ApiTabsState,
  tabId: string,
  error: string,
): ApiTabsState {
  return updateTab(state, tabId, (tab) => ({
    ...tab,
    saveError: error,
    saving: false,
    savingDraft: undefined,
  }));
}

export function closeApiTab(
  state: ApiTabsState,
  tabId: string,
): ApiTabsState {
  const index = state.tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0 || requestTabBusy(state.tabs[index])) {
    return state;
  }
  const tabs = state.tabs.filter((tab) => tab.id !== tabId);
  if (state.activeTabId !== tabId) {
    return { ...state, tabs };
  }
  return {
    ...state,
    activeTabId: tabs[Math.min(index, tabs.length - 1)]?.id ?? null,
    tabs,
  };
}

export function closeApiTabs(
  state: ApiTabsState,
  tabIds: string[],
): ApiTabsState {
  const closingIds = new Set(tabIds);
  for (const tab of state.tabs) {
    if (requestTabBusy(tab)) closingIds.delete(tab.id);
  }
  if (!closingIds.size) {
    return state;
  }
  const firstClosedIndex = state.tabs.findIndex((tab) => closingIds.has(tab.id));
  if (firstClosedIndex < 0) {
    return state;
  }
  const tabs = state.tabs.filter((tab) => !closingIds.has(tab.id));
  if (!state.activeTabId || !closingIds.has(state.activeTabId)) {
    return { ...state, tabs };
  }
  return {
    ...state,
    activeTabId: tabs[Math.min(firstClosedIndex, tabs.length - 1)]?.id ?? null,
    tabs,
  };
}

export function setApiSplitDirection(
  state: ApiTabsState,
  splitDirection: ApiSplitDirection,
): ApiTabsState {
  return { ...state, splitDirection };
}

export function groupApiHistory(
  items: ApiHistorySummary[],
  now = new Date(),
): ApiHistoryGroup[] {
  const groups = new Map<string, ApiHistoryGroup>();
  for (const item of items) {
    const date = new Date(item.createdAt);
    const days = calendarDayDifference(now, date);
    const label =
      days === 0
        ? "Today"
        : days === 1
          ? "Yesterday"
          : days > 1 && days < 7
            ? "Previous 7 Days"
            : localDateKey(date);
    const id =
      label === "Today"
        ? "history:today"
        : label === "Yesterday"
          ? "history:yesterday"
          : label === "Previous 7 Days"
            ? "history:previous-7-days"
            : `history:${label}`;
    const group = groups.get(id) ?? { id, items: [], label };
    group.items.push(item);
    groups.set(id, group);
  }
  return Array.from(groups.values());
}

function updateTab(
  state: ApiTabsState,
  tabId: string,
  update: (tab: ApiRequestTab) => ApiRequestTab,
): ApiTabsState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === tabId ? update(tab) : tab)),
  };
}

export function emptyDraft(): RequestDraft {
  return {
    auth: defaultAuthConfig(),
    body: "",
    bodyMode: "none",
    collectionId: null,
    envVariables: [],
    multipartParts: [],
    formBody: [],
    headers: [],
    method: "GET",
    name: "",
    parentFolderId: null,
    query: [],
    rawBodyType: "json",
    timeoutMs: null,
    preRequestScript: "",
    postResponseScript: "",
    url: "",
  };
}

function inputToDraft(input: ReturnType<typeof savedRequestToInput>): RequestDraft {
  const query = input.query.length ? input.query : queryFromUrl(input.url);
  const bodyFields = bodyFieldsFromInput(input.bodyKind, input.body);
  return {
    auth: parseAuthConfig(input.authJson),
    ...bodyFields,
    collectionId: input.collectionId ?? null,
    envVariables: [],
    headers: input.headers,
    method: input.method,
    name: input.name ?? "",
    parentFolderId: input.parentFolderId ?? null,
    preRequestScript: input.preRequestScript ?? "",
    postResponseScript: input.postResponseScript ?? "",
    query,
    timeoutMs: input.timeoutMs ?? null,
    url: syncUrlQuery(input.url, query),
  };
}

function historyResponse(history: ApiHistoryDetail): ApiResponse | null {
  if (history.status === null) {
    return null;
  }
  return {
    historyId: history.id,
    status: history.status,
    statusText: "",
    headers: parseKeyValues(history.responseHeadersJson),
    body: history.responseBodyPreview ?? "",
    durationMs: history.durationMs ?? 0,
  };
}

function calendarDayDifference(left: Date, right: Date) {
  const leftDay = new Date(left.getFullYear(), left.getMonth(), left.getDate());
  const rightDay = new Date(right.getFullYear(), right.getMonth(), right.getDate());
  return Math.floor((leftDay.getTime() - rightDay.getTime()) / 86_400_000);
}

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
