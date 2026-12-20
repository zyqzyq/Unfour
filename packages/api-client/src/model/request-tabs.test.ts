import { describe, expect, it } from "vitest";
import type {
  ApiHistoryDetail,
  ApiHistoryItem,
  ApiRequestInput,
  ApiResponse,
  ApiSavedRequest,
  RequestExecutionResult,
} from "@unfour/command-client";
import {
  closeApiTab,
  closeApiTabs,
  completeTabSave,
  completeTabSend,
  createNewRequestTab,
  deriveTabResponseState,
  requestTabNeedsCloseConfirmation,
  emptyApiTabsState,
  failTabSave,
  failTabSend,
  getTabSaveState,
  groupApiHistory,
  methodBadgeLabel,
  methodToneClass,
  openHistoryRequest,
  openSavedRequest,
  reconcileSavedRequests,
  reloadSavedRequest,
  requestConfigTabs,
  requestTabTitle,
  requestTabVisualState,
  setApiSplitDirection,
  startTabCancel,
  startTabSave,
  startTabSend,
  updateTabDraft,
} from "./request-tabs";

describe("API request tab state", () => {
  it("protects an inline name edit even before it is committed to the draft", () => {
    const saved = savedRequest("req-1");
    const opened = openSavedRequest(emptyApiTabsState("ws-1"), saved);
    opened.tabs[0].nameEditing = true;
    const next = reconcileSavedRequests(opened, [{ ...saved, name: "External", revision: saved.revision + 1 }]);
    expect(next.tabs[0]).toMatchObject({ externalChange: "updated", draft: { name: saved.name }, savedRevision: saved.revision });
  });
  it("keeps script history through first save and rename, but resets it on replacement and reload", () => {
    const saved = savedRequest("req-1");
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const id = opened.tabs[0].editorId;
    const first = completeTabSave(startTabSave(opened, "new:1"), "new:1", saved);
    const renamed = reconcileSavedRequests(first, [{ ...saved, revision: 2, name: "Renamed" }]);
    expect(renamed.tabs[0].editorId).toBe(id);
    const updated = { ...saved, revision: 3, preRequestScript: "const updated = 1" };
    const replaced = reconcileSavedRequests(renamed, [updated]);
    expect(replaced.tabs[0].editorId).not.toBe(id);
    const reloaded = reloadSavedRequest(replaced, "saved:req-1", updated);
    expect(reloaded.tabs[0].editorId).not.toBe(replaced.tabs[0].editorId);
  });

  it("preserves dirty drafts and execution results, flags changes, and reloads only on request", () => {
    const saved = savedRequest("req-1");
    const opened = openSavedRequest(emptyApiTabsState("ws-1"), saved);
    const dirty = updateTabDraft(opened, "saved:req-1", { body: "local draft" });
    const latest = { ...saved, revision: saved.revision + 1, url: "https://external.test" };
    const changed = reconcileSavedRequests(dirty, [latest]);
    expect(changed.tabs[0]).toMatchObject({ externalChange: "updated", savedRevision: saved.revision, draft: { body: "local draft", url: saved.url } });
    const deleted = reconcileSavedRequests(changed, []);
    expect(deleted.tabs[0]).toMatchObject({ externalChange: "deleted", draft: { body: "local draft" } });
    const reloaded = reloadSavedRequest(changed, "saved:req-1", latest);
    expect(reloaded.tabs[0].draft.url).toBe(latest.url);
    expect(reloaded.tabs[0].externalChange).toBeUndefined();
    expect(getTabSaveState(reloaded.tabs[0])).toBe("saved");
  });

  it("reconciles all clean saved tabs without touching unsaved tabs or an in-flight save", () => {
    const saved = savedRequest("req-1");
    let state = openSavedRequest(emptyApiTabsState("ws-1"), saved);
    state = createNewRequestTab(state, "new:1");
    const latest = { ...saved, revision: saved.revision + 1, name: "External rename" };
    const refreshed = reconcileSavedRequests(state, [latest]);
    expect(refreshed.tabs[0].draft.name).toBe("External rename");
    expect(refreshed.tabs[1]).toBe(state.tabs[1]);
    expect(reconcileSavedRequests(startTabSave(state, "saved:req-1"), [latest]).tabs[0].draft.name).toBe(saved.name);
  });

  it("refreshes an unchanged open saved request when reopened after an external edit", () => {
    const saved = savedRequest("req-1");
    const opened = openSavedRequest(emptyApiTabsState("ws-1"), saved);
    const refreshed = openSavedRequest(opened, { ...saved, revision: saved.revision + 1, url: "https://external.test" });
    expect(refreshed.tabs[0].draft.url).toBe("https://external.test");
    expect(getTabSaveState(refreshed.tabs[0])).toBe("saved");
  });

  it("preserves edits made during save and keeps them dirty", () => {
    const saved = savedRequest("req-1");
    let state = openSavedRequest(emptyApiTabsState("ws-1"), saved);
    state = startTabSave(state, "saved:req-1");
    state = updateTabDraft(state, "saved:req-1", {
      url: "https://new-edit.test",
      body: "new body",
      collectionId: "col-edited",
    });
    state = completeTabSave(state, "saved:req-1", {
      ...saved,
      collectionId: "col-from-server",
      parentFolderId: "folder-from-server",
    });
    expect(state.tabs[0].draft.url).toBe("https://new-edit.test");
    expect(state.tabs[0].draft.body).toBe("new body");
    expect(state.tabs[0].draft.collectionId).toBe("col-edited");
    expect(state.tabs[0].draft.parentFolderId).toBe("folder-from-server");
    expect(getTabSaveState(state.tabs[0])).toBe("dirty");
    expect(requestTabNeedsCloseConfirmation(state.tabs[0])).toBe(true);
  });
  it("provides request config tabs in workbench order", () => {
    expect(requestConfigTabs.map((tab) => tab.id)).toEqual([
      "query",
      "auth",
      "headers",
      "body",
      "scripts",
      "settings",
    ]);
    expect(requestConfigTabs.map((tab) => tab.labelKey)).toEqual([
      "api.request.tabs.params",
      "api.request.tabs.auth",
      "api.request.tabs.headers",
      "api.request.tabs.body",
      "api.request.tabs.scripts",
      "api.request.tabs.settings",
    ]);
  });

  it("derives stable method badge labels and tones", () => {
    expect(methodBadgeLabel("DELETE")).toBe("DEL");
    expect(methodBadgeLabel("patch")).toBe("PATCH");
    expect(methodToneClass("POST")).toContain("success");
    expect(methodToneClass("GET")).toContain("info");
  });

  it("tracks cancelling and cancelled execution states by stable error code", () => {
    let state = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    state = startTabSend(state, "new:1", requestInput(), "execution-1");
    state = startTabCancel(state, "new:1");
    expect(deriveTabResponseState(state.tabs[0])).toBe("cancelling");

    state = failTabSend(state, "new:1", "localized text", "API_CANCELLED");
    expect(deriveTabResponseState(state.tabs[0])).toBe("cancelled");
    expect(state.tabs[0].executionId).toBeNull();
  });

  it("opens or activates one tab per saved request", () => {
    const first = openSavedRequest(emptyApiTabsState("ws-1"), savedRequest("req-1"));
    const second = openSavedRequest(first, savedRequest("req-1"));

    expect(second.tabs).toHaveLength(1);
    expect(second.activeTabId).toBe("saved:req-1");
  });

  it("hydrates auth config from a saved request", () => {
    const state = openSavedRequest(
      emptyApiTabsState("ws-1"),
      savedRequestWithAuth("req-auth"),
    );

    expect(state.tabs[0].draft.auth).toEqual({
      type: "bearer",
      token: "{{api_token}}",
    });
    expect(getTabSaveState(state.tabs[0])).toBe("saved");
  });

  it("closes a blank new request without confirmation", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    expect(requestTabNeedsCloseConfirmation(opened.tabs[0])).toBe(false);
    expect(getTabSaveState(opened.tabs[0])).toBe("unsaved");
  });

  it("does not treat default method or body mode as a user edit", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const defaultsOnly = updateTabDraft(opened, "new:1", {
      method: "GET",
      bodyMode: "none",
    });
    expect(requestTabNeedsCloseConfirmation(defaultsOnly.tabs[0])).toBe(false);
  });

  it("asks to save a new request after the user edits it", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const edited = updateTabDraft(opened, "new:1", { url: "https://api.test" });
    expect(requestTabNeedsCloseConfirmation(edited.tabs[0])).toBe(true);
  });

  it("keeps saved-request close confirmation on the baseline", () => {
    const opened = openSavedRequest(emptyApiTabsState("ws-1"), savedRequest("req-1"));
    expect(requestTabNeedsCloseConfirmation(opened.tabs[0])).toBe(false);
    const dirty = updateTabDraft(opened, "saved:req-1", {
      url: "https://changed.test",
    });
    expect(requestTabNeedsCloseConfirmation(dirty.tabs[0])).toBe(true);
  });

  it("creates independent new request tabs", () => {
    const first = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const second = createNewRequestTab(first, "new:2");
    const changed = updateTabDraft(second, "new:1", { url: "https://one.test" });

    expect(changed.tabs).toHaveLength(2);
    expect(changed.tabs.find((tab) => tab.id === "new:1")?.draft.url).toBe(
      "https://one.test",
    );
    expect(changed.tabs.find((tab) => tab.id === "new:2")?.draft.url).toBe("");
  });

  it("marks saved requests dirty using a normalized baseline", () => {
    const state = openSavedRequest(emptyApiTabsState("ws-1"), savedRequest("req-1"));
    const dirty = updateTabDraft(state, "saved:req-1", {
      headers: [{ enabled: true, key: "Accept", value: "application/json" }],
    });
    const restored = updateTabDraft(dirty, "saved:req-1", { headers: [] });

    expect(getTabSaveState(dirty.tabs[0])).toBe("dirty");
    expect(getTabSaveState(restored.tabs[0])).toBe("saved");
  });

  it("opens history as an unsaved unique tab", () => {
    const first = openHistoryRequest(
      emptyApiTabsState("ws-1"),
      historyDetail("history-1"),
    );
    const second = openHistoryRequest(first, historyDetail("history-1"));

    expect(second.tabs).toHaveLength(1);
    expect(second.activeTabId).toBe("history:history-1");
    expect(getTabSaveState(second.tabs[0])).toBe("unsaved");
    expect(second.tabs[0].lastRequest?.url).toBe("https://history.test");
  });

  it("protects only outstanding snapshot edits and preserves the baseline when reopened", () => {
    const history = historyDetail("h");
    const opened = openHistoryRequest(emptyApiTabsState("ws-1"), history);
    const reviewed = updateTabDraft(opened, "history:h", { historyReviewConfirmed: true });
    expect(requestTabNeedsCloseConfirmation(opened.tabs[0])).toBe(false);
    expect(requestTabNeedsCloseConfirmation(reviewed.tabs[0])).toBe(false);
    expect(requestTabNeedsCloseConfirmation(startTabSave(reviewed, "history:h").tabs[0])).toBe(true);
    const edited = updateTabDraft(reviewed, "history:h", { url: "https://changed.test" });
    const reopened = openHistoryRequest(edited, history);
    expect(getTabSaveState(reopened.tabs[0])).toBe("dirty");
    expect(requestTabNeedsCloseConfirmation(reopened.tabs[0])).toBe(true);
    expect(reopened.tabs[0].draft.historyReviewConfirmed).toBe(false);
    const reverted = updateTabDraft(reopened, "history:h", { url: history.url });
    expect(requestTabNeedsCloseConfirmation(reverted.tabs[0])).toBe(false);
    expect(reverted.tabs[0].draft.historyReviewConfirmed).toBe(false);
    expect(reverted.tabs[0].lastRequest).toEqual(opened.tabs[0].lastRequest);
    expect(reverted.tabs[0].response).toEqual(opened.tabs[0].response);
  });

  it("binds review to the request fields while allowing naming and terminal confirmation", () => {
    const opened = openHistoryRequest(emptyApiTabsState("ws-1"), historyDetail("h"));
    const reviewed = updateTabDraft(opened, "history:h", { historyReviewConfirmed: true });
    const named = updateTabDraft(reviewed, "history:h", { name: "Health", collectionId: "col", parentFolderId: "folder" });
    expect(named.tabs[0].draft.historyReviewConfirmed).toBe(true);
    expect(requestTabNeedsCloseConfirmation(named.tabs[0])).toBe(true);
    expect(updateTabDraft(named, "history:h", { terminalConfirmed: true }).tabs[0].draft.historyReviewConfirmed).toBe(true);
    for (const patch of [
      { method: "POST" },
      { headers: [{ enabled: false, key: "Authorization", value: "<redacted>" }], historyReviewConfirmed: true },
      { query: [{ enabled: true, key: "page", value: "1" }] },
      { auth: { type: "bearer" as const, token: "{{key}}" } },
      { body: "{}" },
      { preRequestScript: "console.log('before')" },
      { temporaryHandle: "next" },
    ]) {
      expect(updateTabDraft(reviewed, "history:h", patch).tabs[0].draft.historyReviewConfirmed).toBe(false);
    }
  });

  it("keeps an unnamed history replay unnamed instead of deriving a URL title", () => {
    const opened = openHistoryRequest(
      emptyApiTabsState("ws-1"),
      historyDetail("history-unnamed", { name: null }),
    );

    expect(opened.tabs[0].draft.name).toBe("");
    expect(opened.tabs[0].lastRequest).not.toHaveProperty("authJson");
    expect(requestTabTitle(opened.tabs[0])).toBe("Untitled Request");
  });

  it("keeps persistence state unchanged while sending", () => {
    const opened = openSavedRequest(emptyApiTabsState("ws-1"), savedRequest("req-1"));
    const dirty = updateTabDraft(opened, "saved:req-1", {
      url: "https://changed.test",
    });
    const sending = startTabSend(dirty, "saved:req-1");
    const completed = completeTabSend(sending, "saved:req-1", execution());

    expect(sending.tabs[0].sending).toBe(true);
    expect(getTabSaveState(completed.tabs[0])).toBe("dirty");
    expect(completed.tabs[0].response?.status).toBe(200);
  });

  it("protects an in-flight snapshot even when a save replaces its tab ID", () => {
    const opened = openHistoryRequest(emptyApiTabsState("ws-1"), historyDetail("h"));
    const sending = startTabSend(opened, "history:h", null, "execution");
    expect(closeApiTab(sending, "history:h")).toBe(sending);
    const saved = completeTabSave(startTabSave(sending, "history:h"), "history:h", savedRequest("req-1"));
    const stopping = startTabCancel(saved, "saved:req-1");
    expect(closeApiTabs(stopping, ["saved:req-1"])).toBe(stopping);
    expect(stopping.tabs[0].executionId).toBe("execution");
    const completed = completeTabSend(stopping, "saved:req-1", execution());
    expect(closeApiTab(completed, "saved:req-1").tabs).toEqual([]);
  });

  it("updates the addressed tab after an async send completes", () => {
    const first = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const second = createNewRequestTab(first, "new:2");
    const completed = completeTabSend(
      startTabSend(second, "new:1"),
      "new:1",
      execution(),
    );

    expect(completed.activeTabId).toBe("new:2");
    expect(completed.tabs.find((tab) => tab.id === "new:1")?.response?.status).toBe(200);
    expect(completed.tabs.find((tab) => tab.id === "new:2")?.response).toBeNull();
  });

  it("uses only the sanitized backend snapshot, never the unresolved draft", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const input = requestInput();
    const sending = startTabSend(opened, "new:1", input);
    const result = execution();
    const snapshot = { method: "POST", url: "https://resolved.test/?page=2", query: [{ key: "page", value: "2", enabled: true }], headers: [{ key: "authorization", value: "<redacted>", enabled: true }], body: null, bodyKind: "none" };
    result.response!.requestSnapshot = snapshot;
    const completed = completeTabSend(sending, "new:1", result);

    expect(sending.tabs[0].lastRequest).toBeNull();
    expect(completed.tabs[0].lastRequest).toEqual(snapshot);
    expect(completeTabSend(sending, "new:1", execution()).tabs[0].lastRequest).toBeNull();
  });

  it("updates the saved baseline only after successful save", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const saving = startTabSave(opened, "new:1");
    const saved = completeTabSave(saving, "new:1", savedRequest("req-1"));

    expect(saving.tabs[0].saving).toBe(true);
    expect(saved.tabs[0].id).toBe("saved:req-1");
    expect(saved.tabs[0].savedRequestId).toBe("req-1");
    expect(getTabSaveState(saved.tabs[0])).toBe("saved");
  });

  it("retains unsaved or dirty state after failed save", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const failed = failTabSave(startTabSave(opened, "new:1"), "new:1", "Nope");

    expect(failed.tabs[0].saving).toBe(false);
    expect(failed.tabs[0].saveError).toBe("Nope");
    expect(getTabSaveState(failed.tabs[0])).toBe("unsaved");
  });

  it("switches workspace split direction without changing tab state", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const horizontal = setApiSplitDirection(opened, "horizontal");

    expect(horizontal.splitDirection).toBe("horizontal");
    expect(horizontal.tabs).toEqual(opened.tabs);
  });

  it("selects the nearest remaining tab after closing the active tab", () => {
    const first = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const second = createNewRequestTab(first, "new:2");
    const third = createNewRequestTab(second, "new:3");
    const closed = closeApiTab(third, "new:2");

    expect(closed.activeTabId).toBe("new:3");
    expect(closed.tabs.map((tab) => tab.id)).toEqual(["new:1", "new:3"]);
  });

  it("closes multiple tabs and keeps the active tab when it remains open", () => {
    const first = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const second = createNewRequestTab(first, "new:2");
    const third = createNewRequestTab(second, "new:3");
    const closed = closeApiTabs(third, ["new:1", "new:2"]);

    expect(closed.activeTabId).toBe("new:3");
    expect(closed.tabs.map((tab) => tab.id)).toEqual(["new:3"]);
  });

  it("selects the nearest remaining tab after closing multiple tabs including active", () => {
    const first = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const second = createNewRequestTab(first, "new:2");
    const third = createNewRequestTab(second, "new:3");
    const closed = closeApiTabs(third, ["new:2", "new:3"]);

    expect(closed.activeTabId).toBe("new:1");
    expect(closed.tabs.map((tab) => tab.id)).toEqual(["new:1"]);
  });

  it("derives tab title and visual state independently", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const renamed = updateTabDraft(opened, "new:1", { name: "Create user" });
    const sending = startTabSend(renamed, "new:1");
    const failed = failTabSend(sending, "new:1", "Network unavailable");

    expect(requestTabTitle(opened.tabs[0])).toBe("Untitled Request");
    expect(requestTabTitle(renamed.tabs[0])).toBe("Create user");
    expect(requestTabVisualState(sending.tabs[0])).toBe("sending");
    expect(requestTabVisualState(failed.tabs[0])).toBe("failed");
  });

  it("derives response states including empty success and timeout", () => {
    const opened = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1");
    const sending = startTabSend(opened, "new:1");
    const empty = completeTabSend(
      sending,
      "new:1",
      execution({ ...response(), body: "" }),
    );
    const timeout = failTabSend(sending, "new:1", "Request timed out");

    expect(deriveTabResponseState(opened.tabs[0])).toBe("idle");
    expect(deriveTabResponseState(sending.tabs[0])).toBe("sending");
    expect(deriveTabResponseState(empty.tabs[0])).toBe("empty");
    expect(deriveTabResponseState(timeout.tabs[0])).toBe("timeout");
  });
});

