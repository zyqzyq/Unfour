import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { connectionTemporaryHandle, databaseActionContext, databaseConnectionStamp, type DatabaseConnection, type DatabaseTable } from "@unfour/command-client";
import { onWorkspaceDeleted, useWorkspaceStore } from "@unfour/workspace-core";
import {
  ConfirmDialog,
  EditorHistoryScope,
  useI18n,
} from "@unfour/ui";
import { DatabaseTestResultDialog } from "./components/DatabaseTestResultDialog";
import { DatabaseModuleToolbar } from "./components/DatabaseModuleToolbar";
import { DatabaseConnectionErrorBanner } from "./components/DatabaseConnectionErrorBanner";
import { DatabaseConnectionEditor } from "./components/DatabaseConnectionEditor";
import { DatabaseWorkspace } from "./components/DatabaseWorkspace";
import { RecentSql } from "./components/RecentSql";
import { DatabaseStart } from "./components/DatabaseStart";
import { useDatabaseConnections } from "./hooks/useDatabaseConnections";
import { useDatabaseConnectionMutations } from "./hooks/useDatabaseConnectionMutations";
import { useDatabaseWorkspaceController } from "./hooks/useDatabaseWorkspaceController";
import { queryDocumentId, resetDatabaseTabStore, useDatabaseTabStore } from "./model/database-tab-state";
import { useDatabaseTabs } from "./hooks/useDatabaseTabs";
import { useDatabaseLeaveGuard } from "./hooks/useDatabaseLeaveGuard";
import { MAX_HISTORY_ENTRIES, useQueryHistory } from "./hooks/useQueryHistory";
import { useSavedSql } from "./hooks/useSavedSql";
import { useTableStructure } from "./hooks/useTableStructure";
import { useDatabaseQueryContext, useDatabaseTabSelection } from "./hooks/useDatabaseTabSynchronization";
import { EMPTY_CONNECTION_STATES, useDatabaseConnectionStore } from "./model/database-connection-state";
import { databaseExecutionTarget, emptyDatabaseConnectionForm } from "./model/database-credentials";
import type { DatabaseConnectionSessionState } from "./model/types";
import { useDatabaseConnectionForm } from "./hooks/useDatabaseConnectionForm";
import type { DatabasePageProps } from "./model/database-page";
import { useDatabaseActiveContext, useDatabaseActiveTableEditing, useDatabaseContextOptions } from "./hooks/useDatabaseActiveContext";
import { useDatabaseShellIntegration } from "./hooks/useDatabaseShellIntegration";
import { useDatabaseTreeController, useDatabaseTreeRootLoading, useDatabaseTreeSynchronization } from "./hooks/useDatabaseTreeController";
import { useRedisWorkspace } from "./redis/useRedisWorkspace";

const DEFAULT_PREVIEW_PAGE_SIZE = 100;
type DisplayedDefinition = { stamp: string; target: string | null; driver: DatabaseConnection["driver"] };

