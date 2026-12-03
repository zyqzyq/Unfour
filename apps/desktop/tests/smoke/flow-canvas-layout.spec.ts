import { expect, test } from "@playwright/test";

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
