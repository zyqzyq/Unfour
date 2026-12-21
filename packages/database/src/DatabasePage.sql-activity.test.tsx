// @vitest-environment jsdom
import { useEffect, useRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@unfour/ui";
import { listDatabaseQueryHistory, databaseConnectionStamp, executeDatabaseScript, listDatabaseConnections, saveSavedSql, type SavedSql } from "@unfour/command-client";
import { useWorkspaceStore, type RegisterLeaveGuard } from "@unfour/workspace-core";
import { DatabasePage } from "./DatabasePage";
import { connection, deferred, table } from "./hooks/database-controller.test-fixtures";
import { databaseConnectionsQueryKey } from "./hooks/useDatabaseConnections";
import { useDatabaseConnectionStore } from "./model/database-connection-state";
import { resetDatabaseTabStore, useDatabaseTabStore } from "./model/database-tab-state";

vi.mock("@monaco-editor/react", () => ({
  default: function MockEditor({
    onMount,
    onChange,
    value,
  }: {
    onMount?: (editor: unknown, monaco: unknown) => void;
    onChange?: (value: string) => void;
    value?: string;
  }) {
    const onMountRef = useRef(onMount);
    onMountRef.current = onMount;
    useEffect(() => {
      const disposal: (() => void)[] = [];
      onMountRef.current?.({
        addAction: () => ({ dispose: vi.fn() }),
        onDidDispose: (listener: () => void) => disposal.push(listener),
        createDecorationsCollection: () => ({ clear: vi.fn(), set: vi.fn() }),
        onDidFocusEditorText: vi.fn(),
        onDidBlurEditorText: vi.fn(),
        getModel: () => ({ getOffsetAt: () => 0, getValueInRange: () => "" }),
        getPosition: () => ({ column: 1, lineNumber: 1 }),
        getSelection: () => ({ endColumn: 1, endLineNumber: 1, startColumn: 1, startLineNumber: 1 }),
        layout: vi.fn(),
        onDidChangeCursorSelection: () => ({ dispose: vi.fn() }),
      }, {
        KeyCode: { Enter: 3 },
        KeyMod: { CtrlCmd: 2048, Shift: 1024 },
        editor: { setTheme: vi.fn() },
        languages: {
          CompletionItemKind: { Field: 4, Struct: 6 },
          registerCompletionItemProvider: () => ({ dispose: vi.fn() }),
        },
      });
      return () => disposal.forEach((listener) => listener());
    }, []);
    return <textarea aria-label="sql editor" onChange={(event) => onChange?.(event.target.value)} value={value} />;
  },
}));

vi.mock("./components/sql-editor-theme", () => ({ configureSqlEditorThemes: vi.fn() }));

vi.mock("@unfour/command-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@unfour/command-client")>(),
  executeDatabaseScript: vi.fn(),
  getDatabaseSchema: vi.fn(async () => ({ connectionId: "pg", tables: [] })),
  listDatabaseCatalogs: vi.fn(async () => []),
  listDatabaseConnections: vi.fn(),
  listDatabaseQueryHistory: vi.fn(async () => []),
  listSavedSql: vi.fn(async () => []),
  saveSavedSql: vi.fn(),
  recordDatabaseQueryHistory: vi.fn(async () => undefined),
  stopDatabaseScript: vi.fn(),
}));