it.each([
  ["NETWORK failure", "network"], ["Connection refused", "network"], ["DNS failure", "network"],
  ["Failed to fetch", "network"], ["Connection timed out", "timeout"], ["Invalid request", "failed"],
])("classifies send failure %s as %s", (sendError, expected) => {
  const tab = createNewRequestTab(emptyApiTabsState("ws-1"), "new:1").tabs[0];
  expect(deriveTabResponseState({ ...tab, sendError })).toBe(expected);
});

describe("API history grouping", () => {
  it("groups recent history into stable date buckets", () => {
    const now = new Date("2026-06-15T12:00:00+08:00");
    const groups = groupApiHistory(
      [
        historyItem("today", "2026-06-15T08:00:00+08:00"),
        historyItem("yesterday", "2026-06-14T08:00:00+08:00"),
        historyItem("recent", "2026-06-10T08:00:00+08:00"),
        historyItem("older", "2026-05-01T08:00:00+08:00"),
      ],
      now,
    );

    expect(groups.map((group) => group.label)).toEqual([
      "Today",
      "Yesterday",
      "Previous 7 Days",
      "2026-05-01",
    ]);
    expect(groups[0].id).toBe("history:today");
  });
});

function savedRequest(id: string): ApiSavedRequest {
  return {
    id,
    workspaceId: "ws-1",
    name: "Health check",
    collectionId: "col-1",
    parentFolderId: "folder-1",
    sortOrder: 0,
    method: "GET",
    url: "https://example.test",
    headersJson: "[]",
    queryJson: "[]",
    body: null,
    bodyKind: "json",
    preRequestScript: "console.log('before')",
    postResponseScript: "pm.test('ok', () => {})",
    scriptSchemaVersion: 1,
    settingsJson: JSON.stringify({ timeoutMs: null }),
    createdAt: "2026-06-15T00:00:00Z",
    updatedAt: "2026-06-15T00:00:00Z",
    deletedAt: null,
    revision: 1,
    syncStatus: "local",
    remoteId: null,
  };
}

