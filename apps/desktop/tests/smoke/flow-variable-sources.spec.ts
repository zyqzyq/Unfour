import { expect, test, type Page } from "@playwright/test";

async function loadVariableFixture(page: Page, search = "") {
  await page.route("**/tests/fixtures/flow-preview.ts*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: 'import "./flow-variable-sources.ts";\n' + await response.text() });
  });
  await page.goto("/flow-preview.html" + search);
}

for (const sample of ["exhausted", "ready"]) {
  test(`keeps probe fields in their own scope with Wait Until ${sample}`, async ({ page }) => {
    await loadVariableFixture(page, "?waitSample=" + sample);
    await page.getByRole("button", { name: "检查结果来源", exact: true }).click();
    const fit = page.getByRole("button", { name: "适应画布" });
    const panel = page.getByRole("complementary", { name: "节点配置" });
    const query = page.getByRole("combobox", { name: "搜索步骤名或字段名" });
    await fit.click();
    await page.getByTestId("rf__node-wait").click();
    await panel.getByRole("button", { name: "搜索变量 · 成功条件 · 值", exact: true }).click();
    await query.fill("Wait checkId");
    await expect(page.getByRole("option", { name: /Wait › body › checkId/ })).toBeVisible();
    await query.press("Escape");
    await fit.click();
    await page.getByTestId("rf__node-verify").click();
    await panel.getByRole("button", { name: "搜索变量 · 条件 · 值", exact: true }).click();
    await query.fill("Wait state");
    if (sample === "ready") {
      await expect(page.getByRole("option", { name: /Wait › result › body › state/ })).toBeVisible();
      await expect(page.getByRole("option", { name: /Wait › body › state/ })).toHaveCount(0);
    } else {
      await expect(page.getByText("没有匹配的变量", { exact: true })).toBeVisible();
    }
  });
}

test("drops a saved API sample when the upstream draft becomes a database query", async ({ page }) => {
  await loadVariableFixture(page);
  await page.getByRole("button", { name: "任务来源", exact: true }).click();
  const fit = page.getByRole("button", { name: "适应画布" });
  const panel = page.getByRole("complementary", { name: "节点配置" });
  const query = page.getByRole("combobox", { name: "搜索步骤名或字段名" });
  const downstream = page.getByTestId("rf__node-verify");
  const search = panel.getByRole("button", { name: "搜索变量 · 条件 · 值" });
  await fit.click();
  await downstream.click();
  await search.click();
  await query.fill("查询任务 jobId");
  await expect(page.getByRole("option", { name: /查询任务 › body › data › jobId/ })).toBeVisible();
  await query.press("Escape");
  await panel.getByRole("combobox", { name: "条件 · 值 · 变量" }).selectOption("/steps/fetch/body");
  const path = panel.getByRole("textbox", { name: "嵌套字段（可选，用点分隔）" });
  await path.fill("manual.path");
  await fit.click();
  await page.getByTestId("rf__node-fetch").click();
  await panel.getByRole("combobox", { name: "能力", exact: true }).selectOption("database");
  await expect(panel.getByRole("textbox", { name: "SQL", exact: true })).toHaveValue("SELECT 1");
  await fit.click();
  await downstream.click();
  await expect(panel.getByRole("button", { name: "查看来源 · 查询任务 › body › manual › path" })).toBeVisible();
  await search.click();
  await query.fill("查询任务 jobId");
  await expect(page.getByText("没有匹配的变量", { exact: true })).toBeVisible();
  await query.fill("提交任务 phase");
  await expect(page.getByRole("option", { name: /提交任务 › body › data › phase/ })).toBeVisible();
  await query.fill("查询任务 rows");
  await page.getByRole("option", { name: /查询任务 › rows/ }).click();
  await expect(panel.getByRole("combobox", { name: "条件 · 值 · 变量" })).toHaveValue("/steps/fetch/rows");
});

