import { expect, test } from "@playwright/test";
import { prepareWorkbenchScene } from "./workbench-fixtures";

const failures = [
  { table: "accounts", error: 'column "region_code" does not exist\nHINT: Check the column name.', durationMs: 17 },
  { table: "quarterly_sales", error: 'permission denied for table quarterly_sales\nDETAIL: The reporting role requires SELECT.', durationMs: 43 },
  { table: "audit_logs", error: 'relation "reporting.audit_logs" does not exist\nPOSITION: 29', durationMs: 0 },
].map(({ table, error, durationMs }, index) => ({
  id: "failed-" + index, workspaceId: "mock-workspace", status: "failed", connectionId: "reporting-db",
  connectionName: "Atlas Reporting", catalog: "warehouse", schema: "reporting",
  sql: `SELECT id, region_code\nFROM reporting.${table}\nORDER BY id DESC;`,
  error, durationMs, executedAt: `2026-11-08T06:00:0${index}Z`,
}));

// Clipboard reads and writes for these two real browser workflows run in sequence.
test.describe.configure({ mode: "serial" });
for (const theme of ["light", "dark"] as const) {
  test(`previews and copies three failed queries in place before opening one (${theme})`, async ({ page, context }, testInfo) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: theme === "dark" ? 820 : 1400, height: 800 });
    await prepareWorkbenchScene(page, theme);
    await page.route("**/browser-mocks/database.ts*", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: await response.text() + `
        mockStore.databaseConnections.push({ ...mockStore.databaseConnections.find(c => c.id === "workbench-db"),
          id: "reporting-db", name: "Atlas Reporting", database: "default_catalog" });
        for (const input of ${JSON.stringify(failures)}) handlers.get("database_query_history_record")({ input });
      ` });
    });
    await page.goto("/");
    await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "Database", exact: true }).click();
    const tabs = page.getByRole("tab", { name: /^Query \d+/ });
    await expect(tabs).toHaveCount(1);
    await page.getByRole("tab", { name: /History/ }).click();
    const rowFor = (sql: string) => page.getByRole("listitem").filter({ has: page.getByRole("button", { name: /Open in new query/ }).filter({ hasText: sql }) });
    const clipboard = () => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"));

    for (const record of [...failures].reverse()) {
      const row = rowFor(record.sql.split("\n")[1]);
      const preview = row.getByRole("button", { name: "Preview", exact: true });
      await preview.press("Enter");
      await expect(preview).toHaveAttribute("aria-expanded", "true");
      await expect(preview).toBeFocused();
      const detail = row.locator("pre");
      await expect(detail).toHaveText([record.sql, record.error]);
      await expect(row.locator("dd")).toHaveText([record.connectionName, record.catalog, record.schema, record.durationMs + " ms"]);
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await row.getByRole("button", { name: "Copy error", exact: true }).press("Space");
      await expect.poll(clipboard).toBe(record.error);
      await expect(tabs).toHaveCount(1);
      if (record === failures[1]) {
        await page.getByRole("main").screenshot({ path: testInfo.outputPath("sql-history-preview.png"), animations: "disabled" });
      }
      await preview.press("Space");
      await expect(detail).toHaveCount(0);
    }

    const opened = failures[1];
    await rowFor(opened.sql.split("\n")[1]).getByRole("button", { name: /Open in new query/ }).press("Enter");
    await expect(tabs).toHaveCount(2);
    await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("combobox", { name: "SQL editor connection" })).toHaveValue(opened.connectionId);
    await expect(page.getByRole("combobox", { name: "Query database" })).toHaveValue(opened.catalog);
    await expect(page.getByRole("combobox", { name: "Query schema" })).toHaveValue(opened.schema);
    await page.locator(".monaco-editor:visible").click({ position: { x: 110, y: 30 } });
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+c");
    await expect.poll(clipboard).toBe(opened.sql);
  });
}
