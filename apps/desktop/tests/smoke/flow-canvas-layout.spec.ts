import { expect, test, type Page } from "@playwright/test";

function edgeCrossesNode(page: Page, edge: string, blockers: string[]) {
  return page.getByTestId(`rf__edge-${edge}`).locator("path.react-flow__edge-path").evaluate((element, ids) => {
    const path = element as SVGPathElement;
    const transform = path.getScreenCTM()!;
    const rects = ids.map((id) => document.querySelector(`.react-flow__node[data-id="${id}"]`)!.getBoundingClientRect());
    for (let at = 0; at < path.getTotalLength(); at += 3) {
      const { x, y } = path.getPointAtLength(at).matrixTransform(transform);
      if (rects.some((rect) => x > rect.left && x < rect.right && y > rect.top && y < rect.bottom)) return true;
    }
    return false;
  }, blockers);
}

test("orders B's targets by outlet when C is also a direct successor of A", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 900, height: 760 });
  await page.goto("/flow-preview.html");
  await page.getByRole("button", { name: "共享后继分支", exact: true }).click();
  await page.getByRole("button", { name: "关闭侧栏" }).click();
  const fit = page.getByRole("button", { name: "适应画布" });
  await fit.click();
  const centerY = (node: string, handle: string) => page.getByTestId(`rf__node-${node}`)
    .locator(`[data-handleid="${handle}"]`).evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
  await expect(page.getByTestId("rf__edge-B:true")).toHaveAccessibleName(/满足 → D/);
  await expect(page.getByTestId("rf__edge-B:false")).toHaveAccessibleName(/不满足 → C/);
  expect(await centerY("D", "in")).toBeLessThan(await centerY("B", "true"));
  expect(await centerY("C", "in")).toBeGreaterThan(await centerY("B", "false"));
  expect(await edgeCrossesNode(page, "A:true", ["B", "D"]), "A → C should remain visible past B and D").toBe(false);

  await page.setViewportSize({ width: 1840, height: 900 });
  await fit.click();
  await page.mouse.move(0, 0);
  await page.locator(".flow-page").screenshot({ path: testInfo.outputPath("shared-successor.png"), animations: "disabled" });

  await page.getByRole("button", { name: "整理画布" }).click();
  await expect(page.getByText("r1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("r2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
  await page.getByRole("button", { name: "共享后继分支", exact: true }).click();
  await expect(page.locator(".flow-node-title")).toHaveText(["A · 服务已就绪？", "B · 需要重试？", "C · 等待发布", "D · 等待重试"]);
  await expect(page.getByTestId("rf__edge-A:true")).toHaveAccessibleName(/满足 → C/);
  await expect(page.getByTestId("rf__edge-A:false")).toHaveAccessibleName(/不满足 → B/);
  await expect(page.getByTestId("rf__edge-B:true")).toHaveAccessibleName(/满足 → D/);
  await expect(page.getByTestId("rf__edge-B:false")).toHaveAccessibleName(/不满足 → C/);
  for (const id of ["C", "D"]) await expect(page.getByTestId(`rf__edge-${id}:next`)).toHaveAccessibleName(/→ 结束/);
});

for (const outlet of ["true", "false"] as const) {
  test(`leaves B's ${outlet} shortcut to End visible past the shared C card`, async ({ page }) => {
    await page.setViewportSize({ width: 1450, height: 860 });
    await page.goto("/flow-preview.html");
    await page.getByRole("button", { name: "共享后继分支", exact: true }).click();
    const fit = page.getByRole("button", { name: "适应画布" });
    await fit.click();
    await page.getByTestId("rf__node-D").click();
    await page.getByRole("button", { name: "删除选中节点" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "移除" }).click();
    await fit.click();
    await page.getByTestId(outlet === "true" ? "rf__node-A" : "rf__node-B").click();
    const panel = page.locator(".flow-inspector");
    await panel.getByRole("combobox", { name: "满足时", exact: true }).selectOption(outlet === "true" ? "B" : "C");
    await panel.getByRole("combobox", { name: "不满足时", exact: true }).selectOption(outlet === "true" ? "C" : "$end");
    await fit.click();
    await expect(page.getByTestId(`rf__edge-B:${outlet}`)).toHaveAccessibleName(/→ 结束/);
    expect(await edgeCrossesNode(page, `B:${outlet}`, ["C"])).toBe(false);
  });
}

test("keeps the selected card readable and preserves hand-placed coordinates after arranging and reopening", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/flow-preview.html");
  const flow = page.getByRole("button", { name: "发布就绪检查", exact: true });
  await flow.click();
  const node = page.locator('.react-flow__node[data-id="verify"]');
  await page.getByRole("button", { name: "适应画布" }).click();
  await node.click();
  const visibleAtReadingSize = () => node.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const canvas = element.closest(".react-flow")!.getBoundingClientRect();
    return rect.width >= 180 && rect.left >= canvas.left && rect.right <= canvas.right &&
      rect.top >= canvas.top && rect.bottom <= canvas.bottom;
  });
  await expect.poll(visibleAtReadingSize).toBe(true);
  await page.setViewportSize({ width: 900, height: 760 });
  await expect.poll(visibleAtReadingSize).toBe(true);

  const position = () => node.evaluate((element) => element.style.transform);
  const original = await position();
  const box = (await node.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y + 24, { steps: 8 });
  await page.mouse.up();
  await expect.poll(position).not.toBe(original);
  const manual = await position();
  await page.getByRole("button", { name: "整理画布" }).click();
  await expect.poll(position).toBe(manual);
  await expect(page.getByText("r3", { exact: true })).toBeVisible();
  await page.reload();
  await flow.click();
  await expect.poll(position).toBe(manual);
});
