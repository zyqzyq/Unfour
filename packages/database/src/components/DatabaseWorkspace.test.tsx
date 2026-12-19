// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatabaseConnection, DatabaseTable } from "@unfour/command-client";
import { DatabaseWorkspace } from "./DatabaseWorkspace";
import type { DatabaseQueryWorkspaceTab, DatabaseTableWorkspaceTab, DatabaseWorkspaceTab } from "../model/types";

afterEach(cleanup);

const connection: DatabaseConnection = {
  id: "conn-1",
  workspaceId: "ws-1",
  name: "Local SQLite",
  driver: "sqlite",
  host: null,
  port: null,
  database: null,
  username: null,
  sslMode: null,
  sqlitePath: "D:\\data\\app.sqlite",
  credentialRef: null,
  readOnly: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  deletedAt: null,
  revision: 1,
  syncStatus: "local",
  remoteId: null,
};

const table: DatabaseTable = {
  catalog: null,
  schema: null,
  name: "users",
  kind: "table",
  columns: [],
};

const tabs: [DatabaseQueryWorkspaceTab, DatabaseTableWorkspaceTab] = [
  {
    activeResultIndex: 0,
    catalog: null,
    connectionId: "conn-1",
    error: null,
    id: "query-1",
    kind: "query",
    pendingConfirmation: false,
    result: null,
    results: [],
    resultTab: "results",
    schema: null,
    sql: "",
    title: "Query 1",
  },
  {
    connectionId: "conn-1",
    error: null,
    id: "table-1",
    kind: "table",
    pendingChanges: [],
    queryResult: null,
    segment: "data",
    structureTab: "ddl",
    table,
    tableQuery: { filter: "", orderBy: null, orderDescending: false },
    tableView: null,
    title: "users",
  },
];

function renderWorkspace(
  props: Partial<Parameters<typeof DatabaseWorkspace>[0]> = {},
) {
  const defaultProps: Parameters<typeof DatabaseWorkspace>[0] = {
    active: true,
    activeTab: tabs[1],
    activeTabId: "table-1",
    catalogOptions: [],
    connections: [connection],
    executePending: false,
    historyCount: 0,
    workspaceName: "Workspace",
    onChangeQueryContext: vi.fn(),
    onClearSql: vi.fn(),
    onCloseTab: vi.fn(),
    onPreviewSelectedTable: vi.fn(),
    onRefreshSchema: vi.fn(),
    onReorderTabs: vi.fn(),
    onRun: vi.fn(),
    onSelectConnection: vi.fn(),
    onSelectHistory: vi.fn(),
    onSelectResultSet: vi.fn(),
    onSelectResultTab: vi.fn(),
    onSelectStructureTab: vi.fn(),
    onSelectTab: vi.fn(),
    onSelectTableSegment: vi.fn(),
    onShowHistory: vi.fn(),
    onOpenSavedSql: vi.fn(),
    onSqlChange: vi.fn(),
    onStop: vi.fn(),
    onTableFilter: vi.fn(),
    onTablePageChange: vi.fn(),
    onTableSort: vi.fn(),
    queryCatalog: null,
    querySchema: null,
    schemaOptions: [],
    schemaError: null,
    tabs,
    workspaceId: "ws-1",
  };

  return render(<DatabaseWorkspace {...defaultProps} {...props} />);
}