const execute = vi.mocked(executeDatabaseScript);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  resetDatabaseTabStore();
  useWorkspaceStore.setState({ selectedDatabaseConnectionId: "pg" });
  useDatabaseConnectionStore.setState({ byWorkspace: { ws: { pg: { status: "connected" } } } });
  useDatabaseTabStore.getState().openQueryTab("ws", {
    connectionId: "pg",
    sql: "INSERT INTO effects(n) VALUES (1);",
  });
  vi.mocked(listDatabaseConnections).mockResolvedValue([connection("pg", "postgres")]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openSaveDialog() {
  fireEvent.keyDown(await screen.findByRole("button", { name: "More actions" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Save SQL" }));
  fireEvent.change(await screen.findByPlaceholderText("Snippet name"), { target: { value: "Original snippet" } });
}

it("opens and edits Recent SQL with no connection, leaving execution disabled", async () => {
  resetDatabaseTabStore();
  useWorkspaceStore.setState({ selectedDatabaseConnectionId: null });
  vi.mocked(listDatabaseConnections).mockResolvedValue([]);
  vi.mocked(listDatabaseQueryHistory).mockResolvedValueOnce([{
    id: "old", workspaceId: "ws", sql: "SELECT 42", connectionName: "Gone", connectionId: "gone",
    executedAt: "2026-01-01T00:00:00Z", classification: null, status: "success", rowCount: 1,
    error: null, durationMs: null, affectedRows: null,
  }]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><I18nProvider initialLocale="en">
    <DatabasePage workspaceId="ws" />
  </I18nProvider></QueryClientProvider>);
  fireEvent.keyDown(await screen.findByRole("button", { name: "Recent SQL" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: /SELECT 42/ }));
  fireEvent.change(await screen.findByDisplayValue("SELECT 42"), { target: { value: "SELECT 43" } });
  expect(screen.getByLabelText("sql editor")).toHaveValue("SELECT 43");
  expect(screen.getByRole("button", { name: "Run All" })).toBeDisabled();
  expect(execute).not.toHaveBeenCalled();
});

it("keeps a SQL save with its original tab when closing the window leads to Review", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const store = useDatabaseTabStore.getState();
  const id = store.byWorkspace.ws.activeTabId;
  const other = store.byWorkspace.ws.tabs[0].id;
  const snapshot = { connectionId: "pg", catalog: "app", schema: "audit", sql: "SELECT 10;" };
  store.updateQueryTab("ws", id, snapshot);
  store.updateQueryTab("ws", other, { connectionId: "second", sql: "SELECT 20;" });
  vi.mocked(listDatabaseConnections).mockResolvedValue([connection("pg", "postgres"), connection("second", "sqlite")]);
  const write = deferred<SavedSql>();
  vi.mocked(saveSavedSql).mockReturnValueOnce(write.promise);
  let guard!: Parameters<RegisterLeaveGuard>[0];
  const register: RegisterLeaveGuard = (read) => { guard = read; return () => {}; };
  render(<QueryClientProvider client={client}><I18nProvider initialLocale="en">
    <DatabasePage workspaceId="ws" registerLeaveGuard={register} />
  </I18nProvider></QueryClientProvider>);
  await screen.findByLabelText("sql editor");
  await openSaveDialog();
  const review = (tabId: string) => act(() => guard("window").find((item) => item.id === tabId)!.review!());
  review(other);
  expect(screen.getByLabelText("sql editor")).toHaveValue("SELECT 20;");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(saveSavedSql).not.toHaveBeenCalled();
  review(id);
  expect(screen.getByPlaceholderText("Snippet name")).toHaveValue("Original snippet");
  expect(screen.getByRole("dialog")).toHaveTextContent("SELECT 10;");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const expected = { ...snapshot, workspaceId: "ws", name: "Original snippet" };
  await waitFor(() => expect(saveSavedSql).toHaveBeenCalledExactlyOnceWith(expected));
  await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled());
  review(other);
  act(() => store.updateQueryTab("ws", id, { sql: "SELECT 11;" }));
  await act(async () => write.resolve({ ...expected, id: "saved", createdAt: "", updatedAt: "" }));
  expect(useDatabaseTabStore.getState().byWorkspace.ws.tabs).toMatchObject([
    { sql: "SELECT 20;", sqlBaseline: "" }, { sql: "SELECT 11;", sqlBaseline: "SELECT 10;" },
  ]);
  expect(guard("window").map((item) => item.id)).toEqual([other, id]);
  expect(execute).not.toHaveBeenCalled();
});

it("preserves independent naming drafts and save failures across repeated window reviews", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const store = useDatabaseTabStore.getState();
  const [first, second] = store.byWorkspace.ws.tabs;
  store.updateQueryTab("ws", first.id, { connectionId: "pg", sql: "SELECT 1;" });
  let guard!: Parameters<RegisterLeaveGuard>[0];
  render(<QueryClientProvider client={client}><I18nProvider initialLocale="en">
    <DatabasePage workspaceId="ws" registerLeaveGuard={(read) => { guard = read; return () => {}; }} />
  </I18nProvider></QueryClientProvider>);
  const review = (id: string) => act(() => guard("window").find((item) => item.id === id)!.review!());
  await openSaveDialog();
  // The second query still has its original SQL but now has a new name.
  expect(guard("window").map((item) => item.id)).toEqual([first.id, second.id]);
  review(first.id);
  await openSaveDialog();
  fireEvent.change(screen.getByPlaceholderText("Snippet name"), { target: { value: "First snippet" } });
  vi.mocked(saveSavedSql).mockRejectedValueOnce(new Error("disk full"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText(/disk full/);
  review(second.id);
  expect(screen.getByPlaceholderText("Snippet name")).toHaveValue("Original snippet");
  expect(screen.queryByText(/disk full/)).toBeNull();
  review(first.id);
  expect(screen.getByPlaceholderText("Snippet name")).toHaveValue("First snippet");
  expect(screen.getByText(/disk full/)).toBeInTheDocument();
});

it("does not carry SQL dialogs or editor state to the same tab ID in another workspace", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useDatabaseTabStore.getState().openQueryTab("other", { connectionId: "pg", sql: "SELECT 20;" });
  const page = (workspaceId: string) => {
    const local = { ...connection("pg", "postgres"), workspaceId };
    vi.mocked(listDatabaseConnections).mockResolvedValue([local]);
    client.setQueryData(databaseConnectionsQueryKey(workspaceId), [local]);
    return <QueryClientProvider client={client}><I18nProvider initialLocale="en">
      <DatabasePage workspaceId={workspaceId} />
    </I18nProvider></QueryClientProvider>;
  };
  const view = render(page("ws"));
  const editor = await screen.findByLabelText("sql editor");
  await openSaveDialog();
  view.rerender(page("other"));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByLabelText("sql editor")).not.toBe(editor);
  expect(screen.getByLabelText("sql editor")).toHaveValue("SELECT 20;");
  view.rerender(page("ws"));
  expect(screen.getByPlaceholderText("Snippet name")).toHaveValue("Original snippet");
  expect(saveSavedSql).not.toHaveBeenCalled();
});

it("keeps edited rows on rename and detaches them when the local SQLite file changes", async () => {
  const original = { ...connection("pg", "sqlite"), sqlitePath: "a.sqlite" };
  const renamed = { ...original, revision: 2, name: "New display name" };
  const moved = { ...renamed, sqlitePath: "b.sqlite" };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function show(record: typeof original) {
    vi.mocked(listDatabaseConnections).mockResolvedValue([record]);
    client.setQueryData(databaseConnectionsQueryKey("ws"), [record]);
  }
  show(original);
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="en" storageKey="sqlite-route-test">
        <DatabasePage workspaceId="ws" workspaceName="Workspace" />
      </I18nProvider>
    </QueryClientProvider>,
  );
  // A slow mount can refetch the seeded record. Let that read settle before simulating a rename.
  await waitFor(() => expect(client.isFetching({ queryKey: databaseConnectionsQueryKey("ws") })).toBe(0));
  const store = useDatabaseTabStore.getState();
  const queryId = store.byWorkspace.ws.activeTabId;
  let id = "";
  act(() => {
    id = store.openTableTab("ws", "pg", table(null, "tasks"));
    store.updateTableTab("ws", id, {
      expectedConnection: databaseConnectionStamp(original), routeVersion: 0,
      pendingChanges: [{
        id: "update:1", operation: "update", rowKey: "1",
        originalValues: [{ column: "state", mode: "value", value: "new" }],
        primaryKey: [{ column: "id", mode: "value", value: "1", sqliteType: "integer" }],
        values: [{ column: "state", mode: "value", value: "edited" }],
      }],
    });
    store.setActiveTabId("ws", queryId);
  });
  const draft = () => useDatabaseTabStore.getState().byWorkspace.ws.tabs.find((tab) => tab.id === id);
  act(() => show(renamed));
  await waitFor(() => expect(draft()).toMatchObject({
    expectedConnection: databaseConnectionStamp(renamed), pendingChanges: [{ id: "update:1" }],
  }));
  expect(draft()).not.toHaveProperty("detachedDriver");
  execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED" });
  fireEvent.click(await screen.findByRole("button", { name: "Run All" }));
  await screen.findByRole("button", { name: "Confirm run" });
  act(() => show(moved));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Confirm run" })).toBeNull());
  expect(execute).toHaveBeenCalledTimes(1);
  expect(draft()).toMatchObject({ detachedDriver: "sqlite", pendingChanges: [{ id: "update:1" }] });
  act(() => store.setActiveTabId("ws", id));
  expect(await screen.findByText(/connection target changed/)).toBeVisible();
  expect(screen.getByText(/UPDATE "tasks" SET "state" = 'edited'/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
});

it("shows the SQL editor activity warning without rerunning the script", async () => {
  execute.mockResolvedValue({
    stopped: false,
    warnings: ["database.batch.activityFailed"],
    statements: [{
      index: 1,
      start: 0,
      end: 34,
      sql: "INSERT INTO effects(n) VALUES (1);",
      status: "success",
      error: null,
      result: {
        columns: [{ name: "n", dataType: "int" }],
        rows: [["kept-row"]],
        affectedRows: 1,
        durationMs: 3,
        truncated: false,
        safety: { classification: "write", confirmed: true, requiresConfirmation: false, message: null },
      },
    }],
  });
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const page = (workspaceId: string) => <QueryClientProvider client={client}>
      <I18nProvider initialLocale="en" storageKey="sql-activity-test">
        <DatabasePage workspaceId={workspaceId} workspaceName="Workspace" />
      </I18nProvider>
    </QueryClientProvider>;
  const view = render(page("ws"));

  const run = await screen.findByRole("button", { name: "Run All" });
  await waitFor(() => expect(run).toBeEnabled());
  fireEvent.click(run);
  expect(await screen.findByText("kept-row")).toBeVisible();
  expect(screen.getByText(/local activity logging failed/)).toBeVisible();
  const query = useDatabaseTabStore.getState().byWorkspace.ws.tabs.find(
    (tab) => tab.kind === "query" && tab.result?.rows?.[0]?.[0] === "kept-row",
  );
  expect(query && query.kind === "query" ? query.executionNotice : "").toContain(
    "Do not rerun completed mutations just to repair the log.",
  );
  expect(screen.queryByText(/audit sink/i)).not.toBeInTheDocument();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
    confirmMutation: false,
    expectedConnection: databaseConnectionStamp(connection("pg", "postgres")),
    connectionId: "pg",
    sql: "INSERT INTO effects(n) VALUES (1);",
  }));
  view.rerender(page("other"));
  const moved = { ...connection("pg", "postgres"), revision: 2, host: "new.example.test" };
  vi.mocked(listDatabaseConnections).mockResolvedValue([moved]);
  client.setQueryData(databaseConnectionsQueryKey("ws"), [moved]);
  view.rerender(page("ws"));
  await waitFor(() => expect(screen.queryByText("kept-row")).not.toBeInTheDocument());
  expect(screen.getByLabelText("sql editor")).toHaveValue("INSERT INTO effects(n) VALUES (1);");
  expect(execute).toHaveBeenCalledTimes(1);
});
