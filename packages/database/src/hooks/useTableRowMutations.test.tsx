// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseTableWorkspaceTab } from "../model/types";

const warningMock = vi.hoisted(() => vi.fn());
vi.mock("@unfour/ui", async (importOriginal) => ({
  ...await importOriginal<typeof import("@unfour/ui")>(),
  useFeedback: () => ({ info: warningMock }),
}));

vi.mock("@unfour/command-client", () => ({ databaseRouteVersion: vi.fn(() => 0), mutateDatabaseRow: vi.fn() }));

import { mutateDatabaseRow } from "@unfour/command-client";
import { useTableRowMutations } from "./useTableRowMutations";
import type { useDatabaseTabs } from "./useDatabaseTabs";

const mutateMock = vi.mocked(mutateDatabaseRow);

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const tab: DatabaseTableWorkspaceTab = {
  connectionId: "conn-1",
  error: null,
  id: "table-1",
  kind: "table",
  pendingChanges: [
    {
      id: "update:1",
      operation: "update",
      originalValues: [{ column: "name", mode: "value", value: "Ada" }],
      primaryKey: [{ column: "id", mode: "value", value: "1" }],
      rowKey: "1",
      values: [{ column: "name", mode: "value", value: "Grace" }],
    },
  ],
  queryResult: null,
  segment: "data",
  structureTab: "ddl",
  table: { catalog: null, schema: null, name: "users", kind: "table", columns: [] },
  tableQuery: { filter: "", orderBy: null, orderDescending: false },
  tableView: { pageIndex: 0, pageSize: 50, readOnly: false, tableName: "users", totalRows: 1 },
  title: "users",
};

beforeEach(() => vi.clearAllMocks());