export function DatabasePage({
  registerLeaveGuard,
  active = true,
  onCreateRedisFlow,
  onShellSidebarChange,
  onShellStatusBarChange,
  statusBarRightAccessory,
  workspaceName,
  workspaceId,
}: DatabasePageProps) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const {
    selectedDatabaseConnectionId: selectedConnectionId,
    setSelectedDatabaseConnection,
  } = useWorkspaceStore();
  const databaseTabs = useDatabaseTabs({
    formatQueryTitle: (index) => t("database.editor.queryTitle", { index }),
    workspaceId,
  });
  useEffect(() => onWorkspaceDeleted(resetDatabaseTabStore), []);
  const byWorkspace = useDatabaseTabStore((state) => state.byWorkspace);
  const open = new Set(Object.entries({ ...byWorkspace, [workspaceId]: databaseTabs })
    .flatMap(([id, { tabs }]) => tabs.filter((tab) => tab.kind === "query").map((tab) => queryDocumentId(id, tab.id))));
  const connectionStates = useDatabaseConnectionStore(
    (state) => state.byWorkspace[workspaceId] ?? EMPTY_CONNECTION_STATES,
  );
  const setConnectionStateAction = useDatabaseConnectionStore((state) => state.setConnectionState);
  const pruneConnectionsAction = useDatabaseConnectionStore((state) => state.pruneConnections);
  const removeConnectionAction = useDatabaseConnectionStore((state) => state.removeConnection);
  // Bind the workspace id so the existing call sites keep their original
  // `(connectionId, patch)` / `(connectionId)` signatures.
  const setConnectionState = useCallback(
    (connectionId: string, patch: Partial<DatabaseConnectionSessionState>) =>
      setConnectionStateAction(workspaceId, connectionId, patch),
    [setConnectionStateAction, workspaceId],
  );
  const removeConnection = (connectionId: string) => removeConnectionAction(workspaceId, connectionId);
  const [selectedTable, setSelectedTable] = useState<DatabaseTable | null>(null);
  const connectionsQuery = useDatabaseConnections(workspaceId, { active });
  const queryHistoryQuery = useQueryHistory(workspaceId, MAX_HISTORY_ENTRIES, { active });
  const savedSqlQuery = useSavedSql(workspaceId, { active });
  const connections = useMemo(
    () => (connectionsQuery.data ?? []).filter((item) => item.workspaceId === workspaceId && !item.deletedAt),
    [connectionsQuery.data, workspaceId],
  );
  const activeTab = databaseTabs.activeTab;
  const redis = useRedisWorkspace(workspaceId, active);
  const activeRedis = activeTab?.kind === "redis" ? redis.connections.find((c) => c.id === activeTab.connectionId) : undefined;
  const context = useDatabaseActiveContext({
    active,
    activeTab,
    connections,
    connectionStates,
    selectedConnectionId,
    selectedTable,
  });
  const { activeQueryTab, activeTableTab, selectedConnection, selectedConnectionStatus } = context;
  const {
    editorOpen,
    setEditorOpen,
    testResult,
    setTestResult,
    password,
    setPassword,
    form,
    setForm,
    hydrateFormFromConnection,
    externalChange,
    reloadLatest,
  } = useDatabaseConnectionForm(workspaceId, selectedConnectionId, selectedConnection);
  const tree = useDatabaseTreeController({
    schemaEnabled: context.schemaEnabled,
    selectedConnection,
    selectedConnectionId,
    workspaceId,
  });
  const { catalogOptions, schemaOptions } = useDatabaseContextOptions({
    activeQueryConnection: context.activeQueryConnection,
    activeQueryTab,
    catalogNames: tree.catalogsQuery.data,
    treeModel: tree.treeModel,
  });
  const structureQuery = useTableStructure({
    context: activeTableTab && context.activeTableConnection ? {
      ...databaseActionContext(workspaceId, activeTableTab.connectionId, context.activeTableConnection),
      ...(activeTableTab.expectedConnection && { expectedConnection: activeTableTab.expectedConnection, routeVersion: activeTableTab.routeVersion }),
    } : undefined,
    connectionId: activeTableTab?.connectionId ?? null,
    enabled: context.structureEnabled,
    table: activeTableTab?.table ?? null,
    workspaceId,
  });
  useDatabaseTabSelection(activeTab, setSelectedDatabaseConnection, setSelectedTable);

  useEffect(() => {
    if (selectedConnectionId && !connections.some((connection) => connection.id === selectedConnectionId)) {
      setSelectedDatabaseConnection(null);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clearing derived state when parent selection is removed
      setSelectedTable(null);
    }

    // Drop state for connections that no longer exist. Read from the store
    // directly (not a hook selector) so this effect does not re-run on every
    // connection-state change and loop.
    const liveIds = new Set(connections.map((connection) => connection.id));
    const current = useDatabaseConnectionStore.getState().byWorkspace[workspaceId] ?? {};
    if (Object.keys(current).some((id) => !liveIds.has(id))) {
      pruneConnectionsAction(workspaceId, liveIds);
    }
  }, [connections, selectedConnectionId, setSelectedDatabaseConnection, workspaceId, pruneConnectionsAction]);

  useDatabaseTreeSynchronization(tree, {
    schemaEnabled: context.schemaEnabled,
    selectedConnectionId,
    setConnectionState,
  });
  useDatabaseQueryContext(activeTab, tree.treeModel, context.activeQueryConnection?.driver === "sqlite" ? null : context.activeQueryConnection?.database, databaseTabs.updateQueryTab);

  function resetRouteViews(id: string, previous?: DisplayedDefinition, renamed?: DatabaseConnection) {
    for (const family of ["database-schema", "database-catalogs", "database-table-structure"]) {
      queryClient.removeQueries({ queryKey: [family, workspaceId, id] });
    }
    tree.setCatalogNamesByConn((old) => Object.fromEntries(Object.entries(old).filter(([key]) => key !== id)));
    tree.setTreeSchemaCache((old) => Object.fromEntries(Object.entries(old).filter(([key]) => !key.startsWith(id + "::"))));
    tree.setTreeErrors((old) => Object.fromEntries(Object.entries(old).filter(([key]) => key !== "names::" + id && !key.startsWith(id + "::"))));
    for (const tab of databaseTabs.tabs) {
      if (tab.connectionId !== id) continue;
      if (tab.kind === "table" && !tab.detachedDriver) {
        if (renamed && previous && JSON.stringify(tab.expectedConnection) === previous.stamp && !tab.loading) {
          databaseTabs.updateTableTab(tab.id, databaseActionContext(workspaceId, id, renamed));
        } else if (tab.pendingChanges.length) {
          // Keep the draft available for copying, never retarget it to a
          // different connection. Normal close still asks before discarding.
          databaseTabs.updateTableTab(tab.id, {
            detachedDriver: previous?.driver ?? tab.sourceDriver ?? connections.find((item) => item.id === id)?.driver ?? "sqlite",
            queryResult: null, tableView: null, loading: false,
          });
        } else {
          databaseTabs.closeTab(tab.id);
        }
      }
      if (tab.kind === "query") databaseTabs.updateQueryTab(tab.id, { resultConnection: undefined, result: null, results: [], statements: [],
        error: null, pendingConfirmation: false, pendingSqlBatch: null, confirmationSql: null, executionNotice: null });
    }
    setSelectedTable(null);
  }
  const lastDefinitions = useRef(new Map<string, DisplayedDefinition>());
  useLayoutEffect(() => {
    const next = new Map<string, DisplayedDefinition>();
    for (const connection of connections) {
      const key = JSON.stringify([workspaceId, connection.id]);
      const stamp = JSON.stringify(databaseConnectionStamp(connection));
      const old = lastDefinitions.current.get(key);
      const target = databaseExecutionTarget(connection);
      next.set(key, { stamp, target, driver: connection.driver });
      if (old && old.stamp !== stamp) {
        resetRouteViews(connection.id, old, old.target === target ? connection : undefined);
      } else if (!old && databaseTabs.tabs.some((tab) => {
        if (tab.connectionId !== connection.id || tab.kind === "redis") return false;
        const expected = tab.kind === "query" ? tab.pendingSqlBatch?.input.expectedConnection ?? tab.resultConnection
          : !tab.detachedDriver && tab.expectedConnection;
        return expected && JSON.stringify(expected) !== stamp;
      })) {
        // Workspace tabs outlive DatabasePage. Review stale data even when a
        // different workspace was open at the time the definition changed.
        resetRouteViews(connection.id);
      }
    }
    lastDefinitions.current = next;
  });

  const {
    deleteConfirm,
    deleteMutation,
    duplicateMutation,
    saveMutation,
    setDeleteConfirm,
    testInputMutation,
    testMutation,
  } = useDatabaseConnectionMutations({
    databaseTabs,
    editorOpen,
    form,
    hydrateFormFromConnection,
    queryClient,
    removeConnection,
    onRouteChanged: resetRouteViews,
    selectedConnectionId,
    setConnectionState,
    setEditorOpen,
    setSelectedDatabaseConnection,
    setSelectedTable,
    setTestResult,
    t,
    workspaceId,
  });

  const {
    applyTableFilter,
    applyPendingTableChanges,
    applyTableSort,
    browseMutation,
    browseTablePage,
    canTest,
    changeQueryContext,
    clearSql,
    connectConnection,
    deleteSavedSql,
    designTable,
    disconnectConnection,
    handleEditConnection,
    handleNewConnection,
    handleSelectResultTab,
    handleSelectStructureTab,
    handleSelectTableSegment,
    handleTablePageChange,
    loadCatalogSchema,
    loadConnectionRoot,
    loadHistoryEntry,
    loadSqlIntoEditor,
    openSavedSql,
    previewSelectedTable,
    refreshActiveSchema,
    refreshConnectionSchema,
    refreshConnectionsAndSchema,
    rowMutation,
    runSql,
    selectConnection,
    selectDatabaseTab,
    selectQueryConnection,
    selectQueryResult,
    selectTable,
    showQueryHistory,
    sqlRunning,
    startNewQuery,
    stopQuery,
    submitConnection,
    testConnectionInput,
    updateActiveSql,
    updateResultRowLimit,
    updateForm,
  } = useDatabaseWorkspaceController({
    activeQueryTab,
    activeTableTab,
    catalogNamesByConn: tree.catalogNamesByConn,
    connectionStates,
    connections,
    databaseTabs,
    editorOpen,
    form,
    hydrateFormFromConnection,
    password,
    queryClient,
    queryHistoryQuery,
    saveMutation,
    savedSqlQuery,
    selectedConnection,
    selectedConnectionId,
    selectedConnectionStatus,
    selectedTable,
    setCatalogNamesByConn: tree.setCatalogNamesByConn,
    setConnectionState,
    setEditorOpen,
    setForm,
    setPassword,
    setSelectedDatabaseConnection,
    setSelectedTable,
    setTestResult,
    setTreeErrors: tree.setTreeErrors,
    setTreeLoadingKeys: tree.setTreeLoadingKeys,
    setTreeSchemaCache: tree.setTreeSchemaCache,
    t,
    testInputMutation,
    testMutation,
    treeLoadingKeys: tree.treeLoadingKeys,
    treeSchemaCache: tree.treeSchemaCache,
    workspaceId,
  });

  useDatabaseTreeRootLoading({ active, connections, connectionStates, loadConnectionRoot });
  const executePending = sqlRunning || browseMutation.isPending || rowMutation.isPending;
  const trackTableDraft = useDatabaseLeaveGuard(registerLeaveGuard, workspaceId, rowMutation.isPending ? rowMutation.variables?.workspaceId : undefined);
  useDatabaseShellIntegration({
    active,
    activeRedis,
    redisListFailed: redis.query.isError,
    redisConnections: redis.connections,
    redisActions: redis.actions,
    catalogNamesByConn: tree.catalogNamesByConn,
    connections,
    connectionStates,
    executePending,
    onShellSidebarChange,
    onShellStatusBarChange,
    savedSql: savedSqlQuery.saved,
    selectedConnectionId,
    selectedTableId: context.selectedTableId,
    sidebarActions: {
      connect: connectConnection,
      delete: setDeleteConfirm,
      deleteSavedSql,
      designTable,
      disconnect: disconnectConnection,
      duplicate: (connection) => duplicateMutation.mutate(connection),
      edit: handleEditConnection,
      newConnection: handleNewConnection,
      newQuery: (connection, catalog) => startNewQuery(connection?.id, catalog),
      openSavedSql,
      previewTable: (connectionId, table) =>
        browseTablePage(connectionId, table, 0, DEFAULT_PREVIEW_PAGE_SIZE),
      refresh: () => { refreshConnectionsAndSchema(); void redis.query.refetch(); },
      refreshSchema: refreshConnectionSchema,
      selectConnection: (connection) => selectConnection(connection.id),
      selectTable,
      toggleCatalog: loadCatalogSchema,
      toggleConnection: loadConnectionRoot,
      useSql: loadSqlIntoEditor,
    },
    statusBarRightAccessory,
    toolbarConnection: context.toolbarConnection,
    toolbarSession: context.toolbarSession,
    treeErrors: tree.treeErrors,
    treeLoadingKeys: tree.treeLoadingKeys,
    treeSchemaCache: tree.treeSchemaCache,
    workspaceId,
    workspaceName,
  });
  const tableEditing = useDatabaseActiveTableEditing({
    applyPendingChanges: applyPendingTableChanges,
    connection: context.activeTableConnection,
    connected: context.activeTableStatus === "connected",
    mutationPending: rowMutation.isPending,
    tab: activeTableTab,
    updateTableTab: databaseTabs.updateTableTab,
  });

  const recent = active && <RecentSql key={workspaceId}
    entries={queryHistoryQuery.isError ? [] : queryHistoryQuery.entries}
    saved={savedSqlQuery.saved}
    onHistory={loadHistoryEntry} onSaved={openSavedSql} onShowHistory={showQueryHistory}
  />;

  // Only replace an unused initial workspace. Existing drafts, results, errors
  // and multiple tabs must remain reachable even when connections disappear.
  const showConnectionStart = connections.length === 0 && redis.connections.length === 0 && databaseTabs.tabs.length <= 1 &&
    databaseTabs.tabs.every((tab) => tab.kind === "query" && !tab.connectionId &&
      !tab.sql.trim() && !tab.sqlBaseline?.trim() && tab.resultTab === "results" && !tab.pendingSqlBatch &&
      !tab.result && !tab.results.length && !tab.statements?.length && !tab.error &&
      !tab.loading && !tab.pendingConfirmation && !tab.executionNotice);

  return (
    <EditorHistoryScope open={open}>
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-[var(--u-color-surface)]">
      {showConnectionStart ? <DatabaseStart
        recent={recent}
        pending={connectionsQuery.isPending || redis.query.isPending}
        failed={connectionsQuery.isError || redis.query.isError}
        refreshing={connectionsQuery.isFetching || redis.query.isFetching}
        onRetry={() => { void connectionsQuery.refetch(); void redis.query.refetch(); }}
        onCreate={handleNewConnection}
      /> : <>
      {activeTab?.kind !== "redis" && <DatabaseModuleToolbar
        recent={recent}
        connectionStatus={context.toolbarConnectionStatus}
        onNewQuery={startNewQuery}
        selectedConnectionName={context.toolbarConnection?.name ?? null}
        temporaryHandle={connectionTemporaryHandle("database", workspaceId, context.toolbarConnection?.id)}
      />}
      <div className="flex min-h-0 flex-1 flex-col">
        {activeTab?.kind !== "redis" && selectedConnection && selectedConnectionStatus === "failed" ? (
          <DatabaseConnectionErrorBanner
            connectionName={selectedConnection.name}
            message={context.selectedSession?.message}
            onEdit={() => handleEditConnection(selectedConnection)}
            onRetry={() => connectConnection(selectedConnection)}
          />
        ) : null}
        <DatabaseWorkspace
          key={workspaceId}
          onCreateRedisFlow={onCreateRedisFlow}
          redisConnections={redis.connections}
          redisPending={redis.query.isPending}
          redisListFailed={redis.query.isError}
          onRefreshRedisConnections={() => redis.query.refetch({ throwOnError: true })}
          active={active}
          activeTab={activeTab}
          activeTabId={databaseTabs.activeTabId}
          connections={connections}
          executePending={executePending}
          historyCount={queryHistoryQuery.entries.length}
          workspaceName={workspaceName ?? workspaceId}
          catalogOptions={catalogOptions}
          onChangeQueryContext={changeQueryContext}
          onClearSql={clearSql}
          onCloseTab={databaseTabs.closeTab}
          onPreviewSelectedTable={previewSelectedTable}
          onRefreshSchema={refreshActiveSchema}
          onReorderTabs={databaseTabs.reorderTabs}
          onResultRowLimitChange={updateResultRowLimit}
          onRun={runSql}
          onSelectConnection={(connectionId) => selectQueryConnection(connectionId || null)}
          onSelectResultSet={selectQueryResult}
          queryCatalog={activeQueryTab?.catalog ?? null}
          querySchema={activeQueryTab?.schema ?? null}
          schemaOptions={schemaOptions}
          onSelectHistory={loadHistoryEntry}
          onSelectResultTab={handleSelectResultTab}
          onSelectStructureTab={handleSelectStructureTab}
          onSelectTab={selectDatabaseTab}
          onSelectTableSegment={handleSelectTableSegment}
          onShowHistory={showQueryHistory}
          onOpenSavedSql={openSavedSql}
          onSqlChange={updateActiveSql}
          onStop={stopQuery}
          onTableFilter={applyTableFilter}
          onTablePageChange={handleTablePageChange}
          onTableSort={applyTableSort}
          schema={tree.visibleSchema}
          schemaError={tree.schemaQuery.error}
          structure={structureQuery.data}
          structureError={structureQuery.error}
          structureLoading={context.structureEnabled && structureQuery.isFetching}
          tableEditing={tableEditing && activeTableTab ? {
            ...tableEditing, trackDraft: () => trackTableDraft(activeTableTab.id),
          } : null}
          tabs={databaseTabs.tabs}
          workspaceId={workspaceId}
        />
      </div>
      </>}
      {editorOpen && <DatabaseConnectionEditor
        externalChange={externalChange}
        onReload={reloadLatest}
        canTest={canTest}
        error={saveMutation.error}
        form={form}
        key={workspaceId}
        onClose={() => {
          setEditorOpen(false);
          setPassword("");
          setTestResult(null);
          if (!form.id) setForm(emptyDatabaseConnectionForm(workspaceId));
        }}
        onResetSqlDraft={(draft) => {
          setForm(draft);
          setPassword("");
          setTestResult(null);
          saveMutation.reset();
          testInputMutation.reset();
        }}
        onRedisSaved={redis.cacheSavedConnection}
        onOpenRedis={redis.actions.open}
        onPasswordChange={setPassword}
        onSubmit={submitConnection}
        onTest={testConnectionInput}
        onUpdate={updateForm}
        password={password}
        savePending={saveMutation.isPending}
        testPending={testInputMutation.isPending}
      >
        <DatabaseTestResultDialog
          onOpenChange={(open) => !open && setTestResult(null)}
          result={testInputMutation.isPending ? null : testResult}
        />
      </DatabaseConnectionEditor>}
      {redis.dialogs}
      <ConfirmDialog
        confirmLabel={t("common.actions.delete")}
        description={
          deleteConfirm ? t("database.tree.deleteBody", { name: deleteConfirm.name }) : ""
        }
        onConfirm={() => deleteConfirm && deleteMutation.mutate(deleteConfirm.id)}
        onOpenChange={(open) => !open && setDeleteConfirm(null)}
        open={deleteConfirm !== null}
        pending={deleteMutation.isPending}
        title={t("database.tree.deleteTitle")}
      />
    </div>
    </EditorHistoryScope>
  );
}
