import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 900, height: 760 } });

test("inspect a failed release, restore its draft and insert into its original branch at 900px", async ({ page }) => {
  await page.goto("/flow-preview.html");
  await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
  await page.getByRole("button", { name: "运行历史", exact: true }).click();
  await page.getByRole("button").filter({ has: page.locator('time[datetime^="2026-09-27T10:00:00"]') }).click();
  await page.getByRole("button", { name: "定位：等待服务就绪 · 失败" }).click();
  await expect(page.getByTestId("rf__node-verify")).toHaveClass(/selected/);
  await page.getByRole("button", { name: "修改此步骤" }).click();
  const stepName = page.getByRole("textbox", { name: "步骤名称", exact: true });
  await stepName.fill("等待服务就绪（草稿）");
  const panel = page.locator(".flow-inspector");
  const args = page.getByLabel("参数（JSON）", { exact: true });
  await panel.locator("details:visible").filter({ has: args }).locator("summary").click();
  const original = await args.inputValue();
  await args.fill('{"url":');
  await panel.getByRole("radio", { name: "最近运行" }).click();
  await expect(panel.getByText("记录版本 r3")).toBeVisible();
  await expect(panel.getByText("1248 ms", { exact: false })).toBeVisible();
  await expect(panel.getByText("Readiness probe timed out")).toBeVisible();
  await panel.getByText("完整步骤 JSON").click();
  await expect(panel.locator("pre:visible")).toContainText("FLOW_FAILURE_CONDITION");
  await page.getByRole("alert").getByRole("button", { name: "等待服务就绪（草稿）" }).click();
  await expect(panel.getByRole("radio", { name: "配置" })).toBeChecked();
  await expect(args).toHaveValue('{"url":');
  await args.fill(original);
  await expect(stepName).toHaveValue("等待服务就绪（草稿）");

  await panel.getByRole("radio", { name: "最近运行" }).click();
  await page.getByRole("button", { name: "适应画布" }).click();
  const branch = page.getByTestId("rf__edge-gate:false");
  const button = branch.locator("button");
  const line = branch.locator(".react-flow__edge-interaction");
  // Fit can move the curve after the click. Follow its current midpoint
  // until the pointer actually reaches this branch.
  await expect.poll(async () => {
    const point = await line.evaluate((element) => {
      const path = element as SVGPathElement;
      const p = path.getPointAtLength(path.getTotalLength() * 0.5).matrixTransform(path.getScreenCTM()!);
      return { x: p.x, y: p.y };
    });
    await page.mouse.move(point.x, point.y);
    return branch.evaluate((element) => element.matches(":hover"));
  }).toBe(true);
  await expect(button).toHaveCSS("opacity", "1");
  await button.click();
  const item = page.getByRole("menuitem", { name: "等待", exact: true });
  await item.hover();
  await expect(button).toHaveCSS("opacity", "1");
  await item.click();
  await expect(panel.getByRole("radio", { name: "配置" })).toBeChecked();
  await expect(stepName).toHaveValue("等待");
  await stepName.fill("再次检查前等待");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("r4", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "适应画布" }).click();
  await page.getByTestId("rf__node-gate").click();
  await expect(panel.getByRole("combobox", { name: "满足时", exact: true }).locator("option:checked")).toHaveText("等待流量稳定");
  await expect(panel.getByRole("combobox", { name: "不满足时", exact: true }).locator("option:checked")).toHaveText("再次检查前等待");
  await expect(page.getByRole("button", { name: "插入节点 · 再次检查前等待 → 等待服务就绪（草稿）" })).toHaveCount(1);
});

async function recordRunFromAnotherCaller(page: Page, ready: boolean) {
  await page.evaluate(async ({ fixture, ready }) => {
    const { recordReadinessRun } = await import(fixture);
    recordReadinessRun(ready);
  }, { fixture: "/tests/fixtures/flow-preview.ts", ready });
}

test("refreshes an open step inspector after external runs, including a skipped step", async ({ page }) => {
  await page.goto("/flow-preview.html?history=empty");
  await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
  await page.getByRole("button", { name: "适应画布" }).click();
  const verify = page.getByTestId("rf__node-verify");
  await verify.click();
  const panel = page.locator(".flow-inspector");
  const stepName = panel.getByRole("textbox", { name: "步骤名称", exact: true });
  await stepName.fill("待保存的就绪探测");
  const recent = panel.getByRole("radio", { name: "最近运行" });
  await recent.click();
  await expect(panel.getByText("暂无运行记录。")).toBeVisible();
  const refresh = panel.getByRole("button", { name: "刷新最近运行" });
  await recordRunFromAnotherCaller(page, false);
  await refresh.click();
  await expect(panel.getByText("Readiness probe timed out")).toBeVisible();
  await recordRunFromAnotherCaller(page, true);
  await refresh.click();
  await expect(panel.getByText("此次未执行此步骤。")).toBeVisible();
  await expect(panel.getByText("Readiness probe timed out")).toHaveCount(0);
  await expect(verify).toHaveClass(/selected/);
  await page.getByRole("button", { name: "适应画布" }).click();
  await page.getByTestId("rf__node-settle").click();
  await expect(recent).toBeChecked();
  await expect(panel.getByText(/5000 ms/)).toBeVisible();
  await page.getByRole("button", { name: "适应画布" }).click();
  await verify.click();
  await panel.getByRole("radio", { name: "配置" }).click();
  await expect(stepName).toHaveValue("待保存的就绪探测");
});
