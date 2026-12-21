import { databaseRouteVersion, stopDatabaseScript, type DatabaseConnectionStamp, type DatabaseQueryResult } from "@unfour/command-client";
import { useI18n } from "@unfour/ui";
import { useDatabaseTabs } from "./useDatabaseTabs";
import { useDatabaseTabStore } from "../model/database-tab-state";
import type {
  DatabaseConnectionSessionState,
  DatabaseQueryWorkspaceTab,
  RunSqlOptions,
} from "../model/types";

import { canConfirmBatch, createSqlBatch, executeSqlBatch, sqlAwaitingConfirmation, type SqlBatchState } from "../model/run-sql-batch";
import { describeDatabaseError, isConfirmationRequired } from "../result-utils";

// The runner is shared by the window. A tab owns both the running lock and
// Stop intent even while its controller is unmounted.
function hasRunningQuery(state: ReturnType<typeof useDatabaseTabStore.getState>) {
  return Object.values(state.byWorkspace).some(({ tabs }) =>
    tabs.some((tab) => tab.kind === "query" && Boolean(tab.executionRunId)));
}

export function useDatabaseSqlRunner({
  activeQueryTab,
  expectedConnection,
  databaseTabs,
  recordFailedHistory,
  recordSuccessfulHistory,
  setConnectionState,
  t,
  workspaceId,
}: {
  activeQueryTab: DatabaseQueryWorkspaceTab | null;
  expectedConnection?: DatabaseConnectionStamp;
  databaseTabs: ReturnType<typeof useDatabaseTabs>;
  recordFailedHistory: (
    error: unknown,
    execution: { connectionId: string | null; catalog?: string | null; schema?: string | null; sql: string } | null,
  ) => void;
  recordSuccessfulHistory: (
    result: DatabaseQueryResult,
    execution: { connectionId: string | null; catalog?: string | null; schema?: string | null; sql: string } | null,
  ) => void;
  setConnectionState: (
    connectionId: string,
    patch: Partial<DatabaseConnectionSessionState>,
  ) => void;
  t: ReturnType<typeof useI18n>["t"];
  workspaceId: string;
}) {
  const sqlRunning = useDatabaseTabStore(hasRunningQuery);

  // The controller can be remounted or retargeted while Rust is still running.
  // A changed route invalidates the output, but the owner still needs to settle.
  function currentRunTab(batch: SqlBatchState) {
    const tab = useDatabaseTabStore.getState().byWorkspace[workspaceId]?.tabs.find((item) => item.id === batch.tabId);
    if (tab?.kind !== "query" || tab.executionRunId !== batch.input.runId) return;
    if (tab.connectionId === batch.input.connectionId && tab.resultConnection === batch.input.expectedConnection &&
      (batch.routeVersion ?? 0) === databaseRouteVersion(workspaceId, batch.input.connectionId)) return tab;
    databaseTabs.updateQueryTab(tab.id, { executionRunId: null, stopRequested: false, loading: false, executionNotice: null });
  }

  async function runSqlBatch(batch: SqlBatchState, confirmed: boolean) {
    databaseTabs.updateQueryTab(batch.tabId, {
      error: null, loading: true, pendingConfirmation: false, pendingSqlBatch: null,
      result: null, results: [], statements: [], activeResultIndex: 0, resultTab: "results",
      executionNotice: null,
      resultConnection: batch.input.expectedConnection,
      executionRunId: batch.input.runId, stopRequested: false, confirmationSql: null,
    });
    try {
      const output = await executeSqlBatch(batch, confirmed);
      if (!currentRunTab(batch)) return;
      const results = output.statements.flatMap((entry) => entry.result ? [entry.result] : []);
      const failedIndex = output.statements.findIndex((entry) => entry.status === "failed");
      const index = failedIndex >= 0 ? failedIndex : Math.max(0, results.length - 1);
      const selected = output.statements[index];
      databaseTabs.updateQueryTab(batch.tabId, {
        activeResultIndex: index, error: null, loading: false, pendingConfirmation: false,
        result: selected?.result ?? null, results, statements: output.statements, resultTab: "results",
        executionNotice: [t(output.stopped ? "database.batch.stopped" : "database.batch.sessionEnded"), ...(output.warnings ?? []).map((key) => t(key))].join(" "),
        executionRunId: null, stopRequested: false,
      });
      for (const entry of output.statements) {
        const execution = { connectionId: batch.input.connectionId, catalog: entry.catalog === undefined ? batch.input.catalog : entry.catalog, schema: batch.input.schema, sql: entry.sql };
        if (entry.result) recordSuccessfulHistory(entry.result, execution);
        if (entry.status === "failed") recordFailedHistory(entry.error, execution);
      }
      const failed = output.statements.find((entry) => entry.status === "failed");
      setConnectionState(batch.input.connectionId, { status: "connected", message: null });
      if (failed) updateConnectionError(batch.input.connectionId, failed.error);
    } catch (error) {
      const tab = currentRunTab(batch);
      if (!tab) return;
      const preflight = isConfirmationRequired(error);
      const confirmation = preflight && !tab.stopRequested && canConfirmBatch(batch, tab, workspaceId);
      databaseTabs.updateQueryTab(batch.tabId, {
        // CONFIRMATION_REQUIRED is a preflight prompt, not an execution failure.
        error: preflight ? null : error,
        loading: false, pendingConfirmation: confirmation, pendingSqlBatch: confirmation ? batch : null,
        resultTab: "results",
        executionNotice: preflight && !confirmation
          ? t(tab.stopRequested ? "database.batch.stopped" : "database.batch.confirmationChanged") : null,
        executionRunId: null, stopRequested: false, confirmationSql: confirmation ? sqlAwaitingConfirmation(batch, error) : null,
      });
      // Preflight/transport failures are not statement executions.
      if (!preflight) updateConnectionError(batch.input.connectionId, error);
    }
  }

  function updateConnectionError(connectionId: string, error: unknown) {
    const description = describeDatabaseError(error);
    if (["connection", "network"].includes(description.category)) {
      setConnectionState(connectionId, { message: description.message, status: "failed" });
    }
  }

  function runSql(options?: string | RunSqlOptions) {
    if (!activeQueryTab || activeQueryTab.loading || hasRunningQuery(useDatabaseTabStore.getState())) return;
    const request = typeof options === "string" ? { mode: "current" as const, sql: options } : options ?? {};
    if (request.cancelConfirmation) {
      discardConfirmation(activeQueryTab.id);
      return;
    }
    if (request.resume) {
      const pending = activeQueryTab.pendingConfirmation && activeQueryTab.pendingSqlBatch;
      if (pending && canConfirmBatch(pending, activeQueryTab, workspaceId)) {
        void runSqlBatch(pending, true);
        return;
      }
      discardConfirmation(activeQueryTab.id, { executionNotice: t("database.batch.confirmationChanged") });
      return;
    }
    const sqlToRun = request.mode === "all" ? activeQueryTab.sql : (request.sql ?? activeQueryTab.sql);
    if (!activeQueryTab.connectionId || !sqlToRun.trim()) {
      databaseTabs.updateQueryTab(activeQueryTab.id, {
        error: { code: "VALIDATION_ERROR", message: t(activeQueryTab.connectionId ? "database.errors.sqlEmpty" : "database.errors.selectBeforeRun") },
        pendingConfirmation: false, pendingSqlBatch: null, confirmationSql: null, resultTab: "results",
      });
      return;
    }
    void runSqlBatch(createSqlBatch(activeQueryTab, request, workspaceId, expectedConnection), false);
  }

  function discardConfirmation(tabId: string, extra: { executionNotice?: string } = {}) {
    databaseTabs.updateQueryTab(tabId, {
      error: null, pendingConfirmation: false, pendingSqlBatch: null, confirmationSql: null, ...extra,
    });
  }

  function clearSql() {
    if (!activeQueryTab || activeQueryTab.loading || hasRunningQuery(useDatabaseTabStore.getState())) return;
    databaseTabs.updateQueryTab(activeQueryTab.id, {
      activeResultIndex: 0, error: null, pendingConfirmation: false, pendingSqlBatch: null,
      result: null, results: [], statements: [], executionNotice: null, confirmationSql: null, sql: "",
    });
  }

  function selectQueryResult(index: number) {
    if (!activeQueryTab) return;
    const statement = activeQueryTab.statements?.[index];
    const result = statement ? statement.result : activeQueryTab.results[index];
    if (!statement && !result) return;
    databaseTabs.updateQueryTab(activeQueryTab.id, { activeResultIndex: index, result: result ?? null });
  }

  function stopQuery() {
    // A shared runner limits concurrency, but the visible tab owns Stop.
    // The tab also retains its run ID if this controller was remounted.
    const runId = activeQueryTab?.executionRunId;
    if (!activeQueryTab || !runId) return;
    const tabId = activeQueryTab.id;
    const owner = useDatabaseTabStore.getState().byWorkspace[workspaceId]?.tabs.find((item) => item.id === tabId);
    if (owner?.kind !== "query" || owner.executionRunId !== runId) return;
    const showRetry = () => databaseTabs.updateQueryTab(tabId, (tab) => tab.executionRunId === runId
      ? { executionNotice: t("database.batch.stopRetry") } : {});
    databaseTabs.updateQueryTab(tabId, { stopRequested: true, executionNotice: t("database.batch.stopping") });
    void stopDatabaseScript(workspaceId, runId).then((accepted) => {
      if (!accepted) showRetry();
    }, showRetry);
  }

  return { clearSql, runSql, selectQueryResult, sqlRunning, stopQuery };
}
