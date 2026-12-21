// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ApiRoutes, ApiSavedRequest, Workspace, WorkspaceLayout } from "@unfour/command-client";
import { I18nProvider } from "@unfour/ui";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { resetApiRequestTabStore, useApiRequestTabStore } from "../../api-client/src/model/api-request-tab-state";
import { resetDatabaseTabStore } from "../../database/src/model/database-tab-state";
import { DesktopApp } from "./DesktopApp";
import { loadApiClientModule, loadDatabaseModule } from "./components/featureModuleLoaders";

const { invoke } = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: { workspaceId?: string; layout?: WorkspaceLayout }) => Promise<unknown>>(),
}));
const native = vi.hoisted(() => ({
  onCloseRequested: vi.fn<(listen: (event: { preventDefault: () => void }) => void) => Promise<() => void>>(),
  destroy: vi.fn(),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke,
}));
vi.mock("@monaco-editor/react", () => ({
  default: ({ defaultLanguage, value, onChange }: { defaultLanguage: string; value: string; onChange: (value: string) => void }) =>
    defaultLanguage === "sql" ? <textarea aria-label="SQL" value={value} onChange={(e) => onChange(e.target.value)} /> : null,
}));
vi.mock("./components/useExternalSshNavigation", () => ({ useExternalSshNavigation: () => undefined }));
vi.mock("./components/useFeatureModulePreload", () => ({ useFeatureModulePreload: () => async () => undefined }));
vi.mock("./components/WindowControls", () => ({ WindowControls: () => null }));

const date = "2026-01-01T00:00:00Z";
const alpha = "ws-alpha";
const beta = "ws-beta";
const workspaces: Workspace[] = [alpha, beta].map((id) => ({
  id, name: id === alpha ? "Alpha" : "Beta", isDefault: id === alpha,
  environmentType: "dev", mcpPolicy: "auto", createdAt: date, updatedAt: date,
  deletedAt: null, lastOpenedAt: null, revision: 1,
}));
const directRoutes: ApiRoutes = {
  request: { mode: "inherit" }, environment: { mode: "direct" }, effective: { mode: "direct" }, environmentId: null,
};

function savedRequest(workspaceId: string, name: string, id = `${workspaceId}-req`): ApiSavedRequest {
  return {
    id, workspaceId, name, collectionId: `${workspaceId}-collection`, parentFolderId: null, sortOrder: 0,
    method: "POST", url: `https://example.test/${id}`, headersJson: "[]", queryJson: "[]",
    body: '{"saved":true}', bodyKind: "json", settingsJson: "{}", preRequestScript: "console.log('pre');",
    postResponseScript: "console.log('post');", scriptSchemaVersion: 1, createdAt: date, updatedAt: date,
    deletedAt: null, revision: 1, syncStatus: "local", remoteId: null,
  };
}

const alphaRequest = savedRequest(alpha, "Alpha request");
const betaRequest = savedRequest(beta, "Beta request");
const layouts = new Map<string, WorkspaceLayout>();
const readLayout = vi.fn<(workspaceId: string) => Promise<WorkspaceLayout>>();
const layoutSaved = vi.fn<(workspaceId: string, layout: WorkspaceLayout) => void>();
const readSavedRequests = vi.fn<(workspaceId: string) => Promise<ApiSavedRequest[]>>();
const clients = new Set<QueryClient>();

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function persistedLayout(workspaceId: string, requestId: string | null) {
  return { ...useWorkspaceStore.getState().snapshotLayout(workspaceId), selectedApiRequestId: requestId };
}

function nextSavedSelection(workspaceId: string, requestId: string | null) {
  const saved = deferred<void>();
  layoutSaved.mockImplementation((id, layout) => {
    if (id === workspaceId && layout.selectedApiRequestId === requestId) saved.resolve();
  });
  return saved.promise;
}

function resetProcessStores() {
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
  resetApiRequestTabStore();
  resetDatabaseTabStore();
}

