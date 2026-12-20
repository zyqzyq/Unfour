// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { databaseRouteVersion, executeDatabaseScript, stopDatabaseScript, type DatabaseScriptResult, type DatabaseStatementResult } from "@unfour/command-client";
import { resetDatabaseTabStore } from "../model/database-tab-state";
import { useDatabaseTabs } from "./useDatabaseTabs";
import { useDatabaseSqlRunner } from "./useDatabaseSqlRunner";

vi.mock("@unfour/command-client", () => ({ executeDatabaseScript: vi.fn(), stopDatabaseScript: vi.fn(), databaseRouteVersion: vi.fn(() => 0) }));
const execute = vi.mocked(executeDatabaseScript);
const stop = vi.mocked(stopDatabaseScript);
beforeEach(() => { resetDatabaseTabStore(); vi.resetAllMocks(); });
afterEach(cleanup);

const FOUR_STATEMENT_SQL = `DROP TABLE IF EXISTS unfour_batch_test;
CREATE TABLE unfour_batch_test (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    score INT NOT NULL
);
INSERT INTO unfour_batch_test (name, score)
VALUES ('alpha', 10), ('beta', 20);
SELECT * FROM unfour_batch_test ORDER BY id;`;

function entry(index: number, status: DatabaseStatementResult["status"]): DatabaseStatementResult {
  return {
    index, status, start: 0, end: 9, sql: `SELECT ${index};`,
    error: status === "failed" ? { code: "DATABASE_ERROR", message: "already exists" } : null,
    result: status === "success" ? {
      columns: [{ name: "n", dataType: "int" }], rows: [[`${index}`]], affectedRows: 0, durationMs: 1,
      safety: { classification: "read", confirmed: true, requiresConfirmation: false, message: null },
    } : null,
  };
}

function renderRunner(workspaceId = "ws") {
  return renderHook(({ workspaceId }) => {
    const tabs = useDatabaseTabs({ workspaceId });
    const runner = useDatabaseSqlRunner({
      activeQueryTab: tabs.activeTab?.kind === "query" ? tabs.activeTab : null,
      databaseTabs: tabs, workspaceId, t: (key) => key,
      recordSuccessfulHistory: vi.fn(), recordFailedHistory: vi.fn(), setConnectionState: vi.fn(),
    });
    return { tabs, runner, tab: tabs.activeTab?.kind === "query" ? tabs.activeTab : null };
  }, { initialProps: { workspaceId } });
}

function setup(sql = "SELECT 1; CREATE TABLE t(n); SELECT 3;") {
  const success = vi.fn();
  const failure = vi.fn();
  const connection = vi.fn();
  const view = renderHook(() => {
    const tabs = useDatabaseTabs({ workspaceId: "ws" });
    const runner = useDatabaseSqlRunner({
      activeQueryTab: tabs.activeTab?.kind === "query" ? tabs.activeTab : null,
      databaseTabs: tabs, workspaceId: "ws", t: (key) => key,
      recordSuccessfulHistory: success, recordFailedHistory: failure, setConnectionState: connection,
    });
    return { tabs, runner, tab: tabs.activeTab?.kind === "query" ? tabs.activeTab : null };
  });
  act(() => { view.result.current.tabs.openQueryTab({ connectionId: "db", sql }); });
  return { ...view, success, failure, connection };
}

