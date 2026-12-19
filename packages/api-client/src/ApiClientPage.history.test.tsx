// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import {
  getApiHistoryDetail, listApiHistoryPage, listSavedApiRequests, saveApiRequest, sendApiRequest, updateApiRequest,
  type ApiHistoryDetail, type ApiSavedRequest,
} from "@unfour/command-client";
import { FeedbackProvider, I18nProvider } from "@unfour/ui";
import type { RegisterLeaveGuard } from "@unfour/workspace-core";
import { ApiClientPage } from "./ApiClientPage";
import { resetApiRequestTabStore, useApiRequestTabStore } from "./model/api-request-tab-state";

vi.mock("@unfour/command-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@unfour/command-client")>(),
  listApiCollections: vi.fn().mockResolvedValue([]),
  listApiCollectionFolders: vi.fn().mockResolvedValue([]),
  listSavedApiRequests: vi.fn().mockResolvedValue([]),
  listApiHistoryPage: vi.fn(),
  getApiHistoryDetail: vi.fn(),
  listWorkspaceEnvironments: vi.fn().mockResolvedValue([]),
  getApiRoutes: vi.fn().mockResolvedValue({ request: { mode: "inherit" }, environment: { mode: "direct" }, effective: { mode: "direct" }, environmentId: null }),
  listSshConnections: vi.fn().mockResolvedValue([]),
  listTemporaryRoutes: vi.fn().mockResolvedValue([]),
  sendApiRequest: vi.fn(),
  saveApiRequest: vi.fn(),
  updateApiRequest: vi.fn(),
}));

// Keep real history menus, tabs, request bar, dialogs and state. Skip the editor panes.
vi.mock("./components/ApiRequestEditor", () => ({ ApiRequestEditor: () => null }));
vi.mock("./components/ApiResponseViewer", () => ({ ApiResponseViewer: () => null }));