describe("useTableRowMutations", () => {
  it("dispatches once before unmount even if the browser is offline", async () => {
    const { result, unmount } = renderHook(() => useTableRowMutations({
      activeTableTab: tab,
      databaseTabs: { updateTableTab: vi.fn() } as unknown as ReturnType<typeof useDatabaseTabs>,
      refreshTablePage: vi.fn(), workspaceId: "ws-1",
    }), { wrapper: createWrapper() });
    mutateMock.mockResolvedValueOnce({ affectedRows: 1, sql: "UPDATE users" });
    try {
      onlineManager.setOnline(false);
      await act(() => result.current.applyPendingTableChanges());
      expect(mutateMock).toHaveBeenCalledOnce();
      expect(mutateMock.mock.calls[0][0]).toMatchObject({ workspaceId: "ws-1", confirmMutation: true });
      unmount();
    } finally {
      await act(async () => { onlineManager.setOnline(true); });
    }
    expect(mutateMock).toHaveBeenCalledOnce();
  });

  it("rejects an edit prepared through another network route", async () => {
    const updateTableTab = vi.fn();
    const { result } = renderHook(() => useTableRowMutations({ activeTableTab: { ...tab, routeVersion: 4 },
      databaseTabs: { updateTableTab } as unknown as ReturnType<typeof useDatabaseTabs>, refreshTablePage: vi.fn(), workspaceId: "ws-1" }),
    { wrapper: createWrapper() });
    await act(() => result.current.applyPendingTableChanges());
    expect(mutateMock).not.toHaveBeenCalled();
    expect(updateTableTab).toHaveBeenCalledWith(tab.id, { error: { code: "SSH_TUNNEL_ROUTE_CHANGED" } });
  });
  it.each([0, 1])("preserves failed and unattempted edits when row %i fails, then retries only those edits", async (failureIndex) => {
    const changes = [0, 1, 2].map((index) => ({
      ...tab.pendingChanges[0],
      id: `update:${index}`,
      rowKey: String(index),
      primaryKey: [{ column: "id", mode: "value" as const, value: String(index) }],
    }));
    let current: DatabaseTableWorkspaceTab = { ...tab, pendingChanges: changes };
    const error = new Error("optimistic concurrency conflict");
    mutateMock.mockReset();
    for (let index = 0; index < failureIndex; index++) {
      mutateMock.mockResolvedValueOnce({ affectedRows: 1, sql: "UPDATE users" });
    }
    mutateMock.mockRejectedValueOnce(error);
    const updateTableTab: ReturnType<typeof useDatabaseTabs>["updateTableTab"] = (_id, patch) => {
      current = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
    };
    const refreshTablePage = vi.fn();
    const databaseTabs = { updateTableTab } as unknown as ReturnType<typeof useDatabaseTabs>;
    const { result, rerender } = renderHook(
      () => useTableRowMutations({ activeTableTab: current, databaseTabs, refreshTablePage, workspaceId: "ws-1" }),
      { wrapper: createWrapper() },
    );

    await act(() => result.current.applyPendingTableChanges());
    expect(mutateMock).toHaveBeenCalledTimes(failureIndex + 1);
    expect(current.pendingChanges).toEqual(changes.slice(failureIndex));
    expect(current.error).toBe(error);
    expect(refreshTablePage).toHaveBeenCalledTimes(failureIndex === 0 ? 0 : 1);

    mutateMock.mockReset();
    mutateMock.mockResolvedValue({ affectedRows: 1, sql: "UPDATE users" });
    rerender();
    await act(() => result.current.applyPendingTableChanges());
    expect(mutateMock.mock.calls.map(([input]) => input.primaryKey)).toEqual(
      changes.slice(failureIndex).map((change) => change.primaryKey),
    );
    expect(current.pendingChanges).toEqual([]);
    expect(current.error).toBeNull();
    expect(refreshTablePage).toHaveBeenCalledTimes(failureIndex === 0 ? 1 : 2);
  });

  it("applies confirmed changes with original values, then removes and refreshes", async () => {
    mutateMock.mockResolvedValue({ affectedRows: 1, sql: "UPDATE users SET name = ?" });
    const updateTableTab = vi.fn();
    const refreshTablePage = vi.fn();
    const databaseTabs = { updateTableTab } as unknown as ReturnType<typeof useDatabaseTabs>;
    const { result } = renderHook(
      () => useTableRowMutations({ activeTableTab: tab, databaseTabs, refreshTablePage, workspaceId: "ws-1" }),
      { wrapper: createWrapper() },
    );

    await act(() => result.current.applyPendingTableChanges());

    expect(mutateMock.mock.calls[0][0]).toEqual({
      workspaceId: "ws-1",
      connectionId: "conn-1",
      catalog: null,
      schema: null,
      tableName: "users",
      operation: "update",
      values: tab.pendingChanges[0].values,
      primaryKey: tab.pendingChanges[0].primaryKey,
      originalValues: tab.pendingChanges[0].originalValues,
      confirmMutation: true,
    });
    expect(updateTableTab).toHaveBeenCalledTimes(2);
    expect(refreshTablePage).toHaveBeenCalledOnce();
  });
});

it("removes committed pending edits even when activity logging warns", async () => {
  mutateMock.mockResolvedValue({ affectedRows: 1, sql: "UPDATE users", warnings: ["ACTIVITY_RECORD_FAILED"] });
  let current = { ...tab };
  const updateTableTab: ReturnType<typeof useDatabaseTabs>["updateTableTab"] = (_id, patch) => {
    current = { ...current, ...(typeof patch === "function" ? patch(current) : patch) };
  };
  const databaseTabs = { updateTableTab } as unknown as ReturnType<typeof useDatabaseTabs>;
  const refreshTablePage = vi.fn();
  const { result, rerender } = renderHook(() => useTableRowMutations({ activeTableTab: current,
    databaseTabs, refreshTablePage, workspaceId: "ws-1" }), { wrapper: createWrapper() });
  await act(() => result.current.applyPendingTableChanges());
  expect(current.pendingChanges).toEqual([]);
  expect(current.error).toBeNull();
  expect(warningMock).toHaveBeenCalledOnce();
  rerender();
  await act(() => result.current.applyPendingTableChanges());
  expect(mutateMock).toHaveBeenCalledOnce();
});