describe("SQL runner ownership", () => {
  it.each(["success", "failure"])("releases only its own busy state after a stale route %s", async (outcome) => {
    const { result, success, failure, connection } = setup();
    if (outcome === "success") execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    else execute.mockRejectedValueOnce(new Error("stale"));
    await act(async () => {
      result.current.runner.runSql({ mode: "all" });
      vi.mocked(databaseRouteVersion).mockReturnValue(1);
    });
    expect(result.current.tab).toMatchObject({ executionRunId: null, loading: false, result: null, error: null });
    expect(success).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
    expect(connection).not.toHaveBeenCalled();
  });

  it("keeps the running lock and Stop intent across a controller remount", async () => {
    let fail!: (reason: unknown) => void;
    execute.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    stop.mockResolvedValue(true);
    const initial = setup();
    act(() => initial.result.current.runner.runSql({ mode: "all" }));
    initial.unmount();
    const { result } = renderRunner();
    const running = result.current.runner.sqlRunning;
    act(() => result.current.runner.stopQuery());
    await act(async () => fail({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" }));
    expect(result.current.tab?.pendingConfirmation).toBe(false);
    expect(result.current.tab?.executionNotice).toBe("database.batch.stopped");
    expect(running).toBe(true);
    expect(result.current.runner.sqlRunning).toBe(false);
  });

  it("does not replace a newer run with a late result", async () => {
    const { result, success } = setup();
    execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    await act(async () => {
      result.current.runner.runSql({ mode: "all" });
      result.current.tabs.updateQueryTab(result.current.tab!.id, { executionRunId: "new-run" });
    });
    expect(result.current.tab).toMatchObject({ executionRunId: "new-run", loading: true, result: null });
    expect(success).not.toHaveBeenCalled();
  });

  it("does not offer a late preflight prompt after editing the script", async () => {
    const { result } = setup();
    execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    await act(async () => {
      result.current.runner.runSql({ mode: "all" });
      result.current.tabs.updateQueryTab(result.current.tab!.id, { sql: "SELECT 2" });
    });
    expect(result.current.tab).toMatchObject({
      executionRunId: null, loading: false, pendingConfirmation: false, pendingSqlBatch: null,
      confirmationSql: null, error: null, sql: "SELECT 2", executionNotice: "database.batch.confirmationChanged",
    });
  });

  it("only stops the running tab in its own workspace, even if another tab has the same ID", async () => {
    let finish!: (value: DatabaseScriptResult) => void;
    execute.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    stop.mockResolvedValue(true);
    const { result, rerender } = renderRunner();
    const input = { connectionId: "db", sql: "SELECT 1;" };
    act(() => { result.current.tabs.openQueryTab(input); });
    const owner = result.current.tab!.id;
    act(() => result.current.runner.runSql({ mode: "all" }));
    const runId = result.current.tab!.executionRunId;
    rerender({ workspaceId: "other" });
    act(() => { result.current.tabs.openQueryTab(input); });
    expect(result.current.tab!.id).toBe(owner);
    act(() => result.current.runner.stopQuery());
    expect(stop).not.toHaveBeenCalled();
    expect(result.current.tab!.executionNotice).toBeUndefined();
    act(() => result.current.runner.runSql({ mode: "all" }));
    expect(execute).toHaveBeenCalledTimes(1);
    rerender({ workspaceId: "ws" });
    act(() => { result.current.tabs.openQueryTab(input); });
    act(() => result.current.runner.stopQuery());
    expect(stop).not.toHaveBeenCalled();
    act(() => result.current.tabs.setActiveTabId(owner));
    await act(async () => result.current.runner.stopQuery());
    expect(stop).toHaveBeenCalledExactlyOnceWith("ws", runId);
    await act(async () => finish({ statements: [], stopped: true }));
    expect(result.current.runner.sqlRunning).toBe(false);
    expect(result.current.tab?.executionNotice).toContain("database.batch.stopped");
  });

  it("confirms the original pending batch after a second workspace also receives a prompt", async () => {
    const confirmation = { code: "CONFIRMATION_REQUIRED" };
    execute.mockRejectedValueOnce(confirmation).mockRejectedValueOnce(confirmation)
      .mockResolvedValue({ statements: [], stopped: false });
    const { result, rerender } = renderRunner();
    for (const workspaceId of ["ws", "other"]) {
      rerender({ workspaceId });
      act(() => { result.current.tabs.openQueryTab({ connectionId: "db", sql: "DELETE FROM t;" }); });
      act(() => result.current.runner.runSql({ mode: "all" }));
      await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
    }
    for (const workspaceId of ["ws", "other"]) {
      rerender({ workspaceId });
      await act(async () => result.current.runner.runSql({ resume: true }));
      expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId, confirmMutation: true }));
    }
    expect(execute).toHaveBeenCalledTimes(4);
  });
});

