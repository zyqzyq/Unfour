import { expect, test } from "@playwright/test";

const input = { prepareMs: 24, inputMs: 780, executionAndOutputMs: 180, restoreMs: 16,
  inputWireBytes: 4096, inputBurst: true, inputAckCount: 2, inputAckWaitMs: 690,
  curlStartTransferMs: 100, curlTotalMs: 152 };
const samples = {
  input,
  execution: { ...input, inputMs: 80, inputAckWaitMs: 50, executionAndOutputMs: 880, curlStartTransferMs: 748, curlTotalMs: 852 },
  partial: { inputMs: 0, executionAndOutputMs: 320, curlStartTransferMs: null },
};

for (const theme of ["light", "dark"]) {
  test(`reads recorded terminal phases, sub-timings and direct requests in ${theme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: theme === "light" ? 1280 : 820, height: 900 });
    await page.addInitScript((theme) => {
      localStorage.setItem("unfour.theme", theme);
      localStorage.setItem("unfour.locale", "zh-CN");
    }, theme);
    await page.route("**/browser-mocks/api.ts*", async (route) => {
      const module = await route.fetch();
      await route.fulfill({ response: module, body: await module.text() + `
        const recordings = ${JSON.stringify(samples)};
        apiMockHandlers.unshift((command, args) => {
          if (command !== "api_send_request_v2") return UNHANDLED;
          const sample = new URL(args.input.url).pathname.slice(1);
          const terminalTiming = recordings[sample];
          if (!terminalTiming) return UNHANDLED;
          const skipped = { status: "skipped", durationMs: 0, console: [], tests: [], error: null };
          return { response: { historyId: sample, status: 200, statusText: "OK", durationMs: sample === "partial" ? 350 : 1010,
            terminalTiming, body: "{}", headers: [] }, preRequest: skipped, postResponse: skipped, httpError: null, httpErrorCode: null };
        });
      ` });
    });
    await page.route("https://example.test/direct", route => route.fulfill({ body: "{}" }));
    await page.goto("/");
    const phases = page.getByRole("region", { name: "终端转发分段耗时" });
    const url = page.getByRole("textbox", { name: "请求 URL", exact: true });
    async function send(sample: string) {
      await url.fill(`https://example.test/${sample}`);
      await page.getByRole("button", { name: "发送", exact: true }).first().click();
      await page.getByRole("button", { name: "耗时", exact: true }).click();
    }
    for (const [name, label] of [["input", "输入传输"], ["execution", "远端执行与回传"]]) {
      await send(name);
      const longest = phases.locator("summary").filter({ hasText: "已记录最长" });
      await expect(longest).toContainText(label);
      await longest.press("Enter");
      const details = longest.locator("..").locator("dl");
      await expect(details).toContainText(name === "input" ? "690 ms" : "748 ms");
      await expect(longest).toBeFocused();
      const shares = await phases.locator("div[aria-hidden] > span").evaluateAll(parts =>
        parts.map(part => part.getBoundingClientRect().width / part.parentElement!.getBoundingClientRect().width));
      expect(shares).toHaveLength(4);
      expect(shares[name === "input" ? 1 : 2]).toBeCloseTo(name === "input" ? 0.78 : 0.88, 2);
      expect(await phases.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      if (theme === "light" && name === "execution") {
        await phases.locator("xpath=ancestor::section[1]").screenshot({ path: testInfo.outputPath("api-terminal-timing.png") });
      }
    }
    await send("partial");
    await expect(phases.getByText("—", { exact: true })).toHaveCount(2);
    await expect(phases).toContainText("0 ms");
    await expect(phases.locator("summary")).toHaveCount(0);
    await send("direct");
    await expect(phases).toHaveCount(0);
    await expect(page.getByText("总耗时", { exact: true })).toBeVisible();
  });
}
