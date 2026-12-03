import { expect, test } from "@playwright/test";

for (const retry of [false, true]) {
  test(`reads ${retry ? "a failed request followed by fresh checks" : "pending → pending → ready"} in recorded attempts`, async ({ page }, testInfo) => {
    const locale = retry ? "en" : "zh-CN";
    await page.addInitScript(({ locale, theme }) => {
      localStorage.setItem("unfour.locale", locale);
      localStorage.setItem("unfour.theme", theme);
    }, { locale, theme: retry ? "dark" : "light" });
    await page.setViewportSize(retry ? { width: 900, height: 760 } : { width: 1480, height: 960 });
    await page.goto(`/flow-preview.html?history=${retry ? "retry-ready" : "pending-ready"}`);
    await expect(page.locator("html")).toHaveAttribute("data-theme", retry ? "dark" : "light");
    await page.getByRole("button", { name: "发布就绪检查", exact: true }).click();
    await page.getByRole("button", { name: retry ? "Run history" : "运行历史", exact: true }).click();
    await page.getByRole("button", { name: /2026-09-27T10:00:00/ }).click();
    await page.getByLabel(retry ? "Recorded node" : "历史运行节点").selectOption("verify");
    const history = page.getByRole("region", { name: retry ? "Attempt history" : "尝试记录" });
    const summaries = history.locator("summary");
    await expect(summaries).toHaveCount(3);
    await expect(summaries.nth(0)).toContainText(retry ? "Execution error · FLOW_HTTP_STATUS_503" : "body.status = pending");
    await expect(summaries.nth(1)).toContainText("body.status = pending");
    await expect(summaries.nth(2)).toContainText("body.status = ready");
    await expect(summaries.nth(1)).toContainText("136 ms");
    await expect(history.locator("pre")).toHaveCount(0);
    const first = summaries.first();
    await first.focus();
    await first.press("Enter");
    await expect(history.locator("pre")).toHaveCount(1);
    await expect(history.locator("pre")).toContainText(retry ? "Service unavailable" : '"number": 1');
    await first.press("Space");
    await expect(history.locator("pre")).toHaveCount(0);
    await expect(first).toBeFocused();
    expect(await history.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const inspector = page.getByRole("complementary", { name: retry ? "Run detail" : "运行详情" });
    await (retry ? history : inspector).screenshot({ path: testInfo.outputPath("wait-attempts.png"), animations: "disabled" });
  });
}