function savedRequestWithAuth(id: string): ApiSavedRequest & { authJson: string } {
  return {
    ...savedRequest(id),
    authJson: JSON.stringify({ type: "bearer", token: "{{api_token}}" }),
  };
}

function historyDetail(
  id: string,
  overrides: Partial<ApiHistoryDetail> = {},
): ApiHistoryDetail {
  return {
    id,
    workspaceId: "ws-1",
    name: "History request",
    method: "GET",
    url: "https://history.test",
    requestHeadersJson: "[]",
    requestQueryJson: "[]",
    requestBodyKind: "json",
    requestBody: null,
    status: 200,
    durationMs: 12,
    responseHeadersJson: "[]",
    responseBodyPreview: "{}",
    createdAt: "2026-06-15T00:00:00Z",
    updatedAt: "2026-06-15T00:00:00Z",
    deletedAt: null,
    revision: 1,
    syncStatus: "local",
    remoteId: null,
    ...overrides,
  };
}

function response(): ApiResponse {
  return {
    historyId: "history-1",
    status: 200,
    statusText: "OK",
    headers: [],
    body: "{}",
    durationMs: 12,
  };
}

function execution(responseValue: ApiResponse = response()): RequestExecutionResult {
  return {
    response: responseValue,
    httpError: null,
    httpErrorCode: null,
    preRequest: {
      status: "success",
      durationMs: 1,
      console: [],
      tests: [],
      error: null,
    },
    postResponse: {
      status: "success",
      durationMs: 2,
      console: [],
      tests: [],
      error: null,
    },
  };
}