describe("DatabaseWorkspace", () => {
  it("skips a running query but still closes clean targets and confirms drafts", async () => {
    const onCloseTab = vi.fn();
    const mixedTabs: DatabaseWorkspaceTab[] = [
      tabs[1],
      { ...tabs[0], loading: true },
      { ...tabs[0], id: "query-2", title: "Clean" },
      { ...tabs[0], id: "query-3", title: "Draft", sql: "SELECT 3", sqlBaseline: "" },
    ];
    renderWorkspace({ onCloseTab, tabs: mixedTabs });
    fireEvent.contextMenu(screen.getByRole("tab", { name: "users" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close Others" }));
    await screen.findByRole("dialog");
    expect(onCloseTab).toHaveBeenCalledExactlyOnceWith("query-2");
    fireEvent.click(screen.getByRole("button", { name: "Discard and close" }));
    expect(onCloseTab.mock.calls).toEqual([["query-2"], ["query-3"]]);
    expect(screen.getByRole("status")).toHaveTextContent("Stop the running script");
  });

  it.each(["Close Others", "Close to the Right"])("queues draft confirmations for %s without replacing an earlier confirmation", async (action) => {
    const onCloseTab = vi.fn();
    const draftTabs: DatabaseWorkspaceTab[] = [
      tabs[1],
      { ...tabs[0], sql: "SELECT 1", sqlBaseline: "" },
      { ...tabs[0], id: "query-2", title: "Query 2", sql: "SELECT 2", sqlBaseline: "" },
    ];
    renderWorkspace({ onCloseTab, tabs: draftTabs });
    fireEvent.contextMenu(screen.getByRole("tab", { name: "users" }));
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    await screen.findByRole("dialog");
    expect(onCloseTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard and close" }));
    expect(onCloseTab).toHaveBeenCalledExactlyOnceWith("query-1");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCloseTab).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders dynamic tabs and forwards select, close, and reorder callbacks", () => {
    const onCloseTab = vi.fn();
    const onReorderTabs = vi.fn();
    const onSelectTab = vi.fn();
    renderWorkspace({ onCloseTab, onReorderTabs, onSelectTab });

    const queryTab = screen.getByRole("tab", { name: "Query 1" });
    const tableTab = screen.getByRole("tab", { name: /users/ });

    fireEvent.click(queryTab);
    fireEvent.click(screen.getByRole("button", { name: "Close users" }));

    const dataTransfer = { effectAllowed: "", dropEffect: "", setData: vi.fn() };
    fireEvent.dragStart(tableTab.closest("[draggable='true']")!, { dataTransfer });
    fireEvent.drop(queryTab.closest("[draggable='true']")!, { dataTransfer });

    expect(onSelectTab).toHaveBeenCalledWith("query-1");
    expect(onCloseTab).toHaveBeenCalledWith("table-1");
    expect(onReorderTabs).toHaveBeenCalledWith(1, 0);
  });

  it("asks before closing a table with pending row changes", async () => {
    const onCloseTab = vi.fn();
    const dirtyTabs: DatabaseWorkspaceTab[] = tabs.map((tab) =>
      tab.kind === "table"
        ? {
            ...tab,
            pendingChanges: [
              {
                id: "update:1",
                operation: "update",
                originalValues: [],
                primaryKey: [{ column: "id", mode: "value", value: "1" }],
                rowKey: "1",
                values: [{ column: "name", mode: "value", value: "Ada" }],
              },
            ],
          }
        : tab,
    );
    renderWorkspace({ activeTab: dirtyTabs[1], onCloseTab, tabs: dirtyTabs });

    fireEvent.click(screen.getByRole("button", { name: "Close users" }));
    expect(onCloseTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(onCloseTab).toHaveBeenCalledWith("table-1"));
  });

  it("closes an empty query tab without confirmation", () => {
    const onCloseTab = vi.fn();
    renderWorkspace({ onCloseTab });

    fireEvent.click(screen.getByRole("button", { name: "Close Query 1" }));
    expect(onCloseTab).toHaveBeenCalledWith("query-1");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes a query tab whose SQL still matches its baseline without confirmation", () => {
    const onCloseTab = vi.fn();
    const baselineTabs: DatabaseWorkspaceTab[] = [
      {
        ...tabs[0],
        sql: "SELECT 1;",
        sqlBaseline: "SELECT 1;",
      },
      tabs[1],
    ];
    renderWorkspace({ onCloseTab, tabs: baselineTabs });

    fireEvent.click(screen.getByRole("button", { name: "Close Query 1" }));
    expect(onCloseTab).toHaveBeenCalledWith("query-1");
    expect(screen.queryByText("SQL draft is not saved")).not.toBeInTheDocument();
  });

  it("asks before closing a query tab with user-authored SQL", async () => {
    const onCloseTab = vi.fn();
    const draftTabs: DatabaseWorkspaceTab[] = [
      {
        ...tabs[0],
        sql: "SELECT * FROM users;",
        sqlBaseline: "",
      },
      tabs[1],
    ];
    renderWorkspace({ onCloseTab, tabs: draftTabs });

    fireEvent.click(screen.getByRole("button", { name: "Close Query 1" }));
    expect(onCloseTab).not.toHaveBeenCalled();
    const draftDialog = screen.getByRole("dialog");
    expect(draftDialog).toHaveTextContent("SQL draft is not saved");
    expect(draftDialog).toHaveTextContent(
      "This query tab has SQL that has not been saved. Closing it will discard the draft.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCloseTab).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: /Query 1/ })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close Query 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard and close" }));
    await waitFor(() => expect(onCloseTab).toHaveBeenCalledWith("query-1"));
  });

  it("keeps the owner of a pending save open when closing tabs", () => {
    const onCloseTab = vi.fn();
    const input = { workspaceId: "ws", name: "Snippet", sql: "SELECT 1" };
    renderWorkspace({ onCloseTab, tabs: [
      { ...tabs[0], saveDraft: { initialName: "", input, pending: true } },
      tabs[1],
    ] });
    fireEvent.click(screen.getByRole("button", { name: "Close Query 1" }));
    expect(onCloseTab).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeVisible();
  });

  it("still blocks closing a running query tab", () => {
    const onCloseTab = vi.fn();
    const runningTabs: DatabaseWorkspaceTab[] = [
      {
        ...tabs[0],
        loading: true,
        sql: "SELECT * FROM users;",
        sqlBaseline: "",
      },
      tabs[1],
    ];
    renderWorkspace({ onCloseTab, tabs: runningTabs });

    fireEvent.click(screen.getByRole("button", { name: "Close Query 1" }));
    expect(onCloseTab).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Stop the running script and wait for its outcome before closing this SQL tab.",
    );
  });
});