afterEach(() => {
  cleanup();
  resetApiRequestTabStore();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function openSnapshot(url = "https://example.test/status") {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const snapshot: ApiHistoryDetail = {
    id: "h", workspaceId: "ws-1", name: "Status", method: "GET", url,
    requestHeadersJson: "[]", requestQueryJson: "[]", requestBodyKind: "json", requestBody: null,
    status: 200, durationMs: 12, responseHeadersJson: "[]", responseBodyPreview: "{}",
    createdAt: "2026-06-15T00:00:00Z", updatedAt: "2026-06-15T00:00:00Z",
    deletedAt: null, revision: 1, syncStatus: "local", remoteId: null,
  };
  const { id, workspaceId, name, method, status, durationMs, createdAt, updatedAt } = snapshot;
  vi.mocked(listApiHistoryPage).mockResolvedValue({
    items: [{ id, workspaceId, name, method, url, status, durationMs, createdAt, updatedAt }],
    nextCursor: null,
  });
  vi.mocked(getApiHistoryDetail).mockResolvedValue(snapshot);
  const guards = new Set<Parameters<RegisterLeaveGuard>[0]>();
  const register: RegisterLeaveGuard = (guard) => {
    guards.add(guard);
    return () => guards.delete(guard);
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const workspace = (workspaceId: string) => (
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="en">
        <FeedbackProvider>
          <ApiClientPage openIntent={null} registerLeaveGuard={register} workspaceId={workspaceId} />
        </FeedbackProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
  const page = render(workspace("ws-1"));
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  const entry = await screen.findByText("Status");
  expect(getApiHistoryDetail).not.toHaveBeenCalled();
  fireEvent.contextMenu(entry);
  fireEvent.click(screen.getByRole("menuitem", { name: "Create Request from Snapshot" }));
  const review = await screen.findByRole("checkbox", { name: /Auth, scripts/ });
  return {
    client, review, page, guards, snapshot, workspace,
    items: (reason: "window" | "workspace" | "delete" = "window") => [...guards].flatMap((guard) => guard(reason)),
  };
}

it("does not reopen a late snapshot over a new request, and reports read failures without raw details", async () => {
  const { snapshot } = await openSnapshot();
  fireEvent.click(screen.getByRole("button", { name: "Close Status" }));
  let finish!: (value: ApiHistoryDetail) => void;
  vi.mocked(getApiHistoryDetail).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.contextMenu(screen.getByText("Status"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Create Request from Snapshot" }));
  fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  await act(async () => { finish(snapshot); });
  expect(screen.queryByRole("checkbox", { name: /Auth, scripts/ })).toBeNull();
  expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].activeTabId).toBe("new:2");
  vi.mocked(getApiHistoryDetail).mockRejectedValueOnce(new Error("token=private"));
  fireEvent.click(screen.getByText("Status"));
  expect(await screen.findByText("Failed to load request history.")).toBeVisible();
  expect(screen.queryByText(/token=private/)).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each([{ workspaceId: "ws-2" }, { id: "other" }])("rejects mismatched snapshot details %j", async (mismatch) => {
  const { snapshot } = await openSnapshot();
  fireEvent.click(screen.getByRole("button", { name: "Close Status" }));
  vi.mocked(getApiHistoryDetail).mockResolvedValueOnce({ ...snapshot, ...mismatch });
  fireEvent.click(screen.getByText("Status"));
  expect(await screen.findByText("Failed to load request history.")).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: /Auth, scripts/ })).toBeNull();
  expect(sendApiRequest).not.toHaveBeenCalled();
});

it.each([true, false])("keeps a new request when the first page finishes late (history visible=%s)", async (visible) => {
  const { snapshot } = await openSnapshot();
  fireEvent.click(screen.getByRole("button", { name: "Close Status" }));
  const url = "https://example.test/orders";
  fireEvent.change(screen.getByLabelText("Request URL"), { target: { value: url } });
  let finish!: () => void;
  vi.mocked(listApiHistoryPage)
    .mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ items: [], nextCursor: null });
    }))
    .mockResolvedValueOnce({ items: [{ ...snapshot, id: "order", name: "Orders", url }], nextCursor: null });
  fireEvent.change(screen.getByRole("textbox", { name: "Search request history" }), { target: { value: "order" } });
  await waitFor(() => expect(finish).toBeDefined());
  if (!visible) fireEvent.click(screen.getByRole("button", { name: "Collections" }));
  const skipped = { status: "skipped" as const, console: [], tests: [], durationMs: 0, error: null };
  vi.mocked(sendApiRequest).mockResolvedValueOnce({
    response: { historyId: "order", status: 200, statusText: "OK", headers: [], body: "{}", durationMs: 1 },
    httpError: null, httpErrorCode: null, preRequest: skipped, postResponse: skipped,
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(sendApiRequest).toHaveBeenCalledOnce());
  await act(async () => finish());
  if (!visible) {
    expect(listApiHistoryPage).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "History" }));
  }
  expect(await screen.findByText("Orders")).toBeVisible();
  expect(sendApiRequest).toHaveBeenCalledOnce();
});

