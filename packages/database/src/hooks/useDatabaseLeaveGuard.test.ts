// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { saveSavedSql } from "@unfour/command-client";
import type { RegisterLeaveGuard } from "@unfour/workspace-core";
import { resetDatabaseTabStore, useDatabaseTabStore } from "../model/database-tab-state";
import { useDatabaseLeaveGuard } from "./useDatabaseLeaveGuard";
import { savedSqlQueryKey, useSavedSql } from "./useSavedSql";

vi.mock("@unfour/ui", () => ({ useFeedbackErrorHandler: () => vi.fn(), useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("@unfour/command-client", () => ({ saveSavedSql: vi.fn() }));
const client = new QueryClient();
const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
afterEach(() => { cleanup(); client.clear(); resetDatabaseTabStore(); vi.restoreAllMocks(); });

function mount() {
  let guard!: Parameters<RegisterLeaveGuard>[0];
  const remove = vi.fn();
  const register: RegisterLeaveGuard = (callback) => { guard = callback; return remove; };
  const hook = renderHook(({ savingRowsIn }: { savingRowsIn?: string }) => useDatabaseLeaveGuard(register, "A", savingRowsIn), {
    initialProps: {}, wrapper,
  });
  return { ...hook, guard: () => guard, remove };
}

it("reads all workspaces on close and selects a draft without running SQL or exposing cell values", () => {
  const { guard, unmount, remove } = mount();
  const store = useDatabaseTabStore.getState();
  const query = store.openQueryTab("A", { sql: "select 1" });
  const table = store.openTableTab("B", "connection", {
    catalog: "app", schema: "public", name: "private_table", kind: "table", columns: [],
  });
  expect(guard()("window")).toEqual([]);
  store.updateQueryTab("A", query, { sql: "select 'private_query'" });
  store.openQueryTab("A");
  store.updateTableTab("B", table, { pendingChanges: [{
    id: "update:1", operation: "update", rowKey: "1", originalValues: [], primaryKey: [],
    values: [{ column: "name", mode: "value", value: "private_cell" }],
  }] });
  expect(guard()("workspace")).toEqual([]);
  expect(guard()("delete").map((item) => item.workspaceId)).toEqual(["A"]);
  const items = guard()("window");
  expect(items.map((item) => item.workspaceId)).toEqual(["A", "B"]);
  expect(items[0].id).toBe(query);
  expect(JSON.stringify(items)).not.toContain("private");
  items[0].review?.();
  expect(useDatabaseTabStore.getState().byWorkspace.A.activeTabId).toBe(query);
  expect(guard()("window")).toHaveLength(2);
  store.updateQueryTab("A", query, { sqlBaseline: "select 'private_query'" });
  store.updateTableTab("B", table, { pendingChanges: [] });
  expect(guard()("window")).toEqual([]);
  unmount();
  expect(remove).toHaveBeenCalledOnce();
});

it("attributes a row save and running query to the workspace where they started", () => {
  const { guard, rerender } = mount();
  const store = useDatabaseTabStore.getState();
  const query = store.openQueryTab("B");
  store.updateQueryTab("B", query, { loading: true, executionRunId: "run" });
  rerender({ savingRowsIn: "B" });
  expect(guard()("window")).toMatchObject([{ workspaceId: "B", busy: true }, { workspaceId: "B", running: true }]);
  expect(guard()("workspace")).toEqual([]);
  expect(guard()("delete")).toEqual([]);
  store.updateQueryTab("B", query, { loading: false, executionRunId: null, pendingConfirmation: true });
  rerender({});
  expect(guard()("window")).toEqual([]);
});

it("guards the owning table before edits have reached pending changes", () => {
  const { result, guard } = mount();
  const id = useDatabaseTabStore.getState().openTableTab("A", "db", {
    catalog: null, schema: null, name: "private", kind: "table", columns: [],
  });
  const stop = result.current(id);
  for (const reason of ["window", "workspace", "delete"] as const) {
    expect(guard()(reason)).toMatchObject([{ workspaceId: "A", label: "database.leaveTable" }]);
  }
  stop();
  expect(guard()("window")).toEqual([]);
});

it("blocks deletion of the owning workspace until the SQL batch settles", () => {
  const { guard } = mount();
  const store = useDatabaseTabStore.getState();
  const id = store.openQueryTab("A");
  store.updateQueryTab("A", id, { executionRunId: "run" });
  expect(guard()("delete")).toMatchObject([{ workspaceId: "A", busy: true, running: true }]);
  expect(guard()("window")).toMatchObject([{ workspaceId: "A", busy: false, running: true }]);
  store.updateQueryTab("A", id, { executionRunId: null });
  expect(guard()("delete")).toEqual([]);
});

it("guards an unmounted editor's SQL save in another workspace only until the write settles", async () => {
  const { guard } = mount();
  useDatabaseTabStore.getState().openQueryTab("B");
  const editor = renderHook(() => useSavedSql("B", { active: false }), { wrapper });
  const input = { workspaceId: "B", connectionId: null, name: "SQL", sql: "select 1" };
  let finishWrite!: () => void;
  vi.mocked(saveSavedSql).mockImplementationOnce(() => new Promise((resolve) => {
    finishWrite = () => resolve({ ...input, id: "saved", catalog: null, schema: null, createdAt: "", updatedAt: "" });
  }));
  let finishRefresh!: () => void;
  const refresh = vi.spyOn(client, "invalidateQueries").mockImplementationOnce(() =>
    new Promise((resolve) => { finishRefresh = resolve; }));
  const saving = editor.result.current.save(input);
  await waitFor(() => expect(saveSavedSql).toHaveBeenCalledWith(input));
  editor.unmount();
  expect(guard()("window")).toMatchObject([{ workspaceId: "B", busy: true }]);
  expect(guard()("delete")).toEqual([]);
  await act(async () => finishWrite());
  await waitFor(() => expect(refresh).toHaveBeenCalledWith({ queryKey: savedSqlQueryKey("B") }));
  expect(guard()("window")).toEqual([]);
  finishRefresh();
  await saving;
});
