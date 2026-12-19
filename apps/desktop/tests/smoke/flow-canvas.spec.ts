import { expect, test, type Page } from "@playwright/test";

async function insertOnHoveredBranch(page: Page, outlet: "True" | "False") {
  const name = `Insert node · Condition ${outlet} → End`;
  const edge = page.locator(".react-flow__edge").filter({ has: page.locator(`button[aria-label="${name}"]`) });
  const trigger = edge.locator("button");
  // Fit view is queued. Wait for both ends of the graph before sampling screen coordinates.
  for (const endpoint of ["Start", "End"]) {
    await expect(page.getByRole("group", { name: endpoint, exact: true })).toBeInViewport({ ratio: 1 });
  }
  await expect(trigger).toHaveCSS("opacity", "0");
  // Move along the actual Bézier curve from the outlet to its button.
  const points = await edge.locator("path.react-flow__edge-path").evaluate((element) => {
    const line = element as SVGPathElement;
    const buttonPoint = Math.min(line.getTotalLength() * 0.3, 40);
    return Array.from({ length: 12 }, (_, i) => {
      const point = line.getPointAtLength(buttonPoint * (i + 1) / 12).matrixTransform(line.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
  });
  for (const point of points) await page.mouse.move(point.x, point.y);
  await expect(trigger).toHaveCSS("opacity", "1");
  await trigger.click();
  const item = page.getByRole("menuitem", { name: "Wait", exact: true });
  await item.hover();
  await expect(trigger).toHaveCSS("opacity", "1");
  await item.click();
}

test("edge insertion menu escapes Canvas clipping near its right edge", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "Flow" }).click();
  await page.getByRole("button", { name: "New Flow", exact: true }).click();
  const canvas = page.getByLabel("Flow Canvas", { exact: true });
  const trigger = page.getByRole("button", { name: "Insert node · Start → API Request", exact: true });
  const edge = page.locator(".react-flow__edge").filter({ has: trigger });
  await expect(trigger).toHaveCSS("opacity", "0");
  await edge.focus();
  await expect(trigger).toHaveCSS("opacity", "1");
  await page.keyboard.press("Tab");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  const bounds = (await canvas.boundingBox())!;
  const button = (await trigger.boundingBox())!;
  // Pan the actual viewport, leaving the insertion control just inside its edge.
  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  const start = { x: pane.x + 30, y: pane.y + pane.height - 30 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + bounds.x + bounds.width - 24 - (button.x + button.width / 2), start.y, { steps: 12 });
  await page.mouse.up();
  await trigger.focus();
  await trigger.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(canvas.getByRole("menu")).toHaveCount(0);
  await expect(menu).toHaveCount(1);
  await expect.poll(async () => menu.evaluate((element) => {
    const canvas = document.querySelector('[aria-label="Flow Canvas"]')!;
    const rect = element.getBoundingClientRect();
    return rect.right > canvas.getBoundingClientRect().right;
  })).toBe(true);
  // Hit-testing every item checks actual paint/occlusion, including outside Canvas.
  for (const item of await menu.getByRole("menuitem").all()) {
    await expect(item).toBeVisible();
    expect(await item.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.right - 4, rect.top + rect.height / 2));
    })).toBe(true);
  }
  await page.screenshot({ path: "test-results/flow-edge-menu-portal.png" });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("a shortcut across a long curved branch keeps the insertion menu reachable", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 960 });
  // Restore a manually positioned target so the shortcut crosses empty canvas.
  await page.addInitScript(() => localStorage.setItem(
    'unfour.flow.canvas.["mock-workspace","deployment-readiness"]', JSON.stringify({ verify: { x: 980, y: 510 } }),
  ));
  await page.goto("/flow-preview.html");
  await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
  await page.getByRole("button", { name: "关闭侧栏" }).click();
  await page.getByRole("button", { name: "适应画布" }).click();
  const edge = page.locator('.react-flow__edge[data-id="gate:false"]');
  const trigger = edge.locator("button");
  await expect(trigger).toHaveCSS("pointer-events", "none");
  const line = await edge.locator("path.react-flow__edge-path").evaluate((element) => {
    const path = element as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() * 0.55).matrixTransform(path.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.move(line.x, line.y);
  await expect(trigger).toHaveCSS("opacity", "1");
  const box = (await trigger.boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const gap = { x: (line.x + center.x) / 2, y: (line.y + center.y) / 2 };
  await page.mouse.move(gap.x, gap.y);
  expect(await edge.evaluate((element) => element.matches(":hover"))).toBe(false);
  await expect(trigger).toHaveCSS("opacity", "1");
  await page.mouse.move(center.x, center.y, { steps: 6 });
  await trigger.click();
  const item = page.getByRole("menuitem", { name: "等待", exact: true });
  await item.hover();
  await expect(trigger).toHaveCSS("opacity", "1");
  await item.click();
  await expect(page.locator(".react-flow__node")).toHaveCount(7);
});

test("default Flow Canvas supports Inspector inputs, refs, insertion, deletion and save", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "Flow" }).click();
  await page.getByRole("button", { name: "New Flow", exact: true }).click();
  await expect(page.getByLabel("Flow Canvas", { exact: true })).toBeVisible();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await page.getByRole("group", { name: "Start", exact: true }).click();
  await inspector.getByRole("button", { name: "Add input", exact: true }).click();
  await inspector.getByLabel("Input name", { exact: true }).fill("endpoint");
  await inspector.getByRole("combobox", { name: "Type", exact: true }).selectOption("string");
  await page.getByRole("group", { name: "API Request", exact: true }).click();
  await expect(inspector.getByRole("textbox", { name: "Step name", exact: true })).toBeVisible();
  await inspector.getByRole("button", { name: "Override", exact: true }).first().click();
  await inspector.locator("summary").filter({ hasText: /^Insert variable$/ }).click();
  await inspector.getByLabel("URL · Variable").selectOption({ label: "endpoint" });
  await inspector.getByRole("button", { name: "Insert variable", exact: true }).click();
  await expect(inspector.getByLabel("URL", { exact: true })).toHaveValue("${/inputs/endpoint}");
  await page.getByRole("button", { name: "Insert node · Start → API Request", exact: true }).press("Enter");
  await page.getByRole("menuitem", { name: "Condition", exact: true }).click();
  await expect(inspector.getByRole("combobox", { name: "If true", exact: true })).toHaveValue(await inspector.getByRole("combobox", { name: "If false", exact: true }).inputValue());
  await inspector.getByRole("textbox", { name: "Step name", exact: true }).fill("Choose path");
  await page.getByRole("button", { name: "Fit view" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("r1", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/flow-canvas-inspector.png" });
  await inspector.getByRole("button", { name: "Remove", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Affected paths");
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(inspector.getByLabel("Input name")).toHaveValue("endpoint");
  await page.getByRole("button", { name: "Insert node · API Request → End", exact: true }).press("Enter");
  await page.getByRole("menuitem", { name: "Condition", exact: true }).click();
  await inspector.getByLabel("Condition · Value · Variable").selectOption({ label: "API Request › body" });
  await page.getByRole("button", { name: "Fit view" }).click();
  await page.getByRole("group", { name: "API Request", exact: true }).click();
  await inspector.getByRole("button", { name: "Remove", exact: true }).first().click();
  await expect(dialog).toContainText("Update these referencing steps before deleting");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("r2", { exact: true })).toBeVisible();
  const node = page.getByRole("group", { name: "API Request", exact: true });
  const box = await node.boundingBox();
  if (!box) throw new Error("Node has no layout");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByText("r2", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("edge plus inserts independently on ordinary and Condition branch connections", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "Flow" }).click();
  await page.getByRole("button", { name: "New Flow", exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await page.getByRole("button", { name: "Insert node · API Request → End", exact: true }).press("Enter");
  await page.getByRole("menuitem", { name: "Condition", exact: true }).click();
  await page.getByRole("button", { name: "Fit view" }).click();
  await insertOnHoveredBranch(page, "True");
  await expect(inspector.getByRole("combobox", { name: "Next", exact: true })).toHaveValue("$end");
  await inspector.getByRole("textbox", { name: "Step name", exact: true }).fill("True wait");
  await page.getByRole("button", { name: "Fit view" }).click();
  await insertOnHoveredBranch(page, "False");
  await expect(inspector.getByRole("combobox", { name: "Next", exact: true })).toHaveValue("$end");
  await inspector.getByRole("textbox", { name: "Step name", exact: true }).fill("False wait");
  await page.getByRole("button", { name: "Fit view" }).click();
  await page.locator('.react-flow__node').filter({ hasText: "Condition" }).click();
  await expect(inspector.getByLabel("If true").locator("option:checked")).toHaveText("True wait");
  await expect(inspector.getByLabel("If false").locator("option:checked")).toHaveText("False wait");
  await page.screenshot({ path: "test-results/flow-canvas-branches.png" });
});
