import { expect, test, type Locator, type Page } from "@playwright/test";

declare global {
  interface Window {
    variableFixture: {
      version: number;
      replies: unknown[];
      updateOrder: (value: string) => void;
      holdRead?: boolean;
      releaseRead?: () => void;
      finishActivation?: (success: boolean) => void;
    };
    setPreviewDraftUrl: (value: string) => void;
  }
}

async function openFixture(page: Page, { deferActivation = false } = {}) {
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.route("**/browser-mocks/state.ts*", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      const env = mockStore.workspaceEnvironments[0];
      mockState.workspaces.push({ ...mockWorkspace, id: "second-ws", name: "Second workspace", isDefault: false });
      const template = env.variables[0];
      mockStore.workspaceVariables.push(
        { ...template, id: "account", key: "account", value: "demo-buyer" },
        { ...template, key: "ENDPOINT", value: "https://lower.example.test" },
        { ...template, key: "FALLBACK", value: "https://demo:synthetic-basic@example.test" },
      );
      env.variables = [
        { ...template, id: "pw", key: "pw", value: "synthetic-order-password", isSecret: true },
        { ...template, id: "host", key: "host", value: "orders.example.test" },
        { ...template, key: "BASE_URL", value: "https://api.example.test/orders?apiKey=demo123" },
        { ...template, key: "ENDPOINT", value: "https://example.test/?%61ccess_token=synthetic-query" },
        { ...template, key: "FALLBACK", value: "disabled", isEnabled: false },
        { ...template, key: "PUBLIC", value: "https://example.test/%2f?q=a%20b~&next=x%2fy" },
        { ...template, id: "order", key: "ORDER_ID", value: "42" },
        { ...template, id: "key", key: "param", value: "order" },
        { ...template, id: "header", key: "header", value: "X-Order" },
        { ...template, id: "v", key: "v", value: "demo123" },
        { ...template, id: "token", key: "token", value: "synthetic-token", isSecret: true }
      ];
      mockStore.workspaceEnvironments.push({ ...env, id: "other", name: "Other", isActive: false,
        variables: [
          { ...template, id: "other-order", environmentId: "other", key: "ORDER_ID", value: "other-order" },
          { ...template, id: "other-base", environmentId: "other", key: "BASE_URL", value: "https://other.example.test" },
        ] });
      window.variableFixture = { version: 1, replies: [], updateOrder(value) {
        env.variables.find(item => item.id === "order").value = value;
        this.version++;
      }};
    ` });
  });
  await page.route("**/browser-mocks/workspace.ts*", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      const preview = handlers.get("workspace_variable_preview");
      handlers.set("workspace_variable_preview", (args) => {
        const reply = preview(args);
        window.variableFixture.replies.push(reply);
        if (window.variableFixture.holdRead) {
          window.variableFixture.holdRead = false;
          return new Promise(resolve => { window.variableFixture.releaseRead = () => resolve(reply); });
        }
        return reply;
      });
      if (${deferActivation}) {
        const activate = handlers.get("workspace_environment_set_active");
        handlers.set("workspace_environment_set_active", args => new Promise((resolve, reject) => {
          window.variableFixture.finishActivation = success =>
            success ? resolve(activate(args)) : reject(new Error("fixture activation failed"));
        }));
      }
    ` });
  });
  await page.goto("/");
  return page.getByRole("textbox", { name: "Request URL", exact: true });
}