beforeAll(async () => { await Promise.all([loadApiClientModule(), loadDatabaseModule()]); });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  window.__TAURI_INTERNALS__ = {};
  native.onCloseRequested.mockResolvedValue(vi.fn());
  native.destroy.mockResolvedValue(undefined);
  let activeWorkspaceId = alpha;
  layouts.set(alpha, persistedLayout(alpha, alphaRequest.id));
  layouts.set(beta, persistedLayout(beta, betaRequest.id));
  readLayout.mockImplementation(async (workspaceId) => structuredClone(layouts.get(workspaceId)!));
  readSavedRequests.mockImplementation(async (workspaceId) => [workspaceId === alpha ? alphaRequest : betaRequest]);
  invoke.mockImplementation(async (command, args) => {
    const workspaceId = args?.workspaceId ?? activeWorkspaceId;
    switch (command) {
      case "workspace_set_active": activeWorkspaceId = workspaceId; return { activeWorkspaceId, workspaces };
      case "workspace_list": return { activeWorkspaceId, workspaces };
      case "database_connections_list": return workspaceId === alpha
        ? [{ workspaceId, id: "alpha-db", name: "Local DB", driver: "sqlite", revision: 1 }] : [];
      case "workspace_layout_get": return readLayout(workspaceId);
      case "workspace_layout_update": {
        const layout = structuredClone(args!.layout!);
        layouts.set(workspaceId, layout);
        layoutSaved(workspaceId, layout);
        return layout;
      }
      case "api_saved_requests": return readSavedRequests(workspaceId);
      case "api_collection_list": return [{ id: `${workspaceId}-collection`, workspaceId, name: "Saved requests" }];
      case "api_routes_get": return directRoutes;
      case "system_health": return { storageReady: true };
      case "frontend_log": return undefined;
      default: return [];
    }
  });
});

afterEach(() => {
  cleanup();
  for (const client of clients) client.clear();
  clients.clear();
  resetProcessStores();
  layouts.clear();
  delete window.__TAURI_INTERNALS__;
  vi.unstubAllGlobals();
  expect(invoke.mock.calls.map(([command]) => command).filter((command) =>
    command.startsWith("api_send_request") || command.startsWith("ssh_task_run") || /script_(execute|run)/.test(command),
  )).toEqual([]);
});

function boot() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  clients.add(client);
  const view = render(<StrictMode><QueryClientProvider client={client}><I18nProvider initialLocale="en">
    <DesktopApp />
  </I18nProvider></QueryClientProvider></StrictMode>);
  return { client, ...view };
}

function requestUrl() {
  return screen.getByLabelText("Request URL");
}

async function openRequest(request: ApiSavedRequest) {
  fireEvent.click(await screen.findByText(request.name));
  await screen.findByDisplayValue(request.url);
}

async function switchWorkspace(from: string, to: string) {
  const titleBar = within(screen.getByRole("banner"));
  fireEvent.keyDown(titleBar.getByRole("button", { name: new RegExp(`^${from}`) }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(`^${to}`) }));
}

it("restores the saved definition after persisting the selection and restarting both stores", async () => {
  layouts.set(alpha, persistedLayout(alpha, null));
  const first = boot();
  fireEvent.change(await screen.findByLabelText("Request URL"), { target: { value: "https://discarded-draft.test" } });
  const saved = nextSavedSelection(alpha, alphaRequest.id);
  await openRequest(alphaRequest);
  await saved;

  first.unmount();
  first.client.clear();
  resetProcessStores();
  expect(useApiRequestTabStore.getState().byWorkspace).toEqual({});
  expect(useWorkspaceStore.getState().layoutWorkspaceId).toBeUndefined();
  boot();

  await screen.findByRole("tab", { name: /Alpha request/, selected: true });
  expect(requestUrl()).toHaveValue(alphaRequest.url);
  expect(useApiRequestTabStore.getState().byWorkspace[alpha].tabs).toMatchObject([{
    draft: { body: alphaRequest.body, preRequestScript: alphaRequest.preRequestScript, postResponseScript: alphaRequest.postResponseScript },
    response: null,
  }]);
  expect(readLayout.mock.calls.filter(([id]) => id === alpha)).toHaveLength(2);
  expect(readSavedRequests.mock.calls.filter(([id]) => id === alpha)).toHaveLength(2);
});

it("keeps the last saved definition behind a scratch tab until explicitly closed", async () => {
  const { client } = boot();
  const restored = await screen.findByRole("tab", { name: /Alpha request/, selected: true });
  await act(() => client.invalidateQueries({ queryKey: ["api-saved", alpha] }));
  expect(restored).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
  await act(() => client.invalidateQueries({ queryKey: ["api-saved", alpha] }));
  expect(requestUrl()).toHaveValue("");
  fireEvent.click(restored);
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
  fireEvent.click(screen.getByRole("button", { name: "Close Alpha request" }));
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBeNull();
  expect(readSavedRequests.mock.calls.filter(([id]) => id === alpha)).toHaveLength(3);
});