it("protects the name of a blank request and never transfers it to another workspace's new:1", async () => {
  const { items, workspace, page } = await openSnapshot();
  page.rerender(workspace("ws-2"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Private title" } });
  const expected = [{ workspaceId: "ws-2", id: "new:1", exclusive: true, busy: false }];
  expect(items("workspace")).toMatchObject(expected);
  expect(items()).toMatchObject(expected);
  expect(JSON.stringify(items())).not.toContain("Private title");
  page.rerender(workspace("ws-1"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(items()).toEqual([]);
  expect(saveApiRequest).not.toHaveBeenCalled();
});

it("retains edits made after Save on close and prevents a second dismissal during the save", async () => {
  const { items, client, snapshot } = await openSnapshot();
  const saved: ApiSavedRequest = {
    id: "req", workspaceId: "ws-1", name: "Health", collectionId: "col", parentFolderId: null, sortOrder: 0,
    method: "GET", url: "https://example.test/", headersJson: "[]", queryJson: "[]",
    body: null, bodyKind: "none", preRequestScript: null, postResponseScript: null,
    scriptSchemaVersion: 1, settingsJson: "{}",
    createdAt: snapshot.createdAt, updatedAt: snapshot.updatedAt, deletedAt: null, revision: 1,
    syncStatus: "local", remoteId: null,
  };
  act(() => {
    client.setQueryData(["api-saved", "ws-1"], [saved]);
    useApiRequestTabStore.getState().openSaved("ws-1", saved);
  });
  const committed = { ...saved, url: "https://example.test/submitted", revision: 2 };
  vi.mocked(listSavedApiRequests).mockResolvedValueOnce([committed]);
  let finish!: (result: ApiSavedRequest) => void;
  vi.mocked(updateApiRequest).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.change(screen.getByLabelText("Request URL"), { target: { value: committed.url } });
  const close = screen.getByRole("button", { name: "Close Health" });
  fireEvent.click(close);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(updateApiRequest).toHaveBeenCalledOnce());
  expect(close).toBeDisabled();
  expect(items()).toMatchObject([{ id: "saved:req", busy: true }]);
  const edited = "https://example.test/still-editing";
  fireEvent.change(screen.getByLabelText("Request URL"), { target: { value: edited } });
  await act(async () => { finish(committed); });
  await waitFor(() => expect(screen.getByLabelText("Request URL")).toHaveValue(edited));
  expect(items()).toMatchObject([{ id: "saved:req", busy: false }]);
  expect(close).toBeEnabled();
});

it("focuses review before naming, blocks shortcut bypass and requires review after editing", async () => {
  const { review, items } = await openSnapshot();
  await waitFor(() => expect(review).toHaveFocus());
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  fireEvent.keyDown(window, { key: "Enter", metaKey: true });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(sendApiRequest).not.toHaveBeenCalled();
  expect(saveApiRequest).not.toHaveBeenCalled();
  expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].tabs[1]?.response?.status).toBe(200);
  expect(items()).toEqual([]);
  fireEvent.click(review);
  expect(items()).toEqual([]);
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Request URL"), { target: { value: "https://example.test/v2" } });
  expect(review).not.toBeChecked();
  fireEvent.keyDown(screen.getByLabelText("Request URL"), { key: "s", metaKey: true });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(review);
  fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByDisplayValue("Status")).toBeInTheDocument();
  vi.mocked(saveApiRequest).mockRejectedValueOnce(new Error("Local failure"));
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await within(dialog).findByText("Local failure")).toBeVisible();
  expect(saveApiRequest).toHaveBeenCalledOnce();
  expect(vi.mocked(saveApiRequest).mock.calls[0][0]).toMatchObject({ name: "Status", url: "https://example.test/v2" });
  expect(vi.mocked(saveApiRequest).mock.calls[0][0]).not.toHaveProperty("historyReviewConfirmed");
  expect(items()).toHaveLength(1);
});

it("invalidates review on environment changes during naming and keeps the entered name", async () => {
  const { review, client } = await openSnapshot();
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.change(dialog.getByRole("textbox", { name: "Name" }), { target: { value: "Review again" } });
  act(() => { client.setQueryData(["workspace-environments", "ws-1"], [{ id: "prod", isActive: true, revision: 1 }]); });
  await waitFor(() => expect(review).not.toBeChecked());
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(review).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].tabs[1].draft.name).toBe("Review again");
  expect(saveApiRequest).not.toHaveBeenCalled();
  expect(sendApiRequest).not.toHaveBeenCalled();
});

it("invalidates a background review when only an active environment variable changes", async () => {
  const { review, client, items } = await openSnapshot();
  const key = ["workspace-environments", "ws-1"];
  const environment = { id: "env", isActive: true, revision: 1 };
  const variables = [{ id: "variable", revision: 1, value: "one" }];
  fireEvent.click(review);
  act(() => { client.setQueryData(key, [{ ...environment, variables }]); });
  await waitFor(() => expect(review).not.toBeChecked());
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("tab", { name: /Untitled Request/ }));
  act(() => { client.setQueryData(key, [{ ...environment, variables: [{ ...variables[0], revision: 2, value: "two" }] }]); });
  await waitFor(() => expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].tabs[1].draft.historyReviewConfirmed).toBe(false));
  expect(items()).toEqual([]);
});

