import { expect, test, type Page } from "@playwright/test";
import { prepareWorkbenchScene } from "./workbench-fixtures";

const editor = (page: Page) => page.locator(".monaco-editor:visible").first();
const moduleButton = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name, exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function typeInEditor(page: Page, content: string) {
  await editor(page).click({ position: { x: 105, y: 24 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(content);
  await expect(editor(page)).toContainText(content.split(" ")[0]);
}

test("SQL shortcuts cannot execute from scripts or outlive their editor", async ({ page }) => {
  await prepareWorkbenchScene(page, "light");
  await page.route("**/browser-mocks/database.ts*", async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace('["database_script_execute", unsupportedScript]',
      '["database_script_execute", (args) => { (window.runs ??= []).push(args.input.sql); return { statements: [], stopped: false }; }]');
    expect(body).not.toBe(source);
    await route.fulfill({ response, body });
  });
  const runs = () => page.evaluate(() => (window as Window & { runs?: string[] }).runs);
  await page.goto("/");
  await moduleButton(page, "Database").click();
  await button(page, "New Query").click();
  await page.getByLabel("SQL editor connection").selectOption("workbench-db");
  await typeInEditor(page, "SELECT 42;");
  await page.keyboard.press("Control+Enter");
  await expect.poll(runs).toEqual(["SELECT 42;"]);
  await expect(button(page, "Run All")).toBeEnabled();
  await moduleButton(page, "API Client").click();
  await button(page, "Scripts").click();
  await typeInEditor(page, "const sample = 1;");
  await page.keyboard.press("Control+Enter");
  await moduleButton(page, "Database").click();
  await expect(editor(page)).toContainText("42");
  expect(await runs()).toEqual(["SELECT 42;"]);
  await editor(page).click({ position: { x: 105, y: 24 } });
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+Shift+Enter");
  await expect.poll(runs).toEqual(["SELECT 42;", "SELECT 42;"]);
});

for (const kind of ["SQL", "script"]) {
  test(kind + " highlights the cursor word locally and cancels pending work on unmount", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await prepareWorkbenchScene(page, "light");
    await page.goto("/");
    if (kind === "SQL") {
      await moduleButton(page, "Database").click();
      await button(page, "New Query").click();
    } else await button(page, "Scripts").click();
    await typeInEditor(page, "cursorWord + cursorWord + cursorWordSuffix");
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("ArrowRight");
    const highlights = editor(page).locator(".wordHighlightText, .wordHighlight, .wordHighlightStrong");
    await expect(highlights).toHaveCount(2);
    const original = await editor(page).getAttribute("data-uri");
    await page.keyboard.press("End");
    await button(page, kind === "SQL" ? "New Query" : "Post-response").click();
    await expect(editor(page)).not.toHaveAttribute("data-uri", original!);
    await typeInEditor(page, "cursorWord + cursorWord");
    await page.keyboard.press("Control+Home");
    await expect(highlights).toHaveCount(2);
    expect(errors).toEqual([]);
  });
}

test("a detached script leaves no source mirror across phases, workspaces or panels", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.route("**/browser-mocks/state.ts*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      mockWorkspace.name = "First workspace";
      mockState.workspaces.push({ ...mockWorkspace, id: "another", name: "Second workspace", isDefault: false });
    ` });
  });
  const switchTo = async (from: string, to: string) => {
    await page.getByRole("button", { name: new RegExp(from) }).click();
    await page.getByRole("menuitem", { name: new RegExp(to) }).click();
    await expect(page.getByRole("button", { name: new RegExp(to) })).toBeVisible();
  };
  await page.goto("/");
  await button(page, "Scripts").click();
  await typeInEditor(page, "const scopeMarker = 9876543; scopeMarker;");
  const inspect = () => editor(page).evaluate(async (node) => {
    const { monaco } = window as Window & { monaco: typeof import("monaco-editor") };
    const uri = monaco.Uri.parse(node.getAttribute("data-uri")!);
    const worker = await (await monaco.typescript.getJavaScriptWorker())(uri);
    const value = monaco.editor.getModel(uri)!.getValue();
    return JSON.stringify(await worker.getQuickInfoAtPosition(uri.toString(), value.lastIndexOf("scopeMarker") + 1)) ?? "";
  });
  expect(await inspect()).toContain("9876543");
  const original = await editor(page).getAttribute("data-uri");
  expect(original).toBeTruthy();
  await button(page, "Post-response").click();
  await typeInEditor(page, "scopeMarker;");
  expect(await inspect()).not.toContain("9876543");
  await button(page, "Pre-request").click();
  await expect(editor(page)).toContainText("9876543");
  expect(await inspect()).toContain("9876543");
  await switchTo("First workspace", "Second workspace");
  await button(page, "Scripts").click();
  await expect(editor(page)).not.toHaveAttribute("data-uri", original!);
  await typeInEditor(page, "scopeMarker;");
  expect(await inspect()).not.toContain("9876543");
  await switchTo("Second workspace", "First workspace");
  await expect(editor(page)).toHaveAttribute("data-uri", original!);
  expect(await inspect()).toContain("9876543");
  const jsWorkers = async () => {
    const workers = page.workers();
    const names = await Promise.all(workers.map((worker) => worker.evaluate(() => self.name).catch(() => "")));
    return workers.filter((_, i) => names[i] === "javascript");
  };
  const restored = await jsWorkers();
  expect(restored).toHaveLength(1);
  expect(restored[0].url()).not.toMatch(/^blob:/);
  await button(page, "Params").click();
  await expect(editor(page)).toHaveCount(0);
  await expect.poll(jsWorkers).toHaveLength(0);
  // The undo model is retained, but a detached script must no longer have a
  // source mirror in the JS service. Do not request a sync for its old URI.
  const stillMirrored = await page.evaluate(async (uri) => {
    const { monaco } = window as Window & { monaco: typeof import("monaco-editor") };
    const worker = await (await monaco.typescript.getJavaScriptWorker())();
    return Boolean(await worker.getScriptText(uri!));
  }, original);
  expect(stillMirrored).toBe(false);
  expect(errors).toEqual([]);
});

test("request and response bodies highlight locally and cancel pending work on unmount", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.route("https://example.test/words", (route) =>
    route.fulfill({ contentType: "text/plain", body: "echo echo" }));
  await page.goto("/");
  await page.getByRole("button", { name: /^Body/ }).first().click();
  await page.getByText("raw", { exact: true }).first().click();
  await typeInEditor(page, "bodyword + bodyword");
  const highlights = editor(page).locator(".wordHighlightText, .wordHighlight, .wordHighlightStrong");
  await page.keyboard.press("Control+Home");
  await expect(highlights).toHaveCount(2);
  await page.keyboard.press("End");
  await button(page, "New Request").evaluate((node: HTMLElement) => node.click());
  await expect(editor(page)).toHaveCount(0);
  await page.getByRole("textbox", { name: "Request URL" }).fill("https://example.test/words");
  await button(page, "Send").first().click();
  await expect(editor(page)).toContainText("echo");
  await editor(page).click({ position: { x: 105, y: 24 } });
  await page.keyboard.press("Control+Home");
  await expect(highlights).toHaveCount(2);
  await page.keyboard.press("End");
  await button(page, "New Request").evaluate((node: HTMLElement) => node.click());
  await expect(editor(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});
