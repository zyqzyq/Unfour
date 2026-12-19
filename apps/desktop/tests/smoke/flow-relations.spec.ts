import { expect, test, type Locator, type Page } from "@playwright/test";

async function openRelease(page: Page) {
  await page.goto("/flow-preview.html");
  await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
  await page.getByRole("button", { name: "关闭侧栏" }).click();
  await page.getByRole("button", { name: "适应画布" }).click();
}

const transform = (locator: Locator) => locator.evaluate((element) => (element as HTMLElement).style.transform);
const highlightedIds = (locator: Locator) => locator.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-id")).sort());

test("keeps the r2 A → C connection out of r1 details for A and the removed B", async ({ page }) => {
  await page.route("**/browser-mocks/flow.ts*", (route) => route.fulfill({ contentType: "application/javascript", body: `
    import { UNHANDLED } from "./types.ts";
    function definition(workspaceId, revision, successor) {
      const step = (id, next) => ({ id, name: id, kind: "wait", durationMs: 1, timeoutMs: 1000, next });
      return { id: "links", name: "Links", workspaceId, revision, inputs: [], steps: [step("A", successor), step(successor, null)] };
    }
    export function handleFlowMock(command, { workspaceId } = {}) {
      if (command === "flow_list") return [definition(workspaceId, 2, "C")];
      const summary = { id: "first", flowId: "links", status: "succeeded", startedAt: "2026-09-27T10:00:00Z", finishedAt: "2026-09-27T10:00:01Z" };
      if (command === "flow_runs_list") return [summary];
      if (command === "flow_run_get") return { ...summary, workspaceId, definition: definition(workspaceId, 1, "B"),
        context: { workspaceId, flowId: "links", inputs: {}, initiator: "human", confirmEffects: true }, resources: {}, error: null,
        steps: ["A", "B"].map((stepId) => ({ stepId, status: "succeeded", durationMs: 1, attempts: [], output: { node: stepId }, error: null })) };
      return UNHANDLED;
    }
  ` }));
  await page.goto("/");
  await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "Flow" }).click();
  await page.getByRole("button", { name: "Links", exact: true }).click();
  await page.getByTestId("rf__node-A").click();
  const toggle = page.getByRole("button", { name: "View connections" });
  const successorEdge = page.getByTestId("rf__edge-A:next");
  await toggle.click();
  await expect(successorEdge).toHaveAccessibleName("A → C");
  await expect(successorEdge).toHaveClass(/flow-related/);
  await page.locator(".flow-canvas-advanced > summary").click();
  await page.getByLabel("Insert on connection").selectOption("A:next");
  await expect(successorEdge).toHaveClass(/selected/);

  await page.getByRole("button", { name: "Run history" }).click();
  await page.getByRole("button").filter({ has: page.locator('time[datetime^="2026-09-27T10:00:00Z"]') }).click();
  const detail = page.getByRole("complementary", { name: "Run detail" });
  for (const id of ["A", "B"]) {
    await detail.getByLabel("Recorded node").selectOption(id);
    await expect(detail.getByText("Latest result", { exact: true }).locator("+ pre")).toContainText(`"node": "${id}"`);
    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".flow-related, .flow-unrelated")).toHaveCount(0);
    await expect(successorEdge).not.toHaveClass(/selected/);
  }
  await expect(detail.getByText(/This step no longer exists/)).toBeVisible();
  await expect(page.getByTestId("rf__node-B")).toHaveCount(0);
  await expect(page.getByText(/Node status and connections require/)).toBeVisible();
});