it("allows naming and saving a redacted snapshot only after repair and review", async () => {
  const { review, items, snapshot } = await openSnapshot("https://example.test/?token=%3Credacted%3E");
  await waitFor(() => expect(screen.getByText(/Replace or remove/)).toHaveFocus());
  expect(review).toBeDisabled();
  fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.change(screen.getByLabelText("Request URL"), { target: { value: "https://example.test/" } });
  expect(review).toBeEnabled();
  expect(review).not.toBeChecked();
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const dialog = screen.getByRole("dialog");
  const saved: ApiSavedRequest = {
    id: "req", workspaceId: "ws-1", name: "Repaired", collectionId: "col", parentFolderId: null, sortOrder: 0,
    method: "GET", url: "https://example.test/", headersJson: "[]", queryJson: "[]",
    body: null, bodyKind: "json", preRequestScript: null, postResponseScript: null,
    scriptSchemaVersion: 1, settingsJson: "{}",
    createdAt: snapshot.createdAt, updatedAt: snapshot.updatedAt, deletedAt: null, revision: 1,
    syncStatus: "local", remoteId: null,
  };
  fireEvent.change(within(dialog).getByDisplayValue("Status"), { target: { value: saved.name } });
  expect(saveApiRequest).not.toHaveBeenCalled();
  vi.mocked(saveApiRequest).mockResolvedValueOnce(saved);
  vi.mocked(listSavedApiRequests).mockResolvedValueOnce([saved]);
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(saveApiRequest).toHaveBeenCalledOnce();
  expect(vi.mocked(saveApiRequest).mock.calls[0][0]).toMatchObject({ name: saved.name, url: saved.url, query: [] });
  expect(screen.queryByRole("checkbox", { name: /Auth, scripts/ })).toBeNull();
  expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].activeTabId).toBe("saved:req");
  expect(items()).toEqual([]);
  expect(snapshot.url).toContain("%3Credacted%3E");
  expect(sendApiRequest).not.toHaveBeenCalled();
});

it("closes an untouched snapshot without prompting or blocking window close", async () => {
  const { items } = await openSnapshot();
  expect(items()).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Close Status" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Close Status" })).toBeNull();
});

it("returns a background snapshot to review if save-on-close encounters unreviewed edits", async () => {
  await openSnapshot();
  fireEvent.change(screen.getByLabelText("Request URL"), { target: { value: "https://example.test/v2" } });
  fireEvent.click(screen.getByRole("tab", { name: /Untitled Request/ }));
  fireEvent.click(screen.getByRole("button", { name: "Close Status" }));
  const dialog = screen.getByRole("dialog", { name: "Save changes?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getByRole("checkbox", { name: /Auth, scripts/ })).toHaveFocus());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("Request URL")).toHaveValue("https://example.test/v2");
  expect(saveApiRequest).not.toHaveBeenCalled();
});

it("reports edits in all workspaces on window close and only the affected workspace on deletion", async () => {
  const { guards, items, page } = await openSnapshot();
  const store = useApiRequestTabStore.getState();
  const url = "https://example.test/?token=private";
  act(() => {
    store.updateTabDraft("ws-1", "history:h", { url });
    store.setActiveTab("ws-1", "new:1");
    store.updateTabDraft("ws-2", "new:1", { name: url, url });
    store.startTabSave("ws-2", "new:1");
    store.newRequest("ws-2");
  });
  expect(guards.size).toBe(1);
  expect(items("workspace")).toEqual([]);
  expect(items("delete")).toMatchObject([{ workspaceId: "ws-1" }]);
  const pending = items();
  expect(pending).toMatchObject([{ workspaceId: "ws-1", busy: false }, { workspaceId: "ws-2", busy: true }]);
  expect(JSON.stringify(pending)).not.toContain("private");
  act(() => pending.forEach((item) => item.review?.()));
  expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].activeTabId).toBe("history:h");
  expect(useApiRequestTabStore.getState().byWorkspace["ws-2"].activeTabId).toBe("new:1");
  act(() => {
    store.updateTabDraft("ws-1", "history:h", { url: "https://example.test/status" });
    store.failTabSave("ws-2", "new:1", "Local failure");
  });
  expect(items()).toMatchObject([{ workspaceId: "ws-2", busy: false }]);
  page.unmount();
  expect(guards.size).toBe(0);
});
