import { useRef, useState } from "react";
import type {
  DatabaseConnection,
  DatabaseSchema,
  DatabaseTableStructure,
  RedisConnection,
  RedisFlowIntent,
  SavedSql,
} from "@unfour/command-client";
import type {
  DatabaseResultTab,
  DatabaseStructureTab,
  DatabaseTableWorkspaceTab,
  DatabaseWorkspaceTab,
  DatabaseWorkspaceTabId,
  RunSqlOptions,
  SqlHistoryEntry,
  TableEditing,
  TableSegment,
} from "../model/types";
import { queryTabHasUnsavedDraft } from "../model/query-tab-draft";
import { buildPendingChangesSql } from "../model/table-row-editing";
import { ConfirmDialog, SplitPane, Tabs, useI18n, type WorkspaceTab } from "@unfour/ui";
import { QueryResultPanel } from "./QueryResultPanel";
import { SqlEditorTab } from "./SqlEditorTab";
import { TableDataTab } from "./TableDataTab";
import { TableInspector } from "./TableInspector";
import { RedisKeyBrowser } from "../redis/RedisKeyBrowser";

export function DatabaseWorkspace({
  active,
  activeTabId,
  activeTab,
  catalogOptions,
  connections,
  redisConnections = [],
  redisPending,
  redisListFailed,
  onRefreshRedisConnections,
  onCreateRedisFlow,
  executePending,
  historyCount,
  onChangeQueryContext,
  onClearSql,
  onCloseTab,
  onPreviewSelectedTable,
  onRefreshSchema,
  onReorderTabs,
  onResultRowLimitChange,
  onRun,
  onSelectConnection,
  onSelectResultSet,
  queryCatalog,
  querySchema,
  schemaOptions,
  onSelectHistory,
  onSelectStructureTab,
  onSelectResultTab,
  onSelectTab,
  onSelectTableSegment,
  onShowHistory,
  onOpenSavedSql,
  onSqlChange,
  onStop,
  onTableFilter,
  onTablePageChange,
  onTableSort,
  schema,
  schemaError,
  structure,
  structureError,
  structureLoading,
  tableEditing,
  tabs,
  workspaceId,
  workspaceName,
}: {
  active: boolean;
  activeTabId: DatabaseWorkspaceTabId;
  activeTab: DatabaseWorkspaceTab | null;
  catalogOptions: string[];
  connections: DatabaseConnection[];
  redisConnections?: RedisConnection[];
  redisPending?: boolean;
  redisListFailed?: boolean;
  onRefreshRedisConnections?: () => Promise<unknown>;
  onCreateRedisFlow?: (intent: RedisFlowIntent) => void;
  executePending: boolean;
  historyCount: number;
  onChangeQueryContext: (patch: { catalog?: string | null; schema?: string | null }) => void;
  onClearSql: () => void;
  onCloseTab: (tabId: DatabaseWorkspaceTabId) => void;
  onPreviewSelectedTable: () => void;
  onRefreshSchema: () => void;
  onReorderTabs: (fromIndex: number, toIndex: number) => void;
  onResultRowLimitChange?: (limit: number) => void;
  onRun: (options?: string | RunSqlOptions) => void;
  onSelectConnection: (connectionId: string) => void;
  onSelectResultSet: (index: number) => void;
  queryCatalog: string | null;
  querySchema: string | null;
  schemaOptions: string[];
  onSelectHistory: (entry: SqlHistoryEntry) => void;
  onSelectStructureTab: (tab: DatabaseStructureTab) => void;
  onSelectResultTab: (tab: DatabaseResultTab) => void;
  onSelectTab: (tabId: DatabaseWorkspaceTabId) => void;
  onSelectTableSegment: (segment: TableSegment) => void;
  onShowHistory: () => void;
  onOpenSavedSql: (item: SavedSql) => void;
  onSqlChange: (sql: string) => void;
  onStop: () => void;
  onTableFilter: (filter: string) => void;
  onTablePageChange: (pageIndex: number, pageSize: number) => void;
  onTableSort: (column: string) => void;
  schema?: DatabaseSchema;
  schemaError: unknown;
  structure?: DatabaseTableStructure | null;
  structureError?: unknown;
  structureLoading?: boolean;
  tableEditing?: TableEditing | null;
  tabs: DatabaseWorkspaceTab[];
  workspaceId: string;
  workspaceName: string;
}) {
  const { t } = useI18n();
  const [pendingCloseId, setPendingCloseId] = useState<DatabaseWorkspaceTabId | null>(null);
  const [blockedCloseId, setBlockedCloseId] = useState<string | null>(null);
  const pendingCloseQueueRef = useRef<DatabaseWorkspaceTabId[]>([]);

  function continueCloseQueue() {
    setPendingCloseId(null);
    while (pendingCloseQueueRef.current.length) {
      const tabId = pendingCloseQueueRef.current.shift()!;
      const tab = tabs.find((candidate) => candidate.id === tabId);
      if (!tab) continue;
      if (tab.kind === "query" && (tab.loading || tab.saveDraft?.pending)) {
        setBlockedCloseId(tabId);
        continue;
      }
      if (
        (tab.kind === "query" && queryTabHasUnsavedDraft(tab)) ||
        (tab.kind === "table" && (tab.pendingChanges?.length ?? 0) > 0)
      ) {
        setPendingCloseId(tabId);
        return;
      }
      onCloseTab(tabId);
    }
  }
  const activeQuery = activeTab?.kind === "query" ? activeTab : null;
  const activeTable = activeTab?.kind === "table" ? activeTab : null;

  // Keep-alive: remember the last active query/table so their component trees
  // (especially the Monaco editor inside SqlEditorTab) stay mounted when the
  // other tab type is active.  This prevents the white flash that occurs when
  // React unmounts one branch and mounts a fresh one (e.g. switching from a
  // table tab to a new query tab).
  const [lastQuery, setLastQuery] = useState(activeQuery);
  if (activeQuery && activeQuery !== lastQuery) {
    setLastQuery(activeQuery);
  }
  const [lastTable, setLastTable] = useState(activeTable);
  if (activeTable && activeTable !== lastTable) {
    setLastTable(activeTable);
  }

  // Use the active tab when available; fall back to the last-seen tab so the
  // branch keeps rendering (hidden) with valid props instead of unmounting.
  const renderQuery = activeQuery ?? lastQuery;
  const renderTable = activeTable ?? lastTable;

  const showQuery = Boolean(activeQuery);
  const showTable = Boolean(activeTable);
  const hasTabs = tabs.length > 0;

  const pendingCloseTab = pendingCloseId
    ? tabs.find((tab) => tab.id === pendingCloseId)
    : undefined;
  const pendingQueryDraft = pendingCloseTab?.kind === "query";
  const blockedTab = tabs.find((tab) => tab.id === blockedCloseId);
  const closeNotice = blockedTab?.kind === "query" &&
    (blockedTab.loading ? t("database.batch.closeRunning") : blockedTab.saveDraft?.pending && t("database.leaveSaving"));
  const workspaceTabs = tabs.map((tab) => databaseTabItem(tab, redisConnections, t));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs
        activeBackground="subtle"
        activeId={activeTabId}
        onAction={(action) => {
          if ("close" in action) {
            pendingCloseQueueRef.current = [action.close];
          } else if ("closeOthers" in action) {
            pendingCloseQueueRef.current = tabs.filter((tab) => tab.id !== action.keep).map((tab) => tab.id);
          } else {
            const index = tabs.findIndex((tab) => tab.id === action.keep);
            pendingCloseQueueRef.current = index < 0 ? [] : tabs.slice(index + 1).map((tab) => tab.id);
          }
          continueCloseQueue();
        }}
        onReorder={onReorderTabs}
        onSelect={(tabId) => onSelectTab(tabId as DatabaseWorkspaceTabId)}
        tabs={workspaceTabs}
      />
      {closeNotice && <div role="status" className="px-2 py-1 text-[12px]">{closeNotice}</div>}
      <div className="flex min-h-0 flex-1 flex-col">
        <RedisTabPanes active={active} tabs={tabs} activeId={activeTabId} workspaceId={workspaceId} connections={redisConnections}
          pending={redisPending} failed={redisListFailed} onRefreshConnections={onRefreshRedisConnections} onCreateFlow={onCreateRedisFlow} />
        {/* Table branch — keep mounted, toggle visibility to avoid remount flash */}
        <div className={showTable ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          {renderTable && (
            <>
              {renderTable.detachedDriver ? (
                <DetachedTableDraft tab={renderTable} driver={renderTable.detachedDriver} />
              ) : renderTable.segment === "data" ? (
                <TableDataTab
                  readContext={renderTable.expectedConnection ? { expectedConnection: renderTable.expectedConnection, routeVersion: renderTable.routeVersion } : undefined}
                  connection={connections.find((candidate) => candidate.id === renderTable.connectionId) ?? null}
                  editing={tableEditing}
                  error={renderTable.error}
                  executePending={executePending}
                  key={renderTable.id}
                  loading={Boolean(renderTable.loading)}
                  onPageChange={onTablePageChange}
                  onRefresh={() =>
                    renderTable.tableView &&
                    onTablePageChange(renderTable.tableView.pageIndex, renderTable.tableView.pageSize)
                  }
                  onSwitchToStructure={() => onSelectTableSegment("structure")}
                  onTableFilter={onTableFilter}
                  onTableSort={onTableSort}
                  result={renderTable.queryResult}
                  table={renderTable.table}
                  tableFilter={renderTable.tableQuery.filter}
                  tableSort={
                    renderTable.tableQuery.orderBy
                      ? {
                          column: renderTable.tableQuery.orderBy,
                          descending: renderTable.tableQuery.orderDescending,
                        }
                      : null
                  }
                  tableView={renderTable.tableView}
                />
              ) : (
                <TableInspector
                  activeTab={renderTable.structureTab}
                  error={renderTable.error ?? structureError ?? schemaError}
                  loading={Boolean(structureLoading)}
                  onPreview={onPreviewSelectedTable}
                  onRefresh={onRefreshSchema}
                  onSelectTab={onSelectStructureTab}
                  onSwitchToData={() => onSelectTableSegment("data")}
                  previewPending={executePending}
                  structure={structure}
                  table={renderTable.table}
                />
              )}
            </>
          )}
        </div>

        {/* Query branch — keep mounted, toggle visibility to avoid remount flash */}
        <div className={showQuery ? "flex min-h-0 flex-1" : "hidden"}>
          {renderQuery && (
            <SplitPane className="min-h-0 flex-1" defaultRatio={62} minPaneSize={220} orientation="vertical" resizable>
              {/* Monaco records a controlled value change as an undoable edit.
                  A different query must start with its own model and selection. */}
              <SqlEditorTab
                key={renderQuery.id}
                active={active && showQuery}
                queryTabId={renderQuery.id}
                catalogOptions={catalogOptions}
                connections={connections}
                executePending={executePending || Boolean(renderQuery.loading)}
                running={Boolean(renderQuery.executionRunId)}
                onChangeQueryContext={onChangeQueryContext}
                onClearSql={onClearSql}
                onOpenSavedSql={onOpenSavedSql}
                onRun={onRun}
                onSelectConnection={onSelectConnection}
                onShowHistory={onShowHistory}
                onSqlChange={onSqlChange}
                onStop={onStop}
                pendingConfirmation={renderQuery.pendingConfirmation}
                onResultRowLimitChange={onResultRowLimitChange}
                queryCatalog={queryCatalog}
                querySchema={querySchema}
                schema={schema}
                schemaOptions={schemaOptions}
                resultRowLimit={renderQuery.resultRowLimit}
                selectedConnectionId={renderQuery.connectionId}
                sql={renderQuery.sql}
                workspaceId={workspaceId}
              />
              <QueryResultPanel
                key={workspaceId}
                activeResultIndex={renderQuery.activeResultIndex}
                activeTab={renderQuery.resultTab}
                error={renderQuery.error}
                active={active && showQuery}
                historyCount={historyCount}
                workspaceId={workspaceId}
                workspaceName={workspaceName}
                isPending={Boolean(renderQuery.loading)}
                onSelectHistory={onSelectHistory}
                onSelectResultSet={onSelectResultSet}
                onSelectTab={onSelectResultTab}
                pendingConfirmation={renderQuery.pendingConfirmation}
                result={renderQuery.result}
                results={renderQuery.results}
                statements={renderQuery.statements}
                executionNotice={renderQuery.executionNotice}
                confirmationSql={renderQuery.confirmationSql}
              />
            </SplitPane>
          )}
        </div>

        {/* Empty state — shown only when no tabs exist at all */}
        {!hasTabs && <EmptyWorkspace />}
      </div>
      <ConfirmDialog
        confirmLabel={
          pendingQueryDraft ? t("database.query.closeDraftDiscard") : t("database.editing.discard")
        }
        description={
          pendingQueryDraft ? t("database.query.closeDraftBody") : t("database.editing.discardBody")
        }
        onConfirm={() => {
          if (pendingCloseId) onCloseTab(pendingCloseId);
          continueCloseQueue();
        }}
        onOpenChange={(open) => {
          if (!open) {
            pendingCloseQueueRef.current = [];
            setPendingCloseId(null);
          }
        }}
        open={pendingCloseId !== null}
        pending={Boolean(!pendingQueryDraft && tableEditing?.pending)}
        title={pendingQueryDraft ? t("database.query.closeDraftTitle") : t("database.editing.discardTitle")}
      />
    </div>
  );
}