describe("SQL runner outcomes", () => {
  it("sends the full editor SQL for Run All without a cursor", async () => {
    execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    const { result } = setup(FOUR_STATEMENT_SQL);
    act(() => result.current.runner.runSql({ mode: "all" }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      sql: FOUR_STATEMENT_SQL, cursorOffset: undefined, confirmMutation: false,
    }));
  });

  it("sends only the selection SQL for Run Selected", async () => {
    const selected = "DELETE FROM t;";
    execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    const { result } = setup(FOUR_STATEMENT_SQL);
    act(() => result.current.runner.runSql({ sql: selected }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      sql: selected, cursorOffset: undefined, confirmMutation: false,
    }));
  });

  it("does not execute when Run Selected receives empty SQL", () => {
    const { result } = setup(FOUR_STATEMENT_SQL);
    act(() => result.current.runner.runSql({ sql: "   " }));
    expect(execute).not.toHaveBeenCalled();
    expect(result.current.tab?.error).toEqual(expect.objectContaining({ code: "VALIDATION_ERROR" }));
  });

  it("still sends the full editor SQL for Run All when a selection payload is supplied", async () => {
    execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    const { result } = setup(FOUR_STATEMENT_SQL);
    act(() => result.current.runner.runSql({ mode: "all", sql: "DELETE FROM t;", cursorOffset: 15 }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      sql: FOUR_STATEMENT_SQL, cursorOffset: undefined, confirmMutation: false,
    }));
  });

  it("does not leave a late confirmation prompt after Stop", async () => {
    let reject!: (reason: unknown) => void;
    execute.mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }));
    stop.mockResolvedValue(true);
    const { result } = setup();
    act(() => result.current.runner.runSql({ mode: "all" }));
    act(() => result.current.runner.stopQuery());
    await act(async () => reject({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" }));
    expect(result.current.tab?.pendingConfirmation).toBe(false);
    expect(result.current.tab?.error).toBeNull();
    expect(result.current.tab?.executionNotice).toContain("database.batch.stopped");
  });
  it("keeps success results alongside a failed statement, records only executed history, and resets on rerun", async () => {
    const statements = [entry(1, "success"), entry(2, "failed"), entry(3, "skipped")];
    execute.mockResolvedValueOnce({ statements, stopped: false });
    const { result, success, failure } = setup();
    act(() => result.current.runner.runSql({ mode: "all" }));
    await waitFor(() => expect(result.current.tab?.statements).toHaveLength(3));
    expect(result.current.tab?.activeResultIndex).toBe(1);
    expect(result.current.tab?.error).toBeNull();
    expect(success).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledTimes(1);
    act(() => result.current.runner.selectQueryResult(0));
    expect(result.current.tab?.result?.rows).toEqual([["1"]]);
    execute.mockResolvedValueOnce({ statements: [entry(1, "failed"), entry(2, "skipped")], stopped: false });
    act(() => result.current.runner.runSql({ mode: "all" }));
    expect(result.current.tab?.statements).toEqual([]);
    await waitFor(() => expect(result.current.tab?.statements).toHaveLength(2));
    expect(result.current.tab?.results).toEqual([]);
  });

  it("Stop retains the real in-flight result and blocks duplicate or early reruns", async () => {
    let finish!: (value: DatabaseScriptResult) => void;
    execute.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    stop.mockResolvedValue(true);
    const { result, success } = setup();
    act(() => {
      result.current.runner.runSql({ mode: "all" });
      result.current.runner.runSql({ mode: "all" });
    });
    expect(execute).toHaveBeenCalledTimes(1);
    act(() => result.current.runner.stopQuery());
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(result.current.runner.sqlRunning).toBe(true);
    act(() => result.current.runner.runSql({ mode: "all" }));
    expect(execute).toHaveBeenCalledTimes(1);
    await act(async () => finish({ statements: [entry(1, "success"), entry(2, "skipped")], stopped: true }));
    expect(result.current.runner.sqlRunning).toBe(false);
    expect(result.current.tab?.result?.rows).toEqual([["1"]]);
    expect(success).toHaveBeenCalledTimes(1);
    expect(result.current.tab?.executionNotice).toContain("database.batch.stopped");
  });

  it("preflight confirmation produces no history and an edited script is never implicitly confirmed", async () => {
    execute.mockRejectedValue({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const { result, success, failure } = setup();
    act(() => result.current.runner.runSql({ mode: "all" }));
    await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
    expect(success).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
    expect(result.current.tab?.confirmationSql).toContain("CREATE TABLE");
    expect(result.current.tab?.error).toBeNull();
    act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { sql: "DROP TABLE t;" }));
    act(() => result.current.runner.runSql({ resume: true }));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.current.tab?.pendingConfirmation).toBe(false);
    expect(result.current.tab?.executionNotice).toBe("database.batch.confirmationChanged");
    act(() => result.current.runner.runSql({ cancelConfirmation: true }));
    expect(result.current.tab?.sql).toBe("DROP TABLE t;");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("confirms the original row limit after the tab limit changes", async () => {
    execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const { result } = setup("DELETE FROM t;");
    act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { resultRowLimit: 100 }));
    act(() => result.current.runner.runSql({ mode: "all" }));
    await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      confirmMutation: false, limit: 100, sql: "DELETE FROM t;",
    }));
    act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { resultRowLimit: 1000 }));
    execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    act(() => result.current.runner.runSql({ resume: true }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(execute.mock.calls[1][0]).toEqual(expect.objectContaining({
      confirmMutation: true, limit: 100, sql: "DELETE FROM t;",
    }));
    expect(result.current.tab?.pendingConfirmation).toBe(false);
  });

  it("keeps the in-flight row limit when the tab limit changes during execution", async () => {
    let finish!: (value: DatabaseScriptResult) => void;
    execute.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const { result } = setup("SELECT 1;");
    act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { resultRowLimit: 500 }));
    act(() => result.current.runner.runSql({ mode: "all" }));
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      confirmMutation: false, limit: 500, sql: "SELECT 1;",
    }));
    act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { resultRowLimit: 1000 }));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0].limit).toBe(500);
    await act(async () => finish({ statements: [entry(1, "success")], stopped: false }));
    expect(result.current.tab?.resultRowLimit).toBe(1000);
  });

  it("resumes the original Run All script after confirmation", async () => {
    execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const { result } = setup(FOUR_STATEMENT_SQL);
    act(() => result.current.runner.runSql({ mode: "all" }));
    await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
    execute.mockResolvedValueOnce({ statements: [entry(1, "success"), entry(2, "success"), entry(3, "success"), entry(4, "success")], stopped: false });
    act(() => result.current.runner.runSql({ resume: true }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      sql: FOUR_STATEMENT_SQL, cursorOffset: undefined, confirmMutation: false,
    }));
    expect(execute.mock.calls[1][0]).toEqual(expect.objectContaining({
      sql: FOUR_STATEMENT_SQL, cursorOffset: undefined, confirmMutation: true,
    }));
  });

  it("does not execute when connection, schema, or catalog changes during confirmation", async () => {
    for (const patch of [{ connectionId: "other-db" }, { schema: "audit" }, { catalog: "other" }]) {
      execute.mockReset();
      execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
      const { result, unmount } = setup();
      act(() => result.current.runner.runSql({ mode: "all" }));
      await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
      act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, patch));
      act(() => result.current.runner.runSql({ resume: true }));
      expect(execute).toHaveBeenCalledTimes(1);
      expect(result.current.tab?.pendingConfirmation).toBe(false);
      unmount();
      resetDatabaseTabStore();
    }
  });

  it("does not execute a stale confirmation after the workspace changes", async () => {
    execute.mockRejectedValue({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const view = renderHook(({ workspaceId }) => {
      const tabs = useDatabaseTabs({ workspaceId });
      const runner = useDatabaseSqlRunner({
        activeQueryTab: tabs.activeTab?.kind === "query" ? tabs.activeTab : null,
        databaseTabs: tabs, workspaceId, t: (key) => key,
        recordSuccessfulHistory: vi.fn(), recordFailedHistory: vi.fn(), setConnectionState: vi.fn(),
      });
      return { tabs, runner, tab: tabs.activeTab?.kind === "query" ? tabs.activeTab : null };
    }, { initialProps: { workspaceId: "ws" } });
    act(() => { view.result.current.tabs.openQueryTab({ connectionId: "db", sql: "DELETE FROM t;" }); });
    act(() => view.result.current.runner.runSql({ mode: "all" }));
    await waitFor(() => expect(view.result.current.tab?.pendingConfirmation).toBe(true));
    view.rerender({ workspaceId: "other" });
    act(() => view.result.current.runner.runSql({ resume: true }));
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("resumes the original Run Selected SQL instead of the editor or current statement", async () => {
    const selected = "INSERT INTO t VALUES (1); DELETE FROM t;";
    execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const { result } = setup("SELECT 1; INSERT INTO t VALUES (1); DELETE FROM t; SELECT 2;");
    act(() => result.current.runner.runSql({ sql: selected }));
    await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
    execute.mockResolvedValueOnce({ statements: [entry(1, "success"), entry(2, "success")], stopped: false });
    act(() => result.current.runner.runSql({ resume: true }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      sql: selected, cursorOffset: undefined, confirmMutation: false,
    }));
    expect(execute.mock.calls[1][0]).toEqual(expect.objectContaining({
      sql: selected, cursorOffset: undefined, confirmMutation: true,
    }));
  });

  it("does not fallback to another run mode after confirmation is invalidated", async () => {
    const selected = "DELETE FROM t;";
    execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const { result } = setup("SELECT 1; DELETE FROM t; SELECT 2;");
    act(() => result.current.runner.runSql({ sql: selected }));
    await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
    act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { sql: "DROP TABLE t;" }));
    act(() => result.current.runner.runSql({ resume: true }));
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
      sql: selected, cursorOffset: undefined, confirmMutation: false,
    }));
    expect(result.current.tab?.pendingConfirmation).toBe(false);
    expect(result.current.tab?.executionNotice).toBe("database.batch.confirmationChanged");
  });

  it("resumes the original Explain current-statement cursor instead of offset 0", async () => {
    execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const { result } = setup("SELECT 1; DELETE FROM t; SELECT 2;");
    act(() => result.current.runner.runSql({ mode: "current", cursorOffset: 15 }));
    await waitFor(() => expect(result.current.tab?.pendingConfirmation).toBe(true));
    execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    act(() => result.current.runner.runSql({ resume: true }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(execute.mock.calls[0][0].cursorOffset).toBe(15);
    expect(execute.mock.calls[1][0]).toEqual(expect.objectContaining({
      sql: "SELECT 1; DELETE FROM t; SELECT 2;", cursorOffset: 15, confirmMutation: true,
    }));
  });

  it("restores a pending batch after the runner remounts", async () => {
    execute.mockRejectedValueOnce({ code: "CONFIRMATION_REQUIRED", message: "Confirm script" });
    const first = renderRunner();
    act(() => { first.result.current.tabs.openQueryTab({ connectionId: "db", sql: FOUR_STATEMENT_SQL }); });
    act(() => first.result.current.runner.runSql({ mode: "all" }));
    await waitFor(() => expect(first.result.current.tab?.pendingConfirmation).toBe(true));
    first.unmount();
    const second = renderRunner();
    expect(second.result.current.tab?.pendingConfirmation).toBe(true);
    execute.mockResolvedValueOnce({ statements: [entry(1, "success")], stopped: false });
    act(() => second.result.current.runner.runSql({ resume: true }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
    expect(execute.mock.calls[1][0]).toEqual(expect.objectContaining({
      sql: FOUR_STATEMENT_SQL, cursorOffset: undefined, confirmMutation: true,
    }));
  });
});


it("records the execution snapshot when the user switches tabs while SQL is running", async () => {
  let finish!: (value: DatabaseScriptResult) => void;
  execute.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const { result, success, failure } = setup();
  act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { catalog: "analytics", schema: "audit" }));
  act(() => result.current.runner.runSql({ mode: "all" }));
  expect(execute).toHaveBeenCalledWith(expect.objectContaining({ connectionId: "db", catalog: "analytics", schema: "audit" }));
  act(() => result.current.tabs.openQueryTab({ connectionId: "other", catalog: "wrong" }));
  await act(async () => finish({ statements: [entry(1, "success"), entry(2, "failed")], stopped: false }));
  expect(success).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ connectionId: "db", catalog: "analytics", schema: "audit" }));
  expect(failure).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ connectionId: "db", catalog: "analytics", schema: "audit" }));
});

it("records a server-reported default after USE rather than the initial tab catalog", async () => {
  execute.mockResolvedValueOnce({ statements: [{ ...entry(1, "success"), catalog: "initial" }, { ...entry(2, "success"), catalog: "other_db" }], stopped: false });
  const { result, success } = setup("USE other_db; SELECT * FROM users;");
  act(() => result.current.tabs.updateQueryTab(result.current.tab!.id, { catalog: "initial" }));
  act(() => result.current.runner.runSql({ mode: "all" }));
  await waitFor(() => expect(success).toHaveBeenCalledTimes(2));
  expect(success.mock.calls[0][1]).toMatchObject({ catalog: "initial" });
  expect(success.mock.calls[1][1]).toMatchObject({ catalog: "other_db" });
  expect(result.current.tab?.catalog).toBe("initial");
});