test("keeps a redacted API sample after rename and invalidates it when the Authorization reference changes", async ({ page }) => {
  await loadVariableFixture(page);
  await page.getByRole("button", { name: "任务来源", exact: true }).click();
  const fit = page.getByRole("button", { name: "适应画布" });
  const panel = page.getByRole("complementary", { name: "节点配置" });
  const source = page.getByTestId("rf__node-submit");
  const query = page.getByRole("combobox", { name: "搜索步骤名或字段名" });
  async function searchSample() {
    await fit.click();
    await page.getByTestId("rf__node-verify").click();
    await panel.getByRole("button", { name: "搜索变量 · 条件 · 值" }).click();
    await query.fill("提交作业 phase");
  }

  await fit.click();
  await source.click();
  const header = panel.getByRole("textbox", { name: "请求头 1", exact: true });
  await expect(header).toHaveValue("Bearer ${/inputs/auth}");
  await panel.getByRole("textbox", { name: "步骤名称", exact: true }).fill("提交作业");
  await searchSample();
  await expect(page.getByRole("option", { name: /提交作业 › body › data › phase/ })).toBeVisible();
  await query.press("Escape");

  await fit.click();
  await source.click();
  await header.fill("Bearer ${/inputs/backupAuth}");
  await searchSample();
  await expect(page.getByText("没有匹配的变量", { exact: true })).toBeVisible();
});

