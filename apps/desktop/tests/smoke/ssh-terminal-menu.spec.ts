import { expect, test, type Locator } from "@playwright/test";
import { openSshScene, prepareWorkbenchScene } from "./workbench-fixtures";

// These tests exercise the system clipboard, shared by browser windows on Windows.
test.describe.configure({ mode: "default" });

async function selectFirstWord(pane: Locator) {
  await pane.locator(".xterm-screen").dblclick({ position: { x: 14, y: 7 } });
  await expect(pane.locator(".xterm-selection > div").first()).toBeVisible();
}

function openMenu(pane: Locator) {
  return pane.locator(".xterm-screen").click({ button: "right", position: { x: 170, y: 65 } });
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme} terminal menu with and without a selection`, async ({ page }, testInfo) => {
    await prepareWorkbenchScene(page, theme, { locale: "zh-CN" });
    await page.goto("/");
    await page.getByRole("button", { name: "SSH 终端", exact: true }).click();
    const pane = page.locator(".ssh-terminal-pane:visible");
    await expect(pane).toContainText("Atlas development server");
    for (const selected of [false, true]) {
      if (selected) await selectFirstWord(pane);
      await openMenu(pane);
      const menu = page.getByRole("menu");
      const items = menu.getByRole("menuitem");
      await expect(items).toHaveText([
        "复制选区Ctrl+Shift+C", "从剪贴板粘贴Ctrl+V", "粘贴选区",
        selected ? "查找所选文本Ctrl+F" : "查找…Ctrl+F", "复制当前屏幕", "全选",
      ]);
      await expect(menu.getByRole("separator")).toHaveCount(1);
      await expect(items.nth(0)).toBeEnabled({ enabled: selected });
      await expect(items.nth(2)).toBeEnabled({ enabled: selected });
      await expect(menu.locator("svg[width='13']")).toHaveCount(6);
      await items.nth(1).hover();
      await expect(items.nth(1)).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath(`${theme}-${selected ? "selected" : "empty"}.png`) });
      await page.keyboard.press("ArrowDown");
      await expect(items.nth(selected ? 2 : 3)).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(pane.locator(".xterm-helper-textarea")).toBeFocused();
    }
    await page.getByRole("tab", { name: /developer@dev.example.test/ }).click({ button: "right" });
    await expect(page.getByRole("menuitem").filter({ hasText: "Ctrl+L" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${theme}-tab.png`) });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Development server", exact: true }).hover();
    await page.getByRole("button", { name: "Development server 的 SSH 操作" }).click();
    await expect(page.getByRole("menuitem").first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${theme}-dropdown.png`) });
  });
}

test("find and copy in the read-only split use the clicked terminal", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const inputs: unknown[] = [];
  await page.exposeFunction("recordSplitInput", (input: unknown) => inputs.push(input));
  await page.route("**/browser-mocks/ssh.ts*", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const inputBranch = 'if (command === "ssh_session_input") {';
    expect(source).toContain(inputBranch);
    const body = source.replace("sessionId: crypto.randomUUID()", 'sessionId: "split-primary"')
      .replace(inputBranch, inputBranch + " window.recordSplitInput(args.input);");
    await route.fulfill({ response, body });
  });
  await prepareWorkbenchScene(page, "dark", { sshOutput: "ERROR first\n\x1b[1GERROR second" });
  await page.goto("/");
  await openSshScene(page);
  await page.getByRole("button", { name: "Development server", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in Split Pane" }).click();
  const panes = page.locator(".ssh-terminal-pane:visible");
  await expect(panes).toHaveCount(2);
  const primary = panes.first();
  const secondary = panes.last();
  await expect(secondary).toContainText("ERROR second");
  await selectFirstWord(secondary);
  const highlight = secondary.locator(".xterm-selection > div").first();
  const firstTop = await highlight.evaluate((el) => el.getBoundingClientRect().top);
  await openMenu(secondary);
  await expect(page.getByRole("menuitem", { name: /^Paste from Clipboard/ })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Paste Selection" })).toBeDisabled();
  await page.getByRole("menuitem", { name: /^Find Selected Text/ }).click();
  const search = secondary.getByRole("textbox", { name: "Search terminal output" });
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("ERROR");
  // The initial search selects the current occurrence. Enter advances from
  // that result, which also verifies the query was run immediately.
  await search.press("Enter");
  await expect.poll(() => highlight.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(firstTop);
  await expect(primary.locator(".xterm-selection > div")).toHaveCount(0);
  await search.press("Shift+Enter");
  await expect.poll(() => highlight.evaluate((el) => el.getBoundingClientRect().top)).toBe(firstTop);
  await search.press("Escape");
  const input = secondary.locator(".xterm-helper-textarea");
  await expect(input).toBeFocused();
  await input.press("Control+f");
  await expect(search).toBeFocused();
  await search.press("Escape");
  await openMenu(secondary);
  await page.getByRole("menuitem", { name: "Copy Current Screen" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/ERROR first\r?\nERROR second/);
  await expect(input).toBeFocused();
  await page.keyboard.type("readonly");
  await primary.locator(".xterm-helper-textarea").focus();
  await page.keyboard.type("x");
  await expect.poll(() => inputs).toEqual([{ workspaceId: "mock-workspace", sessionId: "split-primary", data: "x" }]);
});

test("copy current screen keeps a scrolled viewport and its selection", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const lines = Array.from({ length: 100 }, (_, index) => `entry${index}  终端日志`);
  await prepareWorkbenchScene(page, "light", { sshOutput: lines.join("\n\x1b[1G") });
  await page.goto("/");
  await openSshScene(page);
  const pane = page.locator(".ssh-terminal-pane:visible");
  const rows = pane.locator(".xterm-rows > div");
  await expect(pane).toContainText(lines[99]);
  const input = pane.locator(".xterm-helper-textarea");
  const rowCount = await rows.count();
  for (let offset = 0; offset < lines.length; offset += rowCount - 1) {
    await input.press("Shift+PageUp");
  }
  await expect(rows.first()).toHaveText(lines[0]);
  await selectFirstWord(pane);
  await openMenu(pane);
  await page.getByRole("menuitem", { name: "Copy Current Screen" }).click();
  await expect.poll(() => page.evaluate(async () => (await navigator.clipboard.readText()).split(/\r?\n/)))
    .toEqual(lines.slice(0, rowCount));
  await expect(rows.first()).toHaveText(lines[0]);
  await expect(pane.locator(".xterm-helper-textarea")).toBeFocused();
  await page.keyboard.press("Control+Shift+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("entry0");
});

test("a pending connection activating B invalidates A's open terminal menu", async ({ page }) => {
  let release!: () => void;
  const connected = new Promise<void>(resolve => { release = resolve; });
  let connecting = false;
  await page.exposeFunction("waitForConnection", () => { connecting = true; return connected; });
  await prepareWorkbenchScene(page, "light");
  await page.route("**/browser-mocks/ssh.ts*", async route => {
    const response = await route.fetch();
    const source = await response.text();
    const original = "export function handleSshMock(";
    expect(source).toContain(original);
    await route.fulfill({ response, body: source.replace(original, "function handleOriginalSshMock(") + `
      export function handleSshMock(command, args) {
        if (command === "ssh_session_connect") return window.waitForConnection().then(() => handleOriginalSshMock(command, args));
        return handleOriginalSshMock(command, args);
      }` });
  });
  await page.goto("/");
  await openSshScene(page);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => sessionStorage.setItem("menu-copy", text);
  });
  await page.getByRole("tab", { name: /developer@dev.example.test/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Duplicate \/ Open in New Tab/ }).click();
  await expect.poll(() => connecting).toBe(true);
  const pane = page.locator(".ssh-terminal-pane:visible").first();
  await expect(pane).toContainText("Atlas development server");
  await openMenu(pane);
  const copy = page.getByRole("menuitem", { name: "Copy Current Screen" });
  await expect(copy).toBeVisible();
  release();
  await expect(pane).toContainText("Connected to developer@dev.example.test");
  if (await copy.isVisible()) await copy.click();
  expect(await page.evaluate(() => sessionStorage.getItem("menu-copy"))).toBeNull();
  await openMenu(pane);
  await copy.click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("menu-copy"))).toContain("Connected to developer@dev.example.test");
});