it("restores the saved definition, never a scratch tab or response, after restart", async () => {
  layouts.set(alpha, persistedLayout(alpha, null));
  const first = boot();
  const saved = nextSavedSelection(alpha, alphaRequest.id);
  await openRequest(alphaRequest);
  fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  fireEvent.change(requestUrl(), { target: { value: "https://private.test/draft" } });
  await saved;
  expect(JSON.stringify(layouts.get(alpha))).not.toContain("private.test");

  first.unmount();
  first.client.clear();
  resetProcessStores();
  boot();
  await screen.findByDisplayValue(alphaRequest.url);
  expect(useApiRequestTabStore.getState().byWorkspace[alpha].tabs).toMatchObject([
    { savedRequestId: alphaRequest.id, response: null },
  ]);
});

it("does not reopen a saved request closed from a background tab", async () => {
  const first = boot();
  await screen.findByDisplayValue(alphaRequest.url);
  fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  const cleared = nextSavedSelection(alpha, null);
  fireEvent.click(screen.getByRole("button", { name: "Close Alpha request" }));
  await cleared;
  first.unmount();
  first.client.clear();
  resetProcessStores();
  boot();
  await waitFor(() => expect(useApiRequestTabStore.getState().byWorkspace[alpha]?.tabs).toHaveLength(1));
  expect(requestUrl()).toHaveValue("");
});

it.each(["layout", "requests"])("waits for both reads in the %s-first order", async (first) => {
  const layout = deferred<WorkspaceLayout>();
  const requests = deferred<ApiSavedRequest[]>();
  readLayout.mockReturnValue(layout.promise);
  readSavedRequests.mockReturnValue(requests.promise);
  const { client } = boot();
  await screen.findByRole("textbox", { name: "Request URL" });

  if (first === "layout") {
    const saved = nextSavedSelection(alpha, alphaRequest.id);
    layout.resolve(persistedLayout(alpha, alphaRequest.id));
    await waitFor(() => expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id));
    await saved;
  } else {
    requests.resolve([alphaRequest]);
    await waitFor(() => expect(client.getQueryState(["api-saved", alpha])?.status).toBe("success"));
    expect(useWorkspaceStore.getState().layoutWorkspaceId).toBeUndefined();
  }
  expect(requestUrl()).toHaveValue("");
  expect(useApiRequestTabStore.getState().byWorkspace[alpha]).toBeUndefined();

  layout.resolve(persistedLayout(alpha, alphaRequest.id));
  requests.resolve([alphaRequest]);
  await screen.findByDisplayValue(alphaRequest.url);
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
});

it("waits for the first visit to API when the workspace opens in another module", async () => {
  layouts.set(alpha, { ...persistedLayout(alpha, alphaRequest.id), activeTabId: "database-main" });
  const { client } = boot();
  await screen.findByRole("button", { name: "Database", current: "page" });
  await waitFor(() => expect(client.getQueryState(["api-saved", alpha])?.status).toBe("success"));
  expect(useApiRequestTabStore.getState().byWorkspace[alpha]).toBeUndefined();

  fireEvent.click(screen.getByRole("button", { name: "API Client" }));
  await screen.findByDisplayValue(alphaRequest.url);
});

it.each(["new", "edit"])("keeps a user's %s draft while the saved list is pending", async (action) => {
  const requests = deferred<ApiSavedRequest[]>();
  readSavedRequests.mockReturnValue(requests.promise);
  const { client } = boot();
  await screen.findByRole("textbox", { name: "Request URL" });
  await waitFor(() => expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id));

  if (action === "new") fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  else fireEvent.change(requestUrl(), { target: { value: "https://my-draft.test" } });
  await act(async () => requests.resolve([alphaRequest]));
  await waitFor(() => expect(client.getQueryState(["api-saved", alpha])?.status).toBe("success"));
  expect(requestUrl()).toHaveValue(action === "new" ? "" : "https://my-draft.test");
  expect(screen.queryByRole("tab", { name: /Alpha request/ })).toBeNull();
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
});

it("keeps an explicitly opened request when the older layout selection arrives", async () => {
  const layout = deferred<WorkspaceLayout>();
  readLayout.mockReturnValue(layout.promise);
  const other = savedRequest(alpha, "Explicit request", "req-explicit");
  readSavedRequests.mockResolvedValue([alphaRequest, other]);
  boot();
  await openRequest(other);

  const saved = nextSavedSelection(alpha, other.id);
  layout.resolve(persistedLayout(alpha, alphaRequest.id));
  await saved;
  expect(requestUrl()).toHaveValue(other.url);
  expect(screen.queryByRole("tab", { name: /Alpha request/ })).toBeNull();
});