function EmptyWorkspace() {
  const { t } = useI18n();
  return <div className="p-3 text-[12px] text-[var(--u-color-text-soft)]">{t("database.editor.empty")}</div>;
}

function databaseTabItem(tab: DatabaseWorkspaceTab, redisConnections: RedisConnection[], t: ReturnType<typeof useI18n>["t"]): WorkspaceTab {
  if (tab.kind === "redis") {
    return { id: tab.id, title: redisConnections.find((c) => c.id === tab.connectionId)?.name ?? tab.title };
  }
  const meta = tab.kind === "table" && (tab.pendingChanges?.length ?? 0) > 0 ? (
    <span className="h-2 w-2 rounded-full bg-[var(--u-color-warning)]" title={t("database.editing.pendingIndicator")} />
  ) : tab.kind === "query" && queryTabHasUnsavedDraft(tab) ? (
    <span className="h-2 w-2 rounded-full bg-[var(--u-color-primary)]" title={t("database.query.closeDraftIndicator")} />
  ) : null;
  return { id: tab.id, title: tab.title, loading: Boolean(tab.loading), meta };
}

function DetachedTableDraft({ tab, driver }: { tab: DatabaseTableWorkspaceTab; driver: DatabaseConnection["driver"] }) {
  const { t } = useI18n();
  return (
    <div className="min-h-0 flex-1 overflow-auto p-3 text-xs">
      <p role="status">{t("database.editing.detachedDraft")}</p>
      <pre className="mt-2 select-text whitespace-pre-wrap">
        {buildPendingChangesSql(tab.table, tab.pendingChanges, driver)}
      </pre>
    </div>
  );
}

function RedisTabPanes({ active, tabs, activeId, workspaceId, connections, pending, failed, onCreateFlow, onRefreshConnections }: {
  active: boolean;
  tabs: DatabaseWorkspaceTab[];
  activeId: string;
  workspaceId: string;
  connections: RedisConnection[];
  pending?: boolean;
  failed?: boolean;
  onRefreshConnections?: () => Promise<unknown>;
  onCreateFlow?: (intent: RedisFlowIntent) => void;
}) {
  const { t } = useI18n();
  return tabs.filter((tab) => tab.kind === "redis").map((tab) => {
    const connection = connections.find((c) => c.id === tab.connectionId && c.workspaceId === workspaceId);
    return <div key={tab.id} className={activeId === tab.id ? "min-h-0 flex-1" : "hidden"}>
      {connection ? <RedisKeyBrowser active={active && activeId === tab.id} connection={connection} onCreateFlow={onCreateFlow} onRefreshConnections={onRefreshConnections} /> :
        <p role="status" className="p-3 text-xs">{t(pending ? "database.start.loading" : failed ? "redis.listFailed" : "redis.unavailable")}</p>}
    </div>;
  });
}

