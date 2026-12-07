import { expect, test, type Page } from "@playwright/test";

const sessionId = "temp-alt-screen";
const workspaceId = "mock-workspace";

async function openTemporaryTerminal(page: Page, pending: string[]) {
  const terminal = { handle: sessionId, workspaceId, status: "connected", displayName: "Test PTY", endpoint: "" };
  const inputs: unknown[] = [];
  await page.exposeFunction("drainPty", () => pending.splice(0).map(data => ({
    sessionId, kind: "output", createdAt: "", data,
  })));
  await page.exposeFunction("sendPtyInput", (input: unknown) => { inputs.push(input); });
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  // Substitute only the temporary PTY transport. Navigation, polling, the
  // bounded event queue, keyboard handling and both xterm buffers are real.
  await page.route("**/tauri/temporary-ssh.ts*", async route => {
    const original = new URL(route.request().url());
    if (original.searchParams.has("original")) return route.continue();
    original.searchParams.set("original", "1");
    await route.fulfill({ contentType: "text/javascript", body: `
      export * from ${JSON.stringify(original.href)};
      export const listTemporarySsh = async () => [${JSON.stringify(terminal)}];
      export const readTemporarySshOutput = () => window.drainPty();
      export const resizeTemporarySsh = async () => {};
      export const sendTemporarySshInput = input => window.sendPtyInput(input);
    ` });
  });
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: "Modules" });
  const ssh = nav.getByRole("button", { name: "SSH Terminal", exact: true });
  await ssh.click();
  await page.getByRole("tab", { name: "Test PTY" }).click();
  return { inputs, nav, ssh };
}

test("temporary SSH finds in the visible pane and copies the screen at menu action time", async ({ page }) => {
  const pending = ["\x1b[?1049h\x1b[Halternate screen ready"];
  const { inputs } = await openTemporaryTerminal(page, pending);
  // Capture this window's write without racing other browsers using the OS clipboard.
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => { sessionStorage.setItem("copiedScreen", text); };
  });
  const pane = page.locator(".xterm:visible");
  const rows = pane.locator(".xterm-rows");
  await expect(rows).toContainText("alternate screen ready");
  const surface = page.locator(".ssh-terminal-pane:visible");
  await pane.locator(".xterm-screen").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Find…/ }).click();
  const search = surface.getByRole("textbox", { name: "Search terminal output" });
  await expect(search).toBeFocused();
  await page.keyboard.type("alternate");
  await expect(surface.locator(".xterm-selection > div").first()).toBeVisible();
  await search.press("Escape");
  const input = surface.locator(".xterm-helper-textarea");
  await expect(input).toBeFocused();
  await input.press("Control+f");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("alternate");
  await search.press("Escape");
  expect(inputs).toEqual([]);
  await pane.locator(".xterm-screen").click({ button: "right" });
  pending.push("\r\n  日志已更新");
  await expect(rows).toContainText("日志已更新");
  await page.getByRole("menuitem", { name: "Copy Current Screen" }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("copiedScreen")))
    .toContain("alternate screen ready\n  日志已更新\n");
  await expect(input).toBeFocused();
});

test("temporary SSH retains the alternate screen across hidden output and cache eviction", async ({ page }) => {
  const primary = "original shell screen";
  const marker = "last hidden block";
  const pending = [primary + "\x1b[?1049h\x1b[Halternate screen ready"];
  const { inputs, nav, ssh } = await openTemporaryTerminal(page, pending);
  const pane = page.locator(".xterm:visible");
  const rows = pane.locator(".xterm-rows");
  await expect(rows).toContainText("alternate screen ready");
  await expect(rows).not.toContainText(primary);
  const original = await pane.evaluateHandle(node => node);
  await nav.getByRole("button", { name: "API Client", exact: true }).click();
  await expect(pane).toHaveCount(0);

  for (let index = 0; index < 9; index++) {
    const label = index === 8 ? marker : `block ${index + 1}`;
    const suffix = "\r" + label + "\r\n";
    pending.push("x\r".repeat(16 * 1024).slice(0, 32 * 1024 - suffix.length) + suffix);
    await expect.poll(() => pending.length).toBe(0);
  }
  expect(await original.evaluate(node => node.querySelector(".xterm-rows")?.textContent)).not.toContain("block 1");
  await ssh.click();
  expect(await pane.evaluate((node, previous) => node === previous, original)).toBe(true);
  await expect.poll(async () => (await rows.textContent())?.split(marker).length).toBe(2);
  await expect(rows).toContainText("block 1");
  await expect(pane.locator(".xterm-helper-textarea")).toBeFocused();
  await page.keyboard.type("q");
  await expect.poll(() => inputs).toEqual([{ workspaceId, sessionId, data: "q" }]);
  // Leaving DECSET 1049 must restore the original shell screen. Resetting
  // xterm and replaying the bounded tail would lose the original shell screen.
  pending.push("\x1b[?1049l");
  await expect(rows).toContainText(primary);
  await expect(rows).not.toContainText(marker);
  await original.dispose();
});
