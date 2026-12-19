// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import {
  cancelApiRequest, createApiCollection, createApiCollectionFolder, getApiHistoryDetail, getApiRoutes,
  listApiCollectionFolders, listApiHistoryPage, listSavedApiRequests, listWorkspaceEnvironments, listWorkspaceVariables,
  saveApiRequest, sendApiRequest, updateApiRequest,
  type ApiCollectionFolder, type ApiHistoryDetail, type ApiSavedRequest, type RequestExecutionResult,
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
  cancelApiRequest: vi.fn(),
  createApiCollection: vi.fn(),
  createApiCollectionFolder: vi.fn(),
  listWorkspaceVariables: vi.fn().mockResolvedValue([]),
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

async function openSnapshot(url = "https://example.test/status", verb = "GET") {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const snapshot: ApiHistoryDetail = {
    id: "h", workspaceId: "ws-1", name: "Status", method: verb, url,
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

it("keeps an uncommitted inline name when an older history read finishes", async () => {
  const { snapshot } = await openSnapshot();
  fireEvent.click(screen.getByRole("button", { name: "Close Status" }));
  let finish!: (detail: ApiHistoryDetail) => void;
  vi.mocked(getApiHistoryDetail).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(screen.getByText("Status"));
  fireEvent.click(screen.getByRole("button", { name: "Edit name" }));
  const name = screen.getByRole("textbox", { name: "Request name" });
  fireEvent.change(name, { target: { value: "Pending name" } });
  await act(async () => { finish(snapshot); });
  expect(name).toHaveFocus();
  expect(name).toHaveValue("Pending name");
  fireEvent.keyDown(name, { key: "Enter" });
  const state = useApiRequestTabStore.getState().byWorkspace["ws-1"];
  expect(state.tabs).toMatchObject([{ id: "new:1", draft: { name: "Pending name" } }]);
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

it.each(["import", "paste"])("preserves a cURL %s when an older history read finishes", async (action) => {
  const { snapshot } = await openSnapshot();
  fireEvent.click(screen.getByRole("button", { name: "Close Status" }));
  let finish!: (detail: ApiHistoryDetail) => void;
  vi.mocked(getApiHistoryDetail).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.contextMenu(screen.getByText("Status"));
  fireEvent.click(screen.getByRole("menuitem", { name: "Create Request from Snapshot" }));
  const url = "https://example.test/imported";
  const command = "curl " + url;
  if (action === "import") {
    fireEvent.click(screen.getByRole("button", { name: "Import cURL" }));
    fireEvent.change(screen.getByLabelText("cURL command"), { target: { value: command } });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Create request" }));
  } else {
    fireEvent.paste(screen.getByLabelText("Request URL"), { clipboardData: { getData: () => command } });
    fireEvent.click(screen.getByRole("button", { name: "Apply to this request" }));
  }
  await act(async () => { finish(snapshot); });
  expect(screen.getByLabelText("Request URL")).toHaveValue(url);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: "Close Status" })).toBeNull();
  expect(saveApiRequest).not.toHaveBeenCalled();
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

const collection = { id: "second", workspaceId: "ws-1", name: "Second", sortOrder: 1, createdAt: "", updatedAt: "", description: null };
const parent: ApiCollectionFolder = {
  ...collection, collectionId: collection.id, id: "folder", name: "Nested", parentFolderId: null, deletedAt: null,
};

it.each([true, false])("keeps pending names and the chosen save location after a new review (new collection=%s)", async (creating) => {
  const { client, review } = await openSnapshot();
  act(() => {
    client.setQueryData(["api-collections", "ws-1"], [{ ...collection, id: "first", name: "First", sortOrder: 0 }, collection]);
    client.setQueryData(["api-collection-folders", "ws-1"], [parent]);
  });
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(await dialog.findByText("Nested"));
  fireEvent.change(dialog.getByPlaceholderText("Subfolder name"), { target: { value: "Workspace notes" } });
  if (creating) {
    fireEvent.click(dialog.getByRole("button", { name: "+ New collection" }));
    fireEvent.change(dialog.getByPlaceholderText("Collection name"), { target: { value: "New group" } });
  }
  act(() => { client.setQueryData(["workspace-variables", "ws-1"], [{ id: "v", revision: 1 }]); });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(createApiCollection).not.toHaveBeenCalled();
  expect(createApiCollectionFolder).not.toHaveBeenCalled();
  expect(saveApiRequest).not.toHaveBeenCalled();
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const reopened = within(screen.getByRole("dialog"));
  if (creating) {
    expect(reopened.getByPlaceholderText("Collection name")).toHaveValue("New group");
    fireEvent.click(reopened.getByRole("button", { name: "+ New collection" }));
  } else {
    expect(reopened.getByText("Nested").closest("[role=treeitem]")).toHaveAttribute("aria-selected", "true");
  }
  expect(reopened.getByPlaceholderText("Subfolder name")).toHaveValue("Workspace notes");
});

it("resumes from a folder already created when review expires in flight, without creating it twice", async () => {
  const { client, review } = await openSnapshot();
  act(() => { client.setQueryData(["api-collections", "ws-1"], [collection]); });
  let finish!: (folder: ApiCollectionFolder) => void;
  vi.mocked(createApiCollectionFolder).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  vi.mocked(listApiCollectionFolders).mockResolvedValueOnce([parent]);
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const dialog = within(screen.getByRole("dialog"));
  await dialog.findByText("Second");
  fireEvent.change(dialog.getByPlaceholderText("Subfolder name"), { target: { value: parent.name } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(createApiCollectionFolder).toHaveBeenCalledOnce());
  await act(async () => {
    client.setQueryData(["workspace-variables", "ws-1"], [{ id: "v", revision: 2 }]);
    finish(parent);
  });
  await waitFor(() => expect(review).toHaveFocus());
  expect(saveApiRequest).not.toHaveBeenCalled();
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const reopened = within(screen.getByRole("dialog"));
  expect(reopened.getByText("Nested").closest("[role=treeitem]")).toHaveAttribute("aria-selected", "true");
  expect(reopened.getByPlaceholderText("Subfolder name")).toHaveValue("");
  vi.mocked(saveApiRequest).mockRejectedValueOnce(new Error("local failure"));
  fireEvent.click(reopened.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(saveApiRequest).toHaveBeenCalledOnce());
  expect(vi.mocked(saveApiRequest).mock.calls[0][0]).toMatchObject({ collectionId: collection.id, parentFolderId: parent.id });
  expect(createApiCollectionFolder).toHaveBeenCalledOnce();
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

it("invalidates live reviews synchronously for variable and effective route changes only in this workspace", async () => {
  const { review, client } = await openSnapshot("https://{{host}}/status");
  const variables = [{ id: "v", revision: 1, key: "host", value: "private.test" }];
  const routeKey = ["api-routes", "ws-1", null, null];
  const ssh = { mode: "ssh", sshConnectionId: "jump" };
  const route = { request: { mode: "inherit" }, environmentId: null, effective: ssh, environment: ssh };
  const tab = () => useApiRequestTabStore.getState().byWorkspace["ws-1"].tabs[1];
  fireEvent.click(review);
  act(() => { client.setQueryData(["workspace-variables", "other"], variables); });
  expect(review).toBeChecked();
  act(() => {
    client.setQueryData(["workspace-variables", "ws-1"], variables);
    fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
  });
  expect(review).not.toBeChecked();
  expect(sendApiRequest).not.toHaveBeenCalled();
  expect(JSON.stringify(tab())).not.toContain("private.test");
  fireEvent.click(review);
  act(() => { client.setQueryData(["workspace-variables", "ws-1"], variables.map((v) => ({ ...v }))); });
  expect(review).toBeChecked();
  fireEvent.click(screen.getByRole("tab", { name: /Untitled Request/ }));
  act(() => { client.setQueryData(routeKey, route); });
  expect(tab().draft.historyReviewConfirmed).toBe(false);
  act(() => { client.setQueryData(["ssh-connections", "ws-1"], [{ id: "jump", revision: 1 }]); });
  fireEvent.click(screen.getByRole("tab", { name: /Status/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Auth, scripts/ }));
  act(() => { client.setQueryData(["ssh-connections", "ws-1"], [{ id: "jump", revision: 2 }]); });
  expect(tab().draft.historyReviewConfirmed).toBe(false);
  expect(saveApiRequest).not.toHaveBeenCalled();
});

it("pins only revisions on send, then clears review if the backend observes a newer target", async () => {
  const { review, client } = await openSnapshot("https://{{host}}/status");
  act(() => {
    client.setQueryData(["workspace-variables", "ws-1"], [{ id: "v", revision: 7, key: "host", value: "private.test" }]);
  });
  vi.mocked(sendApiRequest).mockRejectedValueOnce({ code: "ROW_CONFLICT", message: "private.test" });
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Send New Request" }));
  await waitFor(() => expect(review).not.toBeChecked());
  expect(sendApiRequest).toHaveBeenCalledTimes(1);
  const [, input, routing] = vi.mocked(sendApiRequest).mock.calls[0];
  expect(routing?.expectedVariables).toEqual({ workspace: { v: 7 }, environment: {} });
  expect(JSON.stringify({ input, routing })).not.toContain("private.test");
  expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].tabs[1].sendError).toMatch(/Variables changed/);
  expect(listWorkspaceVariables).toHaveBeenCalledTimes(2);
});

it("refreshes the owning environment after a script can commit even when HTTP fails", async () => {
  const row = { workspaceId: "ws-1", revision: 1, createdAt: "", updatedAt: "", deletedAt: null, sortOrder: 0 };
  const env = { ...row, id: "env", name: "Dev", isActive: true, variables: [] };
  const key = ["workspace-environments", "ws-1"];
  vi.mocked(listWorkspaceEnvironments).mockResolvedValueOnce([env]);
  vi.mocked(getApiRoutes).mockResolvedValueOnce({ request: { mode: "inherit" }, environment: { mode: "direct" }, effective: { mode: "direct" }, environmentId: env.id });
  const { review, client } = await openSnapshot();
  act(() => {
    useApiRequestTabStore.getState().updateTabDraft("ws-1", "history:h", { preRequestScript: 'pm.environment.set("host", "new")' });
  });
  const changed = { ...env, variables: [{ ...row, id: "v", environmentId: env.id, key: "host", value: "new",
    isEnabled: true, isSecret: false, description: null }] };
  vi.mocked(listWorkspaceEnvironments).mockResolvedValueOnce([changed]);
  const phase = { status: "skipped" as const, console: [], tests: [], durationMs: 0, error: null };
  vi.mocked(sendApiRequest).mockResolvedValueOnce({ response: null, httpError: "network", httpErrorCode: "API_NETWORK",
    preRequest: { ...phase, status: "success" }, postResponse: phase });
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Send New Request" }));
  await waitFor(() => expect(sendApiRequest).toHaveBeenCalledOnce());
  await waitFor(() => expect(client.getQueryData(key)).toEqual([changed]));
  expect(review).not.toBeChecked();
});

it("keeps Stop and the response reachable across single and batch close while sending or stopping", async () => {
  const { review, items } = await openSnapshot();
  let finish!: (execution: RequestExecutionResult) => void;
  vi.mocked(sendApiRequest).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  vi.mocked(cancelApiRequest).mockResolvedValueOnce(true);
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Send New Request" }));
  await waitFor(() => expect(sendApiRequest).toHaveBeenCalledOnce());
  expect(items("workspace")).toEqual([]);
  expect(items()).toMatchObject([{ id: "history:h", label: expect.stringContaining("running"), running: true }]);
  expect(screen.getByRole("button", { name: "Close Status" })).toBeDisabled();
  fireEvent.contextMenu(screen.getByRole("tab", { name: /Status/ }));
  expect(screen.getByRole("menuitem", { name: "Close" })).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("menuitem", { name: "Close All" }));
  expect(screen.getAllByRole("tab")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await waitFor(() => expect(cancelApiRequest).toHaveBeenCalledOnce());
  act(() => useApiRequestTabStore.getState().closeTabs("ws-1", ["history:h"]));
  expect(screen.getByRole("button", { name: "Stopping" })).toBeDisabled();
  const skipped = { status: "skipped" as const, console: [], tests: [], durationMs: 0, error: null };
  await act(async () => { finish({
    response: { historyId: "new", status: 201, statusText: "OK", headers: [], body: "{}", durationMs: 1 },
    httpError: null, httpErrorCode: null, preRequest: skipped, postResponse: skipped,
  }); });
  expect(useApiRequestTabStore.getState().byWorkspace["ws-1"].tabs[0].response?.status).toBe(201);
  expect(screen.getByRole("button", { name: "Close Status" })).toBeEnabled();
  expect(items()).toEqual([]);
});

it.each(["TRACE", "PROPFIND"])("shows the actual %s method during review and sends it unchanged", async (method) => {
  const { review } = await openSnapshot(undefined, method);
  expect(screen.getByLabelText("HTTP method")).toHaveValue(method);
  vi.mocked(sendApiRequest).mockRejectedValueOnce(new Error("Local failure"));
  fireEvent.click(review);
  fireEvent.click(screen.getByRole("button", { name: "Send New Request" }));
  await waitFor(() => expect(sendApiRequest).toHaveBeenCalledOnce());
  expect(vi.mocked(sendApiRequest).mock.calls[0][1].method).toBe(method);
});

it("requires replacing a redacted method before reviewing, saving or sending", async () => {
  const { review } = await openSnapshot(undefined, "<redacted>");
  const method = screen.getByLabelText("HTTP method");
  expect(method).toHaveValue("<redacted>");
  expect(review).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Send New Request" })).toBeDisabled();
  fireEvent.change(method, { target: { value: "GET" } });
  expect(method).toHaveValue("GET");
  expect(review).toBeEnabled();
  expect(review).not.toBeChecked();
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
