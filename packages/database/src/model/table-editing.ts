import type { DatabaseConnection } from "@unfour/command-client";
import type {
  DatabaseTableWorkspaceTab,
  PendingTableChange,
  TableEditing,
} from "./types";
import {
  buildPendingChangesSql,
  databaseRowKey,
  stageRowDelete,
  stageRowInsert,
  stageRowUpdate,
} from "./table-row-editing";

type TableTabPatch =
  | Partial<Omit<DatabaseTableWorkspaceTab, "id" | "kind">>
  | ((tab: DatabaseTableWorkspaceTab) => Partial<Omit<DatabaseTableWorkspaceTab, "id" | "kind">>);

export function createTableEditing({
  applyPendingChanges,
  connection,
  connected,
  mutationPending,
  tab,
  updateTableTab,
}: {
  applyPendingChanges: () => Promise<void>;
  connection: DatabaseConnection | null;
  connected: boolean;
  mutationPending: boolean;
  tab: DatabaseTableWorkspaceTab | null;
  updateTableTab: (tabId: string, patch: TableTabPatch) => void;
}): TableEditing | null {
  if (!tab?.tableView || tab.detachedDriver || !connection || !connected || connection.readOnly) return null;

  const primaryKeyColumns = tab.table.columns
    .filter((column) => column.primaryKey)
    .map((column) => column.name);
  const keys = tab.tableView.sqlitePrimaryKeys;
  const cellTypes = tab.tableView.sqliteCellTypes;
  const rowIndices = new Map(tab.queryResult?.rows.map((row, index) => [row, index]));
  const sqliteKey = (row: Array<string | null>) => keys?.[rowIndices.get(row) ?? -1];
  const canEditRow = (row: Array<string | null>) => {
    if (!primaryKeyColumns.length || tab.table.kind !== "table") return false;
    if (keys) return Boolean(sqliteKey(row)?.length);
    return primaryKeyColumns.every((name) => {
      const index = tab.queryResult?.columns.findIndex((candidate) => candidate.name === name);
      return index != null && row[index] != null;
    });
  };
  const updatePending = (
    updater: (changes: PendingTableChange[]) => PendingTableChange[],
  ) => updateTableTab(tab.id, (current) => ({ error: null, pendingChanges: updater(current.pendingChanges) }));

  return {
    canInsert: tab.table.kind === "table",
    canUpdateDelete: primaryKeyColumns.length > 0 && tab.table.kind === "table",
    canEditRow,
    pending: mutationPending,
    pendingChanges: tab.pendingChanges,
    previewSql: buildPendingChangesSql(tab.table, tab.pendingChanges, connection?.driver ?? "sqlite"),
    primaryKeyColumns,
    rowKey: (row) => tab.queryResult && canEditRow(row)
      ? databaseRowKey(tab.queryResult, row, primaryKeyColumns, sqliteKey(row) ?? undefined)
      : `read-only:${rowIndices.get(row)}`,
    onApply: () => void applyPendingChanges(),
    onDeleteRow: (row, rowKey) => {
      if (!tab.queryResult || (!canEditRow(row) && !rowKey?.startsWith("new:"))) return;
      updatePending((changes) =>
        stageRowDelete(changes, tab.queryResult!, row, primaryKeyColumns, {
          rowKeyOverride: rowKey, sqliteKey: sqliteKey(row) ?? undefined,
          sqliteTypes: cellTypes?.[rowIndices.get(row) ?? -1],
        }),
      );
    },
    onInsertRow: (values) => {
      const id = globalThis.crypto?.randomUUID?.() ?? `row-${Date.now()}`;
      updatePending((changes) => stageRowInsert(changes, values, id));
    },
    onRevert: () => updateTableTab(tab.id, { error: null, pendingChanges: [] }),
    onUpdateCell: (row, columnName, value, rowKey) => {
      if (!tab.queryResult || (!canEditRow(row) && !rowKey?.startsWith("new:"))) return;
      updatePending((changes) =>
        stageRowUpdate(
          changes,
          {
            columnName,
            nextValue: value,
            primaryKeyColumns,
            result: tab.queryResult!,
            row,
            rowKeyOverride: rowKey,
            sqliteKey: sqliteKey(row) ?? undefined,
            sqliteTypes: cellTypes?.[rowIndices.get(row) ?? -1],
          },
        ),
      );
    },
  };
}
