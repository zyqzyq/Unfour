import { expect, test } from "@playwright/test";
import { prepareWorkbenchScene } from "./workbench-fixtures";

// Monaco's real undo stack can retain the previous controlled value even
// though a textarea stand-in displays the new document correctly.
for (const target of ["SQL tab", "script phase"]) {
  test(`undo and redo stay with each ${target}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await prepareWorkbenchScene(page, "light");
    await page.goto("/");
    const newQuery = page.getByRole("button", { name: "New Query", exact: true });
    if (target === "SQL tab") {
      await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "Database", exact: true }).click();
      await newQuery.click();
    } else {
      await page.getByRole("button", { name: "Scripts", exact: true }).click();
    }
    const editor = page.locator(".monaco-editor:visible").first();
    const focus = () => editor.click({ position: { x: 105, y: 23 } });
    const select = (index: number) => target === "SQL tab"
      ? page.getByRole("tab", { name: /Query \d+/ }).nth(index + 1).click()
      : page.getByRole("button", { name: index ? "Post-response" : "Pre-request", exact: true }).click();
    await focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.insertText("original_marker");
    await expect(editor).toContainText("original_marker");
    await page.keyboard.press("Control+z");
    await expect(editor).not.toContainText("original_marker");
    await page.keyboard.press("Control+y");
    await expect(editor).toContainText("original_marker");
    if (target === "SQL tab") await newQuery.click();
    else await page.getByRole("button", { name: "Post-response", exact: true }).click();
    await expect(editor).not.toContainText("original_marker");
    await focus();
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText(" next_marker");
    await expect(editor).toContainText("next_marker");
    await expect(editor).not.toContainText("original_marker");
    await page.keyboard.press("Control+z");
    await expect(editor).not.toContainText("next_marker");

    // Leave a redo pending in both documents, then restore them independently.
    await select(0);
    await expect(editor).toContainText("original_marker");
    await focus();
    await page.keyboard.press("Control+z");
    await expect(editor).not.toContainText("original_marker");
    await select(1);
    await focus();
    await page.keyboard.press("Control+y");
    await expect(editor).toContainText("next_marker");
    await expect(editor).not.toContainText("original_marker");
    await select(0);
    await focus();
    await page.keyboard.press("Control+y");
    await expect(editor).toContainText("original_marker");
    await expect(editor).not.toContainText("next_marker");

    // Closing one owner releases all its models, but not sibling SQL tabs.
    const uri = await editor.getAttribute("data-uri");
    if (target === "SQL tab") {
      await page.getByRole("button", { name: "Close Query 2", exact: true }).click();
      await page.getByRole("button", { name: "Discard and close", exact: true }).click();
    } else {
      await page.getByRole("tablist", { name: "Open API requests" }).getByRole("button", { name: /^Close / }).first().click();
      await page.getByRole("button", { name: "Don't Save", exact: true }).click();
    }
    await expect.poll(() => page.evaluate((uri) => {
      const { monaco } = window as Window & { monaco: typeof import("monaco-editor") };
      const models = monaco.editor.getModels();
      return {
        closed: models.some((model) => model.uri.toString() === uri),
        sibling: models.some((model) => model.getValue().includes("next_marker")),
      };
    }, uri)).toEqual({ closed: false, sibling: target === "SQL tab" });
    expect(errors).toEqual([]);
  });
}

test("the script language service cannot inspect another request's symbols", async ({ page }) => {
  await prepareWorkbenchScene(page, "light");
  await page.goto("/");
  const scripts = page.getByRole("button", { name: "Scripts", exact: true });
  const editor = page.locator(".monaco-editor:visible").first();
  const inspect = async (text: string) => {
    await editor.click({ position: { x: 105, y: 23 } });
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(text);
    await expect(editor).toContainText("privateMarker");
    return editor.evaluate(async (node) => {
      const { monaco } = window as Window & { monaco: typeof import("monaco-editor") };
      const uri = monaco.Uri.parse(node.getAttribute("data-uri")!);
      const worker = await (await monaco.typescript.getJavaScriptWorker())(uri);
      const text = monaco.editor.getModel(uri)!.getValue();
      const inspectAt = (identifier: string) => worker.getQuickInfoAtPosition(uri.toString(), text.lastIndexOf(identifier) + 1);
      return {
        own: Boolean(await inspectAt("ownMarker")),
        foreign: JSON.stringify(await inspectAt("privateMarker")) ?? "",
      };
    });
  };
  await scripts.click();
  const first = await inspect("const ownMarker = 1; const privateMarker = 123456789; privateMarker");
  expect(first.foreign).toContain("123456789");
  await page.getByRole("button", { name: "New Request", exact: true }).click();
  await scripts.click();
  const second = await inspect("const ownMarker = 2; privateMarker");
  expect(second.own).toBe(true);
  expect(second.foreign).not.toContain("123456789");
});

// All executions below use disposable browser command-bus fixtures. No native
// database, SSH connection, production workspace or external HTTP is accessed.
test("API failure stays actionable on Tests and retry sends the edited draft", async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.route("https://ue.example.test/**", (route) => route.request().url().endsWith("/failed")
    ? route.abort("failed")
    : route.fulfill({ contentType: "application/json", body: '{"ok":true}' }));
  await page.goto("/");
  const url = page.getByRole("textbox", { name: "Request URL", exact: true });
  await url.fill("https://ue.example.test/ok");
  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  await expect(page.getByText("200 OK", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Tests/ }).click();
  await url.fill("https://ue.example.test/failed");
  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  await expect(page.getByRole("button", { name: "Send", exact: true }).first()).toBeEnabled();
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("api-failure.png"), animations: "disabled" });
  await url.fill("https://ue.example.test/repaired");
  const retry = page.waitForRequest("https://ue.example.test/repaired");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await retry;
  await expect(page.getByText("200 OK", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
});

test("Database Messages retains transport failure details and editor can retry", async ({ page }, testInfo) => {
  await prepareWorkbenchScene(page, "light");
  // Override only the script command. Existing connection/schema fixtures stay local.
  await page.route("**/browser-mocks/database.ts*", async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace('["database_script_execute", unsupportedScript]',
      '["database_script_execute", (args) => { if (args.input.sql.includes("ue_failure")) throw { code: "NETWORK_ERROR", message: "UE fixture connection interrupted" }; return { statements: [{ index: 1, start: 0, end: args.input.sql.length, sql: args.input.sql, status: "success", result: executeMockDatabaseQuery(args.input), error: null }], stopped: false }; }]');
    expect(body).not.toBe(source);
    await route.fulfill({ response, body });
  });
  await page.goto("/");
  await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "Database", exact: true }).click();
  const tree = page.getByRole("complementary").getByRole("tree");
  await tree.getByRole("button", { name: "Atlas PostgreSQL", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Connect", exact: true }).click();
  await tree.locator('[data-tree-id="workbench-db:catalog:app:saved-sql"]').getByRole("button", { name: "Expand", exact: true }).click();
  await tree.getByRole("button", { name: "Active members", exact: true }).dblclick();
  const editor = page.locator(".monaco-editor:visible");
  await editor.click({ position: { x: 100, y: 30 } });
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText("SELECT 'ue_failure';");
  await page.getByRole("button", { name: "Run All", exact: true }).click();
  const resultPanel = page.getByRole("tab", { name: "Messages", exact: true }).locator("xpath=ancestor::section[1]");
  await expect(resultPanel.getByText("UE fixture connection interrupted", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Messages", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Messages", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(resultPanel.getByText("UE fixture connection interrupted", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("database-messages.png"), animations: "disabled" });
  await editor.click({ position: { x: 100, y: 30 } });
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText("SELECT 1;");
  await page.getByRole("button", { name: "Run All", exact: true }).click();
  await expect(resultPanel.getByText("UE fixture connection interrupted", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "mock-workspace", exact: true })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Modules" });
  await nav.getByRole("button", { name: "API Client", exact: true }).click();
  await nav.getByRole("button", { name: "Database", exact: true }).click();
  await expect(editor).toContainText("SELECT 1;");
  await expect(page.getByRole("cell", { name: "mock-workspace", exact: true })).toBeVisible();
});

test("SSH task output preserves a scrolled reading position until following latest", async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.route("**/tauri/ssh.ts*", (route) => {
    if (new URL(route.request().url()).searchParams.has("original")) return route.continue();
    return route.fulfill({ contentType: "application/javascript", body: `
      export * from "./ssh.ts?original";
      export async function registerSshTaskRunChannel(onMessage) {
        const emit = event => onMessage({ workspaceId: "mock-workspace", ...event });
        window.__ueTaskEvent = emit;
        return () => { if (window.__ueTaskEvent === emit) delete window.__ueTaskEvent; };
      }
    ` });
  });
  await page.route("**/browser-mocks/ssh-tasks.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    import { mockStore } from "./state.ts";
    import { UNHANDLED } from "./types.ts";
    const workspaceId = "mock-workspace";
    mockStore.sshConnections = [{ id: "conn", workspaceId, name: "UE test connection", host: "127.0.0.1", port: 22, username: "fixture", authKind: "none", deletedAt: null, revision: 1 }];
    const task = { id: "task", workspaceId, name: "UE log test", description: "", sortOrder: 0, createdAt: "", updatedAt: "", deletedAt: null };
    const step = { id: "step", workspaceId, taskId: "task", name: "Read output", stepType: "command", position: 0, enabled: true, configVersion: 1, configJson: { command: "echo fixture", timeoutSeconds: 10 }, createdAt: "", updatedAt: "", deletedAt: null };
    const run = { id: "ue-run", workspaceId, taskId: "task", connectionId: "conn", status: "running", startedAt: "2026-11-09T00:00:00Z", finishedAt: null, logPath: "", errorMessage: null };
    export function handleSshTaskMock(command) {
      if (command === "ssh_tasks_list") return [task];
      if (command === "ssh_task_get") return { task, steps: [step], localBinding: { taskId: "task", workspaceId, defaultConnectionId: "conn", lastUsedConnectionId: "conn" } };
      if (command === "ssh_task_runs_list") return [run];
      if (command === "ssh_task_run") return run;
      return UNHANDLED;
    }
  ` }));
  await page.goto("/");
  await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "SSH Terminal" }).click();
  await page.getByRole("tab", { name: "Tasks", exact: true }).click();
  await page.getByRole("treeitem").filter({ hasText: "UE log test" }).click();
  await page.getByRole("button", { name: "Run", exact: true }).last().click();
  await page.getByRole("dialog").getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const output = page.getByLabel("Task output", { exact: true });
  const emit = (data: string) => page.evaluate((text) => {
    const emitEvent = (window as unknown as { __ueTaskEvent: (event: unknown) => void }).__ueTaskEvent;
    emitEvent({ runId: "ue-run", taskId: "task", kind: "output", stepId: "step", stream: "stdout", data: text, createdAt: new Date().toISOString() });
  }, data);
  await emit(Array.from({ length: 100 }, (_, i) => `line ${i}\n`).join(""));
  await expect(output).toContainText("line 99");
  await output.evaluate((node) => { node.scrollTop = 0; node.dispatchEvent(new Event("scroll")); });
  await emit("new diagnostic\n");
  await expect(output).toContainText("new diagnostic");
  await expect.poll(() => output.evaluate((node) => node.scrollTop)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("ssh-reading-position.png"), animations: "disabled" });
  const nav = page.getByRole("navigation", { name: "Modules" });
  await nav.getByRole("button", { name: "Database", exact: true }).click();
  await emit("received while hidden\n");
  await nav.getByRole("button", { name: "SSH Terminal", exact: true }).click();
  await expect(output).toContainText("received while hidden");
  await expect.poll(() => output.evaluate((node) => node.scrollTop)).toBe(0);
  await page.setViewportSize({ width: 960, height: 600 });
  await expect(page.getByRole("button", { name: "Follow latest output", exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Follow latest output", exact: true }).click();
  await expect(output).toBeFocused();
  await expect.poll(() => output.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(2);
  await emit("following again\n");
  await expect(output).toContainText("following again");
  await expect.poll(() => output.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(2);

  await page.evaluate(() => {
    const send = (window as unknown as { __ueTaskEvent: (event: unknown) => void }).__ueTaskEvent;
    const step = { runId: "ue-run", taskId: "task", stepId: "step", stepName: "Read output", position: 0, createdAt: "same timestamp" };
    send({ ...step, kind: "step", status: "running" });
    for (let index = 0; index < 4999; index++) {
      send({ ...step, kind: "output", stream: "stdout", data: `burst ${index}\n` });
    }
  });
  const lastLine = output.getByText("burst 4998", { exact: true });
  await expect(lastLine).toBeInViewport();
  const retained = await lastLine.elementHandle();
  await emit("after rollover\n");
  await expect(output.getByText("after rollover", { exact: true })).toBeInViewport();
  expect(await retained!.evaluate((node) => node.isConnected && node.textContent === "burst 4998\n")).toBe(true);
  await expect(page.getByRole("listitem").filter({ hasText: "Read output" }).getByText("Running", { exact: true })).toBeVisible();
  const stepButton = page.getByRole("button", { name: /Read output.*Running/ });
  await stepButton.press("Enter");
  await expect(output).toBeFocused();
  await expect(output.getByText("── Step 1: Read output ──", { exact: true }).first()).toBeInViewport();
  await expect(page.getByRole("button", { name: "Follow latest output" })).toBeVisible();
  await page.evaluate(() => {
    const send = (window as unknown as { __ueTaskEvent: (event: unknown) => void }).__ueTaskEvent;
    send({ runId: "ue-run", taskId: "task", stepId: "step", stepName: "Read output", position: 0,
      kind: "step", status: "failed", error: "fixture step failure", createdAt: "now" });
  });
  const failure = output.getByText("fixture step failure", { exact: true });
  await expect(failure).not.toBeInViewport();
  await page.getByRole("button", { name: /Read output.*Failed/ }).click();
  await expect(failure).toBeInViewport();
  await emit(Array.from({ length: 100 }, (_, i) => `later output ${i}\n`).join(""));
  await expect(output).toContainText("later output 99");
  await expect(failure).toBeInViewport();
  await expect(page.getByRole("button", { name: "Follow latest output" })).toBeVisible();
});