test("credential URLs retain exact values and enabled override scopes", async ({ page }, testInfo) => {
  await page.route("**/model/api-request-tab-state.ts*", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      window.setPreviewDraftUrl = value => {
        const state = useApiRequestTabStore.getState();
        const tab = state.byWorkspace["mock-workspace"].activeTabId;
        state.updateTabDraft("mock-workspace", tab, { envVariables: [{ enabled: true, key: "ENDPOINT", value }] });
      };
    ` });
  });
  const url = await openFixture(page);
  const tip = page.getByRole("tooltip");
  async function preview(key: string) {
    await url.fill(`{{${key}}}`);
    await page.mouse.move(0, 0);
    await hoverText(page, url, key);
    await expect(tip).toContainText(key);
  }
  const workspaceHint = "Overrides workspace variable of the same name";
  const environmentHint = "Overrides environment variable of the same name";
  await preview("BASE_URL");
  await expect(tip).toContainText("https://api.example.test/orders?apiKey=demo123");
  await expect(tip).toContainText("Environment · Default");
  await page.screenshot({ path: testInfo.outputPath("base-url-source.png") });
  await url.fill("https://api.example.test/orders?apiKey={{v}}");
  await hoverText(page, url, "{{v}}");
  await expect(tip).toContainText("demo123");
  await preview("PUBLIC");
  await expect(tip).toContainText("https://example.test/%2f?q=a%20b~&next=x%2fy");
  await expect(tip).not.toContainText("Overrides");
  await preview("FALLBACK");
  await expect(tip).toContainText("Workspace");
  await expect(tip).toContainText("https://demo:synthetic-basic@example.test");
  await expect(tip).not.toContainText("Overrides");
  await preview("ENDPOINT");
  await expect(tip).toContainText("Environment · Default");
  await expect(tip).toContainText("https://example.test/?%61ccess_token=synthetic-query");
  await expect(tip).toContainText(workspaceHint);
  await expect(tip).not.toContainText(environmentHint);
  await page.evaluate(() => window.setPreviewDraftUrl("https://example.test/?token=synthetic-draft"));
  await preview("ENDPOINT");
  await expect(tip).toContainText("Request override");
  await expect(tip).toContainText("https://example.test/?token=synthetic-draft");
  await expect(tip).toContainText(workspaceHint);
  await expect(tip).toContainText(environmentHint);
});

for (const success of [true, false]) {
  test(`pending environment activation blocks mouse, keyboard and late replies on ${success ? "success" : "failure"}`, async ({ page }) => {
    const url = await openFixture(page, { deferActivation: true });
    const tip = page.getByRole("tooltip");
    const select = page.getByRole("button", { name: "Active variable environment" });
    await url.fill("{{BASE_URL}}");
    await hoverText(page, url, "BASE_URL");
    await expect(tip).toContainText("https://api.example.test/orders?apiKey=demo123");
    await expect(tip).toContainText("Environment · Default");
    await url.press("Escape");
    await page.evaluate(() => { window.variableFixture.holdRead = true; });
    await url.press("Home");
    await url.press("Alt+ArrowDown");
    await expect.poll(() => page.evaluate(() => !!window.variableFixture.releaseRead)).toBe(true);
    await select.click();
    await page.getByRole("menuitem", { name: "Other", exact: true }).click();
    await expect(select).toHaveAttribute("aria-busy", "true");
    const reads = () => page.evaluate(() => window.variableFixture.replies.length);
    const before = await reads();
    await expect(tip).toHaveCount(0);
    await page.clock.install();
    await hoverText(page, url, "BASE_URL");
    await page.clock.runFor(250);
    await expect(tip).toHaveCount(0);
    await url.press("Alt+ArrowDown");
    await expect(tip).toHaveCount(0);
    await page.evaluate(() => window.variableFixture.releaseRead!());
    await page.clock.runFor(250);
    await expect(tip).toHaveCount(0);
    await expect(url).not.toHaveAttribute("aria-describedby", /.+/);
    expect(await reads()).toBe(before);
    await page.evaluate(ok => window.variableFixture.finishActivation!(ok), success);
    await expect(select).toHaveAttribute("aria-busy", "false");
    await url.press("Alt+ArrowDown");
    await expect(tip).toContainText(success ? "https://other.example.test" : "https://api.example.test/orders?apiKey=demo123");
    await expect(tip).toContainText(success ? "Environment · Other" : "Environment · Default");
  });
}

for (const [panel, field] of [["Params", "token"], ["Headers", "Authorization"]]) {
  test(`${panel} eye toggles literal and template text and previews show the referenced value`, async ({ page }) => {
    await openFixture(page);
    await page.getByRole("button", { name: panel, exact: true }).first().click();
    await page.getByPlaceholder("Key", { exact: true }).first().fill(field);
    const input = page.getByPlaceholder("Value", { exact: true }).first();
    const selection = () => input.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd]);
    const tip = page.getByRole("tooltip");
    for (const value of ["literal-eye-fixture", "Bearer {{v}}"]) {
      await input.fill(value);
      await input.press("Home");
      await input.press("Shift+ArrowRight");
      expect(await selection()).toEqual([0, 1]);
      await expect(input).toHaveAttribute("type", "password");
      await page.getByRole("button", { name: "Show secret value" }).click();
      await expect(input).toHaveAttribute("type", "text");
      await expect(input).toHaveValue(value);
      await expect.poll(selection).toEqual([0, 1]);
      if (value.includes("{{v}}")) {
        await input.press("ArrowRight");
        await hoverText(page, input, "{{v}}");
        await expect(tip).toContainText("demo123");
      }
      const beforeHide = await selection();
      await page.getByRole("button", { name: "Hide secret value" }).click();
      await expect(input).toHaveAttribute("type", "password");
      await expect(input).toHaveValue(value);
      await expect.poll(selection).toEqual(beforeHide);
    }
  });
}

// Derive native text positions independently of the decorative mirror, including
// the real input's horizontal scroll. Checking mirror centers alone is circular.
async function pointAt(input: Locator, text: string) {
  return input.evaluate((node: HTMLInputElement, needle) => {
    const offset = node.value.indexOf(needle);
    if (offset < 0) throw new Error("Missing fixture text");
    const ctx = document.createElement("canvas").getContext("2d")!;
    const style = getComputedStyle(node);
    ctx.font = style.font;
    ctx.letterSpacing = style.letterSpacing;
    const bounds = node.getBoundingClientRect();
    return {
      x: bounds.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft)
        + ctx.measureText(node.value.slice(0, offset)).width + ctx.measureText(needle).width / 2 - node.scrollLeft,
      y: bounds.top + bounds.height / 2,
    };
  }, text);
}

async function hoverText(page: Page, input: Locator, text: string) {
  const { x, y } = await pointAt(input, text);
  await page.mouse.move(x, y);
}

test("URL previews follow the pointer or keyboard caret and preserve native editing", async ({ page }, testInfo) => {
  const url = await openFixture(page);
  const tip = page.getByRole("tooltip");
  await url.fill("https://{{account}}:{{pw}}@{{host}}/orders");
  await hoverText(page, url, "{{account}}");
  await expect(tip.getByText("demo-buyer", { exact: true })).toBeVisible();
  await expect(tip.getByText("Workspace", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("account-hover.png") });
  await url.press("Escape");
  await url.evaluate((input: HTMLInputElement) => {
    const caret = input.value.indexOf("pw");
    input.setSelectionRange(caret, caret);
  });
  await url.press("Alt+ArrowDown");
  await expect(tip.getByText("synthetic-order-password", { exact: true })).toBeVisible();
  await expect(tip.getByText("Environment · Default", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("password-keyboard.png") });
  await url.press("Escape");
  await hoverText(page, url, "{{host}}");
  await expect(tip).toContainText("orders.example.test");

  const template = "{{BASE_URL}}/orders/{{ORDER_ID}}";
  await url.fill(template);
  await hoverText(page, url, "BASE_URL");
  await expect(tip).toContainText("https://api.example.test/orders?apiKey=demo123");
  await expect(tip).toContainText("Environment · Default");
  await hoverText(page, url, "/orders/");
  await expect(tip).toHaveCount(0);
  await hoverText(page, url, "ORDER_ID");
  await expect(tip).toContainText("42");
  await page.screenshot({ path: testInfo.outputPath("url-variable-preview.png") });

  await url.press("Home");
  await url.press("ArrowRight");
  await url.press("Alt+ArrowDown");
  await expect(tip).toContainText("BASE_URL");
  await expect(url).toBeFocused();
  expect(await url.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([1, 1]);
  await url.press("Escape");
  await expect(tip).toHaveCount(0);

  const start = await pointAt(url, "BASE_URL");
  const end = await pointAt(url, "ORDER_ID");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
  expect(await url.evaluate((e: HTMLInputElement) => e.value.slice(e.selectionStart!, e.selectionEnd!))).toContain("/orders/");
  await url.press("Alt+ArrowDown");
  await expect(tip).toHaveCount(0);

  await url.fill(`{{BASE_URL}}/订单/${"segment/".repeat(90)}{{ORDER_ID}}`);
  await url.press("End");
  await expect.poll(() => url.evaluate((e: HTMLInputElement) => e.scrollLeft)).toBeGreaterThan(0);
  await hoverText(page, url, "ORDER_ID");
  await expect(tip).toContainText("42");
  await url.dispatchEvent("compositionstart", { data: "" });
  await expect(tip).toHaveCount(0);
  await url.press("ArrowLeft");
  await url.press("Alt+ArrowDown");
  await expect(tip).toHaveCount(0);
  await url.dispatchEvent("compositionend", { data: "中" });
  await url.press("Alt+ArrowDown");
  await expect(tip).toContainText("42");

  await url.fill("https://inline-user-fixture:inline-pw-fixture@example.test/{{ORDER_ID}}?token=inline-key-fixture");
  await url.press("Home");
  await hoverText(page, url, "ORDER_ID");
  await expect(tip).toContainText("42");
  const marks = url.locator("..").locator('[aria-hidden="true"]').first();
  await expect(marks).toHaveText("{{ORDER_ID}}");
  expect(await marks.innerHTML()).not.toMatch(/inline-(?:user|pw|key)-fixture/);
});

test("URL hover uses the new scroll position before the browser delivers scroll", async ({ page }) => {
  const url = await openFixture(page);
  const tip = page.getByRole("tooltip");
  await url.fill("{{ORDER_ID}}/" + "segment/".repeat(90));
  await url.press("Home");
  await expect.poll(() => url.evaluate(node => node.scrollLeft)).toBe(0);
  const point = await pointAt(url, "ORDER_ID");
  await url.evaluate(async (node, { x, y }) => {
    // Establish a scrolled viewport, then reproduce Home and pointer movement
    // in the same frame, before the second scroll event can run.
    await new Promise<void>(resolve => {
      node.addEventListener("scroll", () => resolve(), { once: true });
      node.scrollLeft = node.scrollWidth;
    });
    node.scrollLeft = 0;
    node.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, pointerType: "mouse", clientX: x, clientY: y,
    }));
  }, point);
  await expect(tip).toContainText("42");
  await url.evaluate(node => { node.scrollLeft = node.scrollWidth; });
  await expect(tip).toHaveCount(0);
});

test("Query and Headers preview raw and encoded references and reveal the selected Authorization token", async ({ page }) => {
  const consoleLines: string[] = [];
  page.on("console", message => consoleLines.push(message.text()));
  const url = await openFixture(page);
  const tip = page.getByRole("tooltip");
  const key = page.getByPlaceholder("Key", { exact: true });
  const value = page.getByPlaceholder("Value", { exact: true });
  await url.fill("https://orders.example.test/path%2Fkeep");
  await page.getByRole("button", { name: "Params", exact: true }).click();
  await key.first().fill("{{param}}");
  await value.first().fill("{{ORDER_ID}}");
  await expect(url).toHaveValue("https://orders.example.test/path%2Fkeep?%7B%7Bparam%7D%7D=%7B%7BORDER_ID%7D%7D");
  await hoverText(page, key.first(), "param");
  await expect(tip).toContainText("order");
  await hoverText(page, value.first(), "ORDER_ID");
  await expect(tip).toContainText("42");
  await hoverText(page, url, "ORDER_ID");
  await expect(tip).toContainText("42");
  await hoverText(page, url, "param");
  await expect(tip).toContainText("order");
  await expect(value.first()).toHaveValue("{{ORDER_ID}}");

  await page.getByRole("button", { name: "Headers", exact: true }).first().click();
  await key.first().fill("{{header}}");
  await value.first().fill("{{ORDER_ID}}");
  await hoverText(page, key.first(), "header");
  await expect(tip).toContainText("X-Order");
  await hoverText(page, value.first(), "ORDER_ID");
  await expect(tip).toContainText("42");
  await key.nth(1).fill("Authorization");
  const bearer = value.nth(1);
  await bearer.fill("Bearer {{token}}");
  await expect(bearer).toHaveAttribute("type", "password");
  // Password glyph widths are engine-specific. Ask the actual native caret
  // which bullet belongs to the reference before hovering at that coordinate.
  const bounds = (await bearer.boundingBox())!;
  const y = bounds.y + bounds.height / 2;
  let low = bounds.x, high = bounds.x + bounds.width;
  let x = 0;
  for (let step = 0; step < 12; step++) {
    x = (low + high) / 2;
    await page.mouse.click(x, y);
    const offset = await bearer.evaluate((e: HTMLInputElement) => e.selectionStart);
    if (offset === 9) break;
    if (offset !== null && offset < 9) low = x;
    else high = x;
  }
  expect(await bearer.evaluate((e: HTMLInputElement) => e.selectionStart)).toBe(9);
  await page.mouse.move(0, 0);
  await page.mouse.move(x, y);
  await expect(tip).toContainText("synthetic-token");
  await bearer.press("End");
  await bearer.press("ArrowLeft");
  await bearer.press("Alt+ArrowDown");
  await expect(tip).toContainText("synthetic-token");
  await expect(tip).toContainText("Environment · Default");
  expect(consoleLines.join("\n")).not.toContain("synthetic-token");
  const reply = await page.evaluate(() => window.variableFixture.replies.at(-1));
  expect(reply).toEqual({ state: "value", value: "synthetic-token", source: "environment", environmentName: "Default" });
});

test("ordinary pointer motion is local and an external edit refreshes the open request", async ({ page }) => {
  // Exercise the desktop change-clock observer with a deterministic in-memory
  // clock. The normal browser preview has no native clock to poll.
  await page.route("**/tauri/local-data.ts*", async route => {
    const response = await route.fetch();
    const module = (await response.text()).replace("function readLocalDataVersions()", "function originalReadLocalDataVersions()");
    await route.fulfill({ response, body: module + `
      export async function readLocalDataVersions() {
        return [{ workspaceId: "mock-workspace", domain: "environments", version: String(window.variableFixture?.version || 1) }];
      }
    ` });
  });
  const url = await openFixture(page);
  const tip = page.getByRole("tooltip");
  const reads = () => page.evaluate(() => window.variableFixture.replies.length);
  await url.fill("{{BASE_URL}}/orders/{{ORDER_ID}}");
  const plain = await pointAt(url, "orders");
  await page.mouse.move(plain.x - 5, plain.y);
  await page.mouse.move(plain.x + 5, plain.y, { steps: 10 });
  expect(await reads()).toBe(0);
  const order = await pointAt(url, "ORDER_ID");
  await page.mouse.move(order.x - 5, order.y);
  await expect(tip).toContainText("42");
  const afterOpen = await reads();
  await page.mouse.move(order.x + 5, order.y, { steps: 20 });
  expect(await reads()).toBe(afterOpen);

  await page.evaluate(() => window.variableFixture.updateOrder("after-external-edit"));
  await expect(tip).toContainText("after-external-edit");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(tip).toHaveCount(0);
  await page.evaluate(() => window.variableFixture.updateOrder("after-return"));
  await hoverText(page, url, "ORDER_ID");
  await expect(tip).toContainText("after-return");

  await page.getByRole("button", { name: "Active variable environment" }).click();
  await page.getByRole("menuitem", { name: "Other", exact: true }).click();
  await expect(tip).toHaveCount(0);
  await hoverText(page, url, "ORDER_ID");
  await expect(tip).toContainText("other-order");
  await page.getByRole("button", { name: "New Request", exact: true }).click();
  await expect(tip).toHaveCount(0);
  await expect(url).toHaveValue("");
  await page.getByRole("tab", { name: /Untitled Request/ }).first().click();
  await hoverText(page, url, "ORDER_ID");
  await expect(tip).toContainText("other-order");
  await page.getByRole("button", { name: /Default Workspace/ }).click();
  await page.getByRole("menuitem", { name: /Second workspace/ }).click();
  await expect(page.getByRole("button", { name: /Second workspace/ })).toBeVisible();
  await expect(tip).toHaveCount(0);
});
