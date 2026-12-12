import { expect, it } from "vitest";
import { connection, table } from "../hooks/database-controller.test-fixtures";
import { createTableEditing } from "./table-editing";
import { databaseValue } from "./table-row-editing";
import { emptyTableQuery, type DatabaseTableWorkspaceTab } from "./types";

it("keeps typed SQLite keys distinct in the grid, pending edits and SQL preview", () => {
  const rows = [["1", "1"], ["1", "1"], [null, "new"], [null, "new"], ["<binary 1 bytes>", "new"]];
  const tab: DatabaseTableWorkspaceTab = {
    id: "table", kind: "table", connectionId: "db", error: null, title: "tasks",
    segment: "data", structureTab: "ddl", tableQuery: emptyTableQuery,
    table: table(null, "tasks"), pendingChanges: [],
    tableView: {
      pageIndex: 0, pageSize: 50, readOnly: false, tableName: "tasks", totalRows: rows.length,
      sqlitePrimaryKeys: [
        [{ ...databaseValue("id", "1"), sqliteType: "integer" }],
        [{ ...databaseValue("id", "1"), sqliteType: "text" }],
        null, null, null,
      ],
      sqliteCellTypes: [
        ["integer", "integer"], ["text", "text"], [null, "text"], [null, "text"], [null, "text"],
      ],
    },
    queryResult: {
      columns: [{ name: "id", dataType: "" }, { name: "state", dataType: "TEXT" }],
      rows, affectedRows: 0, durationMs: 0,
      safety: { classification: "read", requiresConfirmation: false, confirmed: true, message: null },
    },
  };
  const editing = () => createTableEditing({
    connection: connection("db", "sqlite"), connected: true, mutationPending: false,
    tab, applyPendingChanges: async () => {},
    updateTableTab: (_id, patch) => Object.assign(tab, typeof patch === "function" ? patch(tab) : patch),
  })!;
  const grid = editing();
  expect(new Set(rows.map(grid.rowKey)).size).toBe(rows.length);
  for (const row of rows.slice(2)) {
    expect(grid.canEditRow?.(row)).toBe(false);
    grid.onUpdateCell(row, "state", databaseValue("state", "bad"));
    grid.onDeleteRow(row);
  }
  expect(tab.pendingChanges).toEqual([]);
  grid.onUpdateCell(rows[0], "state", databaseValue("state", "done"));
  grid.onDeleteRow(rows[1]);
  expect(tab.pendingChanges.map((change) => change.primaryKey[0].sqliteType)).toEqual(["integer", "text"]);
  expect(tab.pendingChanges.map((change) =>
    change.originalValues.find((cell) => cell.column === "state")?.sqliteType,
  )).toEqual(["integer", "text"]);
  expect(editing().previewSql).toContain(`"state" IS 1 AND typeof("state") = 'integer'`);
  expect(editing().previewSql).toContain(`"state" IS '1' COLLATE BINARY AND typeof("state") = 'text'`);
  expect(editing().previewSql).toContain(`"id" IS 1 AND typeof("id") = 'integer'`);
  expect(editing().previewSql).toContain(`"id" IS '1' COLLATE BINARY AND typeof("id") = 'text'`);
  tab.detachedDriver = "sqlite";
  expect(editing()).toBeNull();
});