function requestInput(): ApiRequestInput {
  return {
    workspaceId: "ws-1",
    name: "Snapshot",
    parentFolderId: null,
    collectionId: null,
    method: "POST",
    url: "https://example.test/users",
    headers: [{ enabled: true, key: "Content-Type", value: "application/json" }],
    query: [{ enabled: true, key: "page", value: "1" }],
    body: '{"name":"Ada"}',
    bodyKind: "json",
    timeoutMs: 60_000,
  };
}

function historyItem(id: string, createdAt: string): ApiHistoryItem {
  return {
    id,
    workspaceId: "ws-1",
    name: id,
    method: "GET",
    url: `https://${id}.test`,
    status: 200,
    durationMs: 12,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
    revision: 1,
    syncStatus: "local",
    remoteId: null,
  };
}


describe("multipart saved and history reopen", () => {
  const definition = JSON.stringify([{ id: "file-1", enabled: true, key: "avatar", type: "file", fileName: "avatar.png" }]);
  it("retains current tab binding after save but clears it on reopen", () => {
    let state = createNewRequestTab(emptyApiTabsState("ws-1"), "new:multipart");
    state = updateTabDraft(state, "new:multipart", { bodyMode: "multipart", multipartParts: [{ id: "file-1", enabled: true, key: "avatar", type: "file", fileName: "avatar.png", filePath: "C:/private/avatar.png" }] });
    const saved = { ...savedRequest("multipart"), bodyKind: "multipart-form-data", body: definition };
    state = completeTabSave(state, "new:multipart", saved);
    expect(state.tabs[0].draft.multipartParts[0]).toMatchObject({ filePath: "C:/private/avatar.png" });
    expect(state.tabs[0].baseline).not.toContain("filePath");
    expect(openSavedRequest(emptyApiTabsState("ws-1"), saved).tabs[0].draft.multipartParts[0]).toMatchObject({ filePath: null, fileName: "avatar.png" });
  });
});

it("combines legacy URL query and extra query rows without replaying them twice", () => {
  const opened = openHistoryRequest(emptyApiTabsState("ws-1"), historyDetail("legacy", {
    url: "https://history.test/items?inline=one",
    requestQueryJson: JSON.stringify([{ key: "page", value: "2", enabled: true }]),
  }));
  expect(opened.tabs[0].lastRequest?.url).toBe("https://history.test/items?inline=one&page=2");
  expect(opened.tabs[0].draft.query).toHaveLength(2);
  expect(opened.tabs[0].draft.historyReviewConfirmed).toBeUndefined();
  expect(opened.tabs[0].draft.auth).toEqual({ type: "none" });
  expect(opened.tabs[0].draft.preRequestScript).toBe("");
});
