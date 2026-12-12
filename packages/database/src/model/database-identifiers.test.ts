import { expect, it } from "vitest";
import { buildPendingChangesSql, databaseValue, stageRowInsert } from "./table-row-editing";

it("previews the exact table, column and driver-specific namespace used for a row change", () => {
  const table = { catalog: " store", schema: " audit ", name: " tasks ", columns: [], kind: "table" };
  const insert = stageRowInsert([], [databaseValue(" state ", "done")], "1");
  expect(buildPendingChangesSql(table, insert, "sqlite")).toContain('INTO " tasks " (" state ")');
  expect(buildPendingChangesSql(table, insert, "mysql")).toContain("INTO ` store`.` tasks ` (` state `)");
  expect(buildPendingChangesSql(table, insert, "postgres")).toContain('INTO " audit "." tasks " (" state ")');
  expect(buildPendingChangesSql({ ...table, schema: null }, insert, "postgres")).toContain('INTO "public"." tasks "');
});