for (const [theme, width] of [["light", 1500], ["dark", 900]] as const) {
  test(`search and return to the exact variable field in ${theme} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem("unfour.theme", value), theme);
    await loadVariableFixture(page);
    const open = page.getByRole("button", { name: "任务来源", exact: true });
    const fit = page.getByRole("button", { name: "适应画布" });
    const panel = page.getByRole("complementary", { name: "节点配置" });
    const origin = page.getByTestId("rf__node-verify");
    const source = page.getByTestId("rf__node-fetch");
    await open.click();
    await fit.click();
    await origin.click();
    const search = panel.getByRole("button", { name: "搜索变量 · 条件 · 值" });
    await search.focus();
    await search.press("Enter");
    const query = page.getByRole("combobox", { name: "搜索步骤名或字段名" });
    await expect(query).toBeFocused();
    await query.fill("查询任务 phase");
    await expect(page.getByRole("option", { name: /查询任务 › body › data › phase/ })).toBeVisible();
    await query.press("Enter");
    await expect(panel.getByRole("button", { name: "查看来源 · 查询任务 › body › data › phase" })).toBeVisible();
    await expect(panel.getByRole("textbox", { name: "嵌套字段（可选，用点分隔）" })).toHaveValue("data.phase");
    await search.press("Enter");
    await query.fill("neverSuggest");
    await expect(page.getByRole("status").filter({ hasText: "没有匹配的变量" })).toBeVisible();
    await query.fill("status");
    await expect(page.getByRole("option")).toHaveCount(2);
    await query.press("ArrowDown");
    await expect(page.getByRole("option", { name: /查询任务 › status/ })).toHaveAttribute("aria-selected", "true");
    await query.press("Enter");
    const picker = panel.getByRole("combobox", { name: "条件 · 值 · 变量" });
    await expect(picker).toHaveValue("/steps/fetch/status");
    const path = panel.getByRole("textbox", { name: "嵌套字段（可选，用点分隔）" });
    const unknown = "a".repeat(240);
    await path.fill(unknown);
    const unknownSource = panel.getByRole("button", { name: `查看来源 · 查询任务 › status › ${unknown}` });
    expect(await unknownSource.evaluate((button) => button.scrollWidth <= button.clientWidth + 1)).toBe(true);
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await unknownSource.click();
    await panel.getByRole("button", { name: "返回", exact: true }).press("Enter");
    await expect(path).toBeFocused();
    await expect(path).toHaveValue(unknown);
    await path.fill("");
    const compare = panel.getByRole("spinbutton", { name: "条件 · 比较值", exact: true });
    await compare.fill("");
    const visit = panel.getByRole("button", { name: "查看来源 · 查询任务 › status" });
    await visit.press("Enter");
    await expect(source).toHaveClass(/selected/);
    await expect.poll(() => source.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const viewport = node.closest(".react-flow")!.getBoundingClientRect();
      return rect.left >= viewport.left && rect.right <= viewport.right && rect.top >= viewport.top && rect.bottom <= viewport.bottom;
    })).toBe(true);
    const back = panel.getByRole("button", { name: "返回", exact: true });
    await expect(back).toBeFocused();
    await back.press("Enter");
    await expect(origin).toHaveClass(/selected/);
    await expect(picker).toBeFocused();
    await expect(compare).toHaveValue("");
    await compare.fill("204");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("r3", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
    await open.click();
    await fit.click();
    await origin.click();
    await visit.click();
    await expect(source).toHaveClass(/selected/);
    const url = panel.getByRole("textbox", { name: "URL", exact: true });
    const text = "https://example.test/draft/${/steps/submit/body/data/jobId}";
    await url.fill(text);
    await panel.getByRole("button", { name: "查看来源 · 提交任务 › body › data › jobId" }).click();
    await expect(page.getByTestId("rf__node-submit")).toHaveClass(/selected/);
    await back.press("Enter");
    await expect(url).toBeFocused();
    await expect(url).toHaveValue(text);
    await back.press("Enter");
    await expect(picker).toBeFocused();
    await expect(compare).toHaveValue("204");
  });
}

test("respects text interpolation delimiters and preserves literal dotted keys across edits and reopen", async ({ page }) => {
  await loadVariableFixture(page);
  const open = page.getByRole("button", { name: "任务来源", exact: true });
  const fit = page.getByRole("button", { name: "适应画布" });
  const query = page.getByRole("combobox", { name: "搜索步骤名或字段名" });
  const panel = page.getByRole("complementary", { name: "节点配置" });
  await open.click();
  await fit.click();
  await page.getByTestId("rf__node-fetch").click();
  const url = panel.getByRole("textbox", { name: "URL", exact: true });
  const insert = url.locator("..").locator(":scope > details");
  await insert.locator("summary").first().click();
  await insert.getByRole("button", { name: "搜索变量 · URL" }).click();
  await query.fill("state}code");
  await expect(page.getByText("没有匹配的变量", { exact: true })).toBeVisible();
  await query.press("Escape");
  await insert.getByRole("combobox", { name: "URL · 变量" }).selectOption("/steps/submit/body");
  await insert.getByRole("textbox").fill("state}code");
  await expect(insert.getByRole("button", { name: "插入变量", exact: true })).toBeDisabled();

  await fit.click();
  await page.getByTestId("rf__node-verify").click();
  const search = panel.getByRole("button", { name: "搜索变量 · 条件 · 值" });
  await search.click();
  await query.fill("提交任务 state}code");
  await query.press("Enter");
  await expect(panel.getByRole("button", { name: "查看来源 · 提交任务 › body › data › state}code" })).toBeVisible();
  await search.click();
  await query.fill("提交任务 version.1");
  await query.press("Enter");
  const selector = panel.getByRole("combobox", { name: "条件 · 值 · 变量" });
  const nested = panel.getByRole("textbox", { name: "嵌套字段（可选，用点分隔）" });
  await expect(selector).toHaveValue("/steps/submit/body/data/version.1");
  await nested.fill("id");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByText("r3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
  await open.click();
  await fit.click();
  await page.getByTestId("rf__node-verify").click();
  await expect(selector).toHaveValue("/steps/submit/body/data/version.1");
  await expect(nested).toHaveValue("id");
  await nested.fill("nested.id");
  await expect(panel.getByRole("button", { name: "查看来源 · 提交任务 › body › data › version.1 › nested › id" })).toBeVisible();
});