it("restores the latest queued SSH choice after a fast round trip during a slow layout write", async () => {
  const gate = deferred<void>();
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command, args) => {
    if (command === "workspace_layout_update" && args?.workspaceId === alpha) await gate.promise;
    return original(command, args);
  });
  boot();
  await screen.findByDisplayValue(alphaRequest.url);
  act(() => useWorkspaceStore.getState().setSelectedSshConnection("first"));
  act(() => useWorkspaceStore.getState().setSelectedSshConnection("last"));
  await switchWorkspace("Alpha", "Beta");
  await screen.findByDisplayValue(betaRequest.url);
  await switchWorkspace("Beta", "Alpha");
  await waitFor(() => expect(useWorkspaceStore.getState().layoutWorkspaceId).toBe(alpha));
  expect(useWorkspaceStore.getState().selectedSshConnectionId).toBe("last");
  await act(async () => gate.resolve());
  await waitFor(() => expect(layouts.get(alpha)?.selectedSshConnectionId).toBe("last"));
});

it("applies late layout and request reads only when their workspace is active again", async () => {
  const layout = deferred<WorkspaceLayout>();
  const requests = deferred<ApiSavedRequest[]>();
  readLayout.mockReturnValueOnce(layout.promise);
  readSavedRequests.mockReturnValueOnce(requests.promise);
  const { client } = boot();
  await waitFor(() => {
    expect(readLayout).toHaveBeenCalledWith(alpha);
    expect(readSavedRequests).toHaveBeenCalledWith(alpha);
  });
  await switchWorkspace("Alpha", "Beta");
  await screen.findByDisplayValue(betaRequest.url);

  await act(async () => {
    layout.resolve(persistedLayout(alpha, alphaRequest.id));
    requests.resolve([alphaRequest]);
  });
  await waitFor(() => {
    expect(client.getQueryState(["workspace-layout", alpha])?.status).toBe("success");
    expect(client.getQueryState(["api-saved", alpha])?.status).toBe("success");
  });
  expect(requestUrl()).toHaveValue(betaRequest.url);
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(betaRequest.id);
  expect(useApiRequestTabStore.getState().byWorkspace[alpha]).toBeUndefined();

  await switchWorkspace("Beta", "Alpha");
  await screen.findByDisplayValue(alphaRequest.url);
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
});

it("keeps the active scratch tab and saved-request edits across module and workspace switches", async () => {
  boot();
  await screen.findByDisplayValue(alphaRequest.url);
  fireEvent.change(requestUrl(), { target: { value: "https://alpha-draft.test" } });
  fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  fireEvent.change(requestUrl(), { target: { value: "https://alpha-scratch.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Database" }));
  fireEvent.click(screen.getByRole("button", { name: "API Client" }));
  expect(requestUrl()).toHaveValue("https://alpha-scratch.test");

  await switchWorkspace("Alpha", "Beta");
  await screen.findByDisplayValue(betaRequest.url);
  await switchWorkspace("Beta", "Alpha");
  await screen.findByDisplayValue("https://alpha-scratch.test");
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
  fireEvent.click(screen.getByRole("tab", { name: /Alpha request/ }));
  expect(requestUrl()).toHaveValue("https://alpha-draft.test");
});

it("keeps the close guard of an automatically restored Database when the next layout opens API", async () => {
  layouts.set(alpha, { ...persistedLayout(alpha, null), activeTabId: "database-main" });
  boot();
  const sql = "select 'private-draft'";
  fireEvent.change(await screen.findByLabelText("SQL"), { target: { value: sql } });
  await switchWorkspace("Alpha", "Beta");
  await screen.findByDisplayValue(betaRequest.url);
  act(() => native.onCloseRequested.mock.lastCall![0]({ preventDefault: vi.fn() }));
  expect(native.destroy).not.toHaveBeenCalled();
  const dialog = await screen.findByRole("dialog", { name: "Unsaved work" });
  expect(dialog).toHaveTextContent("Alpha");
  expect(dialog).toHaveTextContent("SQL query");
  expect(dialog).not.toHaveTextContent("private-draft");
  fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
  await screen.findByDisplayValue(sql);
  expect(useWorkspaceStore.getState().layoutWorkspaceId).toBe(alpha);
  expect(native.destroy).not.toHaveBeenCalled();
});

