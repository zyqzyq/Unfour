// Windows desktop benchmark. Run from the repo with an isolated test build and
// no other Unfour window in this session (single-instance application).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { cpus, release, tmpdir, totalmem } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { preview } from "vite";

const [executable, resultFile, ...options] = process.argv.slice(2);
const debugAssets = options.length && !options[0].startsWith("--") ? options.shift() : undefined;
const supported = ["--quiet-host", "--trace", "--short-setup", "--paced", "--no-blur", "--settled-dialog", "--fade-dialog", "--static-scrim", "--verify-resize"];
for (const option of options) assert.ok(supported.includes(option), "Unknown benchmark option: " + option);
const checkQuietHost = options.includes("--quiet-host");
const diagnose = options.includes("--trace");
const idleDuration = options.includes("--short-setup") ? 3600 : 15000;
const pace = options.includes("--paced") ? 100 : 0;
const traceFor = async (page, label) => (await import("./trace-switch.mjs")).startSwitchTrace(page, label, resultFile);
if (process.platform !== "win32" || !executable || !resultFile) {
  throw new Error("Usage: node scripts/bastion/measure-desktop.mjs <unfour.exe> <new-results.json> [assets-for-debug-exe] [" + supported.join(" ") + "]");
}
const root = await mkdtemp(join(tmpdir(), "unfour-perf-"));
const profile = join(root, "webview");
await mkdir(profile);
const body = JSON.stringify({ rows: Array.from({ length: 800 }, (_, id) => ({ id, name: "fixture-row-" + id })) });
const http = createServer((req, res) => {
  if (new URL(req.url, "http://127.0.0.1").pathname !== "/fixture") { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": "application/json" }).end(body);
});
http.listen(0, "127.0.0.1");
await once(http, "listening");
const fixtureUrl = "http://127.0.0.1:" + http.address().port + "/fixture";
const proxy = createServer((_, res) => res.writeHead(503).end());
proxy.on("connect", (_, socket) => socket.destroy());
proxy.listen(0, "127.0.0.1");
await once(proxy, "listening");
const proxyUrl = "http://127.0.0.1:" + proxy.address().port;
let app, browser, sampler, server;
const samples = [], scenarios = [], interactions = [], pageErrors = [];
async function scenario(name, run) {
  const startMs = Date.now();
  await run();
  scenarios.push({ name, startMs, endMs: Date.now() });
}
async function waitForPort() {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (app.exitCode !== null) throw new Error("Native test instance exited before creating its WebView");
    const contents = await readFile(join(profile, "EBWebView", "DevToolsActivePort"), "utf8").catch(() => "");
    if (contents) return Number(contents.split(/\r?\n/)[0]);
    await delay(150);
  }
  throw new Error("Test WebView did not publish its local debugging port");
}
try {
  if (debugAssets) server = await preview({
    configFile: false, build: { outDir: resolve(debugAssets) }, preview: { host: "localhost", port: 1420, strictPort: true },
  });
  app = spawn(resolve(executable), [], { windowsHide: true, stdio: ["ignore", "ignore", "inherit"], env: {
    ...process.env, UNFOUR_DATA_DIR: join(root, "workspace"), WEBVIEW2_USER_DATA_FOLDER: profile,
    HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, ALL_PROXY: proxyUrl, NO_PROXY: "127.0.0.1,localhost,tauri.localhost",
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --proxy-server=" + proxyUrl + " --proxy-bypass-list=localhost;127.0.0.1;tauri.localhost",
  } });
  app.on("error", (err) => console.error(err.message));
  browser = await chromium.connectOverCDP("http://127.0.0.1:" + await waitForPort());
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent("page");
  await page.waitForURL(debugAssets ? /^http:\/\/localhost:1420\// : /^https?:\/\/tauri\.localhost\//);
  await page.evaluate(() => {
    localStorage.setItem("unfour.locale", "en");
    localStorage.setItem("unfour.theme", "light");
  });
  await page.reload();
  page.on("pageerror", (error) => pageErrors.push(error.name));
  const nav = page.getByRole("navigation", { name: "Modules" });
  const url = page.getByRole("textbox", { name: "Request URL", exact: true });
  await expect(url).toBeVisible({ timeout: 30000 });
  const browserProtocol = await browser.newBrowserCDPSession();
  const gpuInfo = await browserProtocol.send("SystemInfo.getInfo");
  const runtime = { version: browser.version(), gpu: gpuInfo.gpu.devices.map((d) => d.deviceString),
    renderer: gpuInfo.gpu.auxAttributes.glRenderer, featureStatus: gpuInfo.gpu.featureStatus,
    viewport: await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]) };
  sampler = spawn("powershell.exe", ["-NoProfile", "-File", fileURLToPath(new URL("./sample-desktop-processes.ps1", import.meta.url)),
    "-AppProcessId", String(app.pid), "-Seconds", "600", ...(checkQuietHost ? ["-CheckQuietHost"] : [])], { windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
  const lines = createInterface({ input: sampler.stdout });
  lines.on("line", (line) => samples.push(JSON.parse(line)));
  await delay(8000);
  assert.ok(samples.some(s => s.rows.some(row => row.group === "webview2")), "Missing test WebView2 process counters");
  const scriptsAtStartup = await page.evaluate(() => performance.getEntriesByType("resource")
    .filter(e => e.name.endsWith(".js")).map(e => new URL(e.name).pathname));
  await scenario("idle-startup", () => delay(idleDuration));
  await url.fill(fixtureUrl);
  await page.getByRole("button", { name: "Send", exact: true }).first().click();
  await expect(page.getByText("200 OK", { exact: true })).toBeVisible();
  await expect(page.locator(".monaco-editor:visible").first()).toBeVisible();
  assert.ok(await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const { activeWorkspaceId } = await invoke("workspace_list");
    const history = await invoke("api_history_list", { workspaceId: activeWorkspaceId });
    return history.some(item => item.url.includes("/fixture"));
  }), "Native API history is missing the loopback request");
  await delay(1000);
  await scenario("idle-api", () => delay(idleDuration));
  const markers = {
    "SSH Terminal": page.getByRole("tab", { name: "Connections", exact: true }),
    Database: page.getByRole("heading", { name: "Add your first database connection" }),
    Flow: page.getByRole("button", { name: "New Flow", exact: true }).first(),
    "API Client": url,
  };
  const markerFor = locator => locator.evaluate(el => ({
    selector: el.tagName + (el.hasAttribute("role") ? '[role="' + el.getAttribute("role") + '"]' : ""),
    label: el.getAttribute("aria-label"), text: el.textContent.trim(),
  }));
  const expectedMarkers = { "API Client": await markerFor(url) };
  for (const [name, scene] of [["SSH Terminal", "idle-ssh"], ["Database", "idle-database"], ["Flow", "idle-flow"]]) {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(markers[name]).toBeVisible();
    expectedMarkers[name] = await markerFor(markers[name]);
    await delay(1000);
    await scenario(scene, () => delay(idleDuration));
  }
  // Event -> second animation frame following the visible DOM change.
  // On a local desktop this is a presentation opportunity, not a measurement of an RDP client.
  const arm = (locator, event, marker = null, label) => locator.evaluate((el, { type, marker, label }) => el.addEventListener(type, () => {
    const start = performance.now();
    if (label) performance.mark(label + ":click");
    window.__unfourPerfFrame = new Promise((resolve, reject) => {
      function observe() {
        const ready = type === "change" ? document.documentElement.dataset.theme === el.value :
          el.getAttribute("aria-current") === "page" && Array.from(document.querySelectorAll(marker.selector)).some(node =>
            (marker.label ? node.getAttribute("aria-label") === marker.label : node.textContent.trim() === marker.text) && node.getClientRects().length);
        if (ready) {
          if (label) performance.mark(label + ":ready");
          requestAnimationFrame(() => {
            const end = performance.now();
            if (label) performance.mark(label + ":frame");
            resolve({ ms: end - start, startMs: performance.timeOrigin + start, endMs: performance.timeOrigin + end });
          });
        }
        else if (performance.now() - start > 5000) reject(new Error("UI state did not change"));
        else requestAnimationFrame(observe);
      }
      requestAnimationFrame(observe);
    });
  }, { capture: true, once: true }), { type: event, marker, label });
  const finish = () => page.evaluate(() => window.__unfourPerfFrame);
  // Tauri's custom-protocol transport exposes command names in the request
  // path. Only count names during diagnostics; discard arguments and headers.
  const ipcDuringNavigation = {};
  const countIpc = request => {
    const dst = new URL(request.url());
    if (dst.hostname !== "ipc.localhost" && dst.protocol !== "ipc:") return;
    const name = decodeURIComponent(dst.pathname.slice(1));
    ipcDuringNavigation[name] = (ipcDuringNavigation[name] ?? 0) + 1;
  };
  if (diagnose) page.on("request", countIpc);
  await scenario("continuous-navigation", async () => {
    let nextClick = 0;
    let stopTrace;
    for (let cycle = 0; cycle < 48; cycle++) {
      if (diagnose && cycle === 0) stopTrace = await traceFor(page, "navigation");
      for (const name of ["API Client", "SSH Terminal", "Database", "Flow"]) {
        const button = nav.getByRole("button", { name, exact: true });
        await arm(button, "click", expectedMarkers[name], diagnose && cycle < 3 ? "nav-" + cycle + "-" + name.split(" ")[0] : undefined);
        if (pace) {
          await delay(Math.max(0, nextClick - performance.now()));
          nextClick = performance.now() + pace;
        }
        await button.click();
        await expect(markers[name]).toBeVisible();
        interactions.push({ action: "navigate", target: name, ...await finish() });
      }
      if (stopTrace && cycle === 2) await stopTrace();
    }
  });
  if (diagnose) page.off("request", countIpc);
  await nav.getByRole("button", { name: "API Client", exact: true }).click();
  await expect(page.getByText("200 OK", { exact: true })).toBeVisible();
  if (options.includes("--no-blur")) await page.addStyleTag({ content: ".u-dialog-overlay { backdrop-filter: none !important }" });
  if (options.includes("--fade-dialog")) await page.addStyleTag({ content: '@keyframes bench-fade { from { opacity: 0 } to { opacity: 1 } } .u-dialog-content[data-state="open"] { animation-name: bench-fade !important }' });
  if (options.includes("--static-scrim")) await page.addStyleTag({ content: '.u-dialog-overlay[data-state="open"] { animation: none !important }' });
  const stopThemeTrace = diagnose ? await traceFor(page, "first-theme") : null;
  const settings = page.locator(".app-shell > header").getByRole("button", { name: "Settings", exact: true });
  if (diagnose) await settings.evaluate(el => el.addEventListener("click", () => {
    performance.mark("settings:click");
    new MutationObserver((_, observer) => {
      performance.mark("theme:applied");
      observer.disconnect();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }, { capture: true, once: true }));
  await settings.click();
  const select = page.getByRole("dialog").getByRole("combobox", { name: "Theme", exact: true });
  if (options.includes("--settled-dialog")) await select.evaluate(async () => {
    const elements = document.querySelectorAll(".u-dialog-overlay,.u-dialog-content");
    await Promise.allSettled(Array.from(elements).flatMap(el => el.getAnimations().map(a => a.finished)));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await scenario("theme", async () => {
    for (let index = 0; index < 12; index++) {
      const next = index % 2 === 0 ? "dark" : "light";
      await arm(select, "change", null, diagnose && index === 0 ? "theme" : undefined);
      await select.selectOption(next);
      await expect(page.locator("html")).toHaveAttribute("data-theme", next);
      interactions.push({ action: "theme", target: next, ...await finish() });
      if (stopThemeTrace && index === 0) await stopThemeTrace();
      await delay(250);
    }
  });
  let resizeVerification;
  if (options.includes("--verify-resize")) {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    const [width, height] = runtime.viewport;
    const wideViewport = { width: 1440, height: 900 };
    const narrowViewport = { width: 1080, height: 760 };
    await page.setViewportSize(wideViewport);
    const editor = page.locator(".monaco-editor:visible");
    const original = await editor.evaluateHandle(node => node);
    const measure = () => editor.evaluate(node => ({
      layout: getComputedStyle(node.closest("[data-group]")).flexDirection,
      width: node.parentElement.clientWidth, height: node.parentElement.clientHeight,
      editorWidth: node.clientWidth, editorHeight: node.clientHeight,
    }));
    async function expectEditorFits() {
      await expect(editor.locator(".view-lines")).toContainText("fixture-row-");
      assert.ok(await editor.evaluate((node, previous) => node === previous, original), "Response editor was replaced");
      await expect.poll(async () => {
        const size = await measure();
        return Math.max(Math.abs(size.width - size.editorWidth), Math.abs(size.height - size.editorHeight));
      }).toBeLessThanOrEqual(1);
      return measure();
    }
    // The 760px breakpoint applies to the split host, inside the sidebar.
    await expect.poll(async () => (await measure()).layout).toBe("row");
    const initial = await expectEditorFits();
    await nav.getByRole("button", { name: "Database", exact: true }).click();
    await expect(markers.Database).toBeVisible();
    await page.setViewportSize(narrowViewport);
    await nav.getByRole("button", { name: "API Client", exact: true }).click();
    await expect.poll(async () => (await measure()).layout).toBe("column");
    const sizeChange = size => Math.max(Math.abs(size.width - initial.width), Math.abs(size.height - initial.height));
    await expect.poll(async () => sizeChange(await measure())).toBeGreaterThan(1);
    const resized = await expectEditorFits();
    await page.setViewportSize(wideViewport);
    await expect.poll(async () => (await measure()).layout).toBe(initial.layout);
    await expect.poll(async () => sizeChange(await measure())).toBeLessThanOrEqual(1);
    const restored = await expectEditorFits();
    await expect(page.getByText("200 OK", { exact: true })).toBeVisible();
    resizeVerification = { wideViewport, narrowViewport, initial, resized, restored };
    await original.dispose();
    await page.setViewportSize({ width, height });
  }
  assert.deepEqual(pageErrors, []);
  for (const { name, startMs, endMs } of scenarios) {
    const complete = samples.filter(s => s.timeMs >= startMs && s.timeMs <= endMs &&
      ["unfour", "webview2", "dwm"].every(group => s.rows.some(r => r.group === group)));
    assert.ok(complete.length >= 2, "Insufficient native/DWM samples for " + name);
  }
  if (checkQuietHost) {
    assert.equal(sampler.exitCode, null, "Quiet-host monitoring stopped");
    assert.ok(samples.some(s => Array.isArray(s.workloads)), "Missing build/test monitor");
    assert.ok(!samples.some(s => s.workloads?.length), "A build or test ran during measurement");
  }
  const { processInfo } = await browserProtocol.send("SystemInfo.getProcessInfo");
  const processRoles = Object.fromEntries(processInfo.map(p => [p.id, p.type]));
  await writeFile(resultFile, JSON.stringify({ os: release(), totalMemoryBytes: totalmem(), processRoles, checkQuietHost, options,
    ipcDuringNavigation: diagnose ? ipcDuringNavigation : undefined,
    logicalProcessors: cpus().length, runtime, fixtureBytes: Buffer.byteLength(body), scriptsAtStartup,
    scenarios, interactions, samples, pageErrors, resizeVerification }, null, 2), { flag: "wx" });
  console.log("Wrote desktop benchmark to " + resultFile);
} finally {
  sampler?.kill();
  await browser?.close().catch(() => {});
  if (app && app.exitCode === null) app.kill();
  await server?.close();
  proxy.close();
  http.close();
  if (dirname(root) === resolve(tmpdir()) && basename(root).startsWith("unfour-perf-")) {
    await rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
      .catch(() => console.warn("Windows still holds the disposable test profile: " + root));
  }
}
