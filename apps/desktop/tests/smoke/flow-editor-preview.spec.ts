import { expect, test } from "@playwright/test";

test("inspect a failed release, restore its draft and insert into its original branch at 900px", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 760 });
  await page.goto("/flow-preview.html");
  await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
  await page.getByRole("button", { name: "运行历史", exact: true }).click();
  await page.getByRole("button", { name: /2026-09-27T10:00:00/ }).click();
  await page.getByRole("button", { name: "定位：等待服务就绪 · 失败" }).click();
  await expect(page.getByTestId("rf__node-verify")).toHaveClass(/selected/);
  await page.getByRole("button", { name: "修改此步骤" }).click();
  const stepName = page.getByRole("textbox", { name: "步骤名称", exact: true });
  await stepName.fill("等待服务就绪（草稿）");
  const panel = page.locator(".flow-inspector");
  await panel.getByRole("radio", { name: "最近运行" }).click();
  await expect(panel.getByText("记录版本 r3")).toBeVisible();
  await expect(panel.getByText("1248 ms", { exact: false })).toBeVisible();
  await expect(panel.getByText("Readiness probe timed out")).toBeVisible();
  await panel.getByText("完整步骤 JSON").click();
  await expect(panel.locator("pre:visible")).toContainText("FLOW_FAILURE_CONDITION");
  await panel.getByRole("radio", { name: "配置" }).click();
  await expect(stepName).toHaveValue("等待服务就绪（草稿）");

  await page.getByRole("button", { name: "适应画布" }).click();
  const branch = page.getByTestId("rf__edge-gate:false");
  const button = branch.locator("button");
  const line = branch.locator(".react-flow__edge-interaction");
  const point = await line.evaluate((element) => {
    const path = element as SVGPathElement;
    const p = path.getPointAtLength(path.getTotalLength() * 0.5).matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  await page.mouse.move(point.x, point.y);
  await expect(button).toHaveCSS("opacity", "1");
  await button.click();
  const item = page.getByRole("menuitem", { name: "等待", exact: true });
  await item.hover();
  await expect(button).toHaveCSS("opacity", "1");
  await item.click();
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