test("inspects direct connections from a branch and its join without changing the view or graph", async ({ page }) => {
  await page.setViewportSize({ width: 1640, height: 900 });
  await openRelease(page);
  const toggle = page.getByRole("button", { name: "查看关联" });
  const fit = page.getByRole("button", { name: "适应画布" });
  const viewport = page.locator(".react-flow__viewport");
  const nodes = page.locator(".react-flow__node.flow-related");
  const edges = page.locator(".react-flow__edge.flow-related");
  const branch = page.getByTestId("rf__node-verify");
  await branch.click();
  await fit.click();
  // Fit is queued. Read the baseline after both ends are inside the canvas.
  await expect(page.getByTestId("rf__node-$start")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("rf__node-$end")).toBeInViewport({ ratio: 1 });
  const before = await transform(viewport);
  await toggle.press("Enter");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(await highlightedIds(nodes)).toEqual(["gate", "join", "verify"]);
  expect(await highlightedIds(edges)).toEqual(["gate:false", "verify:next"]);
  await toggle.press("Escape");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await transform(viewport)).toBe(before);
  await expect(branch).toHaveClass(/selected/);
  await expect(nodes).toHaveCount(0);
  const join = page.getByTestId("rf__node-join");
  await join.click();
  await fit.click();
  await toggle.click();
  expect(await highlightedIds(nodes)).toEqual(["$end", "join", "settle", "verify"]);
  expect(await highlightedIds(edges)).toEqual(["join:next", "settle:next", "verify:next"]);
  await toggle.press("Space");
  await expect(join).toHaveClass(/selected/);

  // The node hit target, the edge hit path and its insertion button remain independent.
  await toggle.click();
  const position = await transform(join);
  const box = (await join.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 30, y + 32, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => transform(join)).not.toBe(position);
  const edge = page.getByTestId("rf__edge-verify:next");
  const point = await edge.locator(".react-flow__edge-interaction").evaluate((element) => {
    const path = element as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() * 0.22).matrixTransform(path.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(point.x, point.y);
  await expect(edge).toHaveClass(/selected/);
  await expect(toggle).toBeDisabled();
  await expect(edge.getByRole("button")).toHaveCSS("opacity", "1");
  await edge.getByRole("button").click();
  await page.getByRole("menuitem", { name: "等待", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(7);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("textbox", { name: "步骤名称", exact: true })).toHaveValue("等待");
  await expect(page.getByTestId("rf__edge-verify:next")).toHaveAccessibleName("等待服务就绪 → 等待");
  await expect(page.getByRole("button", { name: "插入节点 · 等待 → 等待发布窗口" })).toHaveCount(1);
});

test("keeps branch labels, arrowheads and run statuses readable in dark and narrow views", async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem("unfour.theme", "dark"));
  await page.setViewportSize({ width: 2020, height: 830 });
  await openRelease(page);
  await page.getByRole("button", { name: "运行历史", exact: true }).click();
  await page.getByRole("button").filter({ has: page.locator('time[datetime^="2026-09-27T10:00:00"]') }).click();
  await page.getByRole("button", { name: "定位：等待服务就绪 · 失败" }).click();
  const fit = page.getByRole("button", { name: "适应画布" });
  await fit.click();
  const toggle = page.getByRole("button", { name: "查看关联" });
  await toggle.click();
  const gate = page.getByTestId("rf__node-gate");
  await expect(gate.locator(".flow-canvas-port")).toHaveText(["满足", "不满足"]);
  const failed = page.getByTestId("rf__node-verify");
  await expect(failed.getByRole("status")).toHaveText("失败");
  const line = page.getByTestId("rf__edge-gate:false").locator(".react-flow__edge-path");
  const arrowMatchesLine = () => line.evaluate((path) => {
    const markerId = path.getAttribute("marker-end")?.match(/url\('#(.+)'\)/)?.[1];
    const arrow = document.getElementById(markerId ?? "")?.querySelector("polyline");
    return arrow && getComputedStyle(arrow).fill === getComputedStyle(path).stroke;
  });
  await expect.poll(arrowMatchesLine).toBe(true);
  await page.mouse.move(0, 0);
  await page.locator(".flow-canvas").screenshot({ path: testInfo.outputPath("flow-relations.png"), animations: "disabled" });
  await page.setViewportSize({ width: 800, height: 760 });
  await expect(toggle).toBeInViewport();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator(".flow-canvas").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await toggle.press("Escape");
  await expect(failed).toHaveClass(/selected/);
});