it("reviews an inactive workspace's edited request after restoring its layout without sending it", async () => {
  boot();
  await screen.findByDisplayValue(alphaRequest.url);
  fireEvent.change(requestUrl(), { target: { value: "https://private.test/unsaved" } });
  fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  await switchWorkspace("Alpha", "Beta");
  await screen.findByDisplayValue(betaRequest.url);
  const preventDefault = vi.fn();
  act(() => native.onCloseRequested.mock.calls.slice(-1)[0][0]({ preventDefault }));
  expect(preventDefault).toHaveBeenCalledOnce();
  const dialog = await screen.findByRole("dialog", { name: "Unsaved work" });
  expect(dialog).toHaveTextContent("Alpha");
  expect(dialog).not.toHaveTextContent("private.test");
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  fireEvent.click(within(dialog).getByRole("button", { name: "Review" }));
  await screen.findByDisplayValue("https://private.test/unsaved");
  expect(useWorkspaceStore.getState().layoutWorkspaceId).toBe(alpha);
  expect(native.destroy).not.toHaveBeenCalled();
});

it.each(["deleted", "other workspace"])("clears the selection after a successful read confirms it is %s", async (reason) => {
  const requests = deferred<ApiSavedRequest[]>();
  readSavedRequests.mockReturnValue(requests.promise);
  boot();
  await waitFor(() => expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id));
  const cleared = nextSavedSelection(alpha, null);
  await act(async () => requests.resolve(reason === "deleted" ? [] : [{ ...alphaRequest, workspaceId: beta }]));
  await cleared;
  expect(layouts.get(alpha)?.selectedApiRequestId).toBeNull();
  expect(requestUrl()).toHaveValue("");
  expect(screen.queryByRole("tab", { name: /Alpha request/ })).toBeNull();
});

it.each(["deleted", "foreign"])("does not replace an open request with a %s row of the same ID", async (reason) => {
  const { client } = boot();
  await screen.findByDisplayValue(alphaRequest.url);
  const invalid = {
    ...alphaRequest, name: "Unavailable request", url: "https://unavailable.test", revision: 2,
    ...(reason === "deleted" ? { deletedAt: date } : { workspaceId: beta }),
  };
  const queryKey = ["api-saved", alpha];
  if (reason === "foreign") {
    act(() => { client.setQueryData(queryKey, [invalid]); });
  } else {
    readSavedRequests.mockResolvedValue([invalid]);
    await act(() => client.invalidateQueries({ queryKey }));
  }
  await waitFor(() => expect(useWorkspaceStore.getState().selectedApiRequestId).toBeNull());
  expect(requestUrl()).toHaveValue(alphaRequest.url);
  expect(screen.queryByText("Unavailable request")).toBeNull();
});

it("does not persist a deleted selection again on a failed refresh behind a scratch tab", async () => {
  const { client } = boot();
  await screen.findByDisplayValue(alphaRequest.url);
  fireEvent.click(screen.getByRole("button", { name: "New Request" }));
  const cleared = nextSavedSelection(alpha, null);
  readSavedRequests.mockResolvedValue([]);
  await act(() => client.invalidateQueries({ queryKey: ["api-saved", alpha] }));
  await cleared;
  layoutSaved.mockClear();
  readSavedRequests.mockRejectedValueOnce(new Error("offline"));
  await act(() => client.invalidateQueries({ queryKey: ["api-saved", alpha] }));
  await waitFor(() => expect(client.getQueryState(["api-saved", alpha])?.status).toBe("error"));
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBeNull();
  expect(layoutSaved).not.toHaveBeenCalledWith(alpha, expect.objectContaining({ selectedApiRequestId: alphaRequest.id }));
  expect(requestUrl()).toHaveValue("");
});

it("retains the saved ID after a list error and restores it after a successful retry", async () => {
  readSavedRequests.mockRejectedValueOnce(new Error("Saved request list unavailable"));
  const saved = nextSavedSelection(alpha, alphaRequest.id);
  const { client } = boot();
  await waitFor(() => expect(client.getQueryState(["api-saved", alpha])?.status).toBe("error"));
  await saved;
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
  expect(requestUrl()).toHaveValue("");

  await act(() => client.refetchQueries({ queryKey: ["api-saved", alpha] }));
  await screen.findByDisplayValue(alphaRequest.url);
  expect(useWorkspaceStore.getState().selectedApiRequestId).toBe(alphaRequest.id);
});
