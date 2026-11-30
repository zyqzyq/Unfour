import { expect, test } from "@playwright/test";

test("reorders collections by drag, keyboard and menu while keeping tree state", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.route("**/browser-mocks/state.ts*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      const metadata = { workspaceId: "mock-workspace", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
      for (const [sortOrder, name] of ["Billing", "Accounts", "Search"].entries()) {
        mockStore.collections.push({ ...metadata, id: name, name, sortOrder, description: null });
      }
      mockStore.collectionFolders.push({ ...metadata, id: "invoices", name: "Invoices",
        collectionId: "Billing", parentFolderId: null, sortOrder: 0 });
      mockStore.savedRequests.push({ ...metadata, id: "lookup", name: "Lookup user", method: "GET",
        url: "https://example.test/user", collectionId: "Accounts", parentFolderId: null, sortOrder: 0,
        headersJson: "[]", queryJson: "[]", bodyKind: "none", body: "", revision: 1 });
    ` });
  });
  await page.goto("/");
  const roots = page.locator('[data-tree-id^="collection:"]');
  const billing = page.locator('[data-tree-id="collection:Billing"]');
  const accounts = page.locator('[data-tree-id="collection:Accounts"]');
  const lookup = page.locator('[data-tree-id="request:lookup"]');
  const order = () => roots.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-tree-id")!.slice("collection:".length)));
  await expect.poll(order).toEqual(["Billing", "Accounts", "Search"]);
  await billing.getByRole("button", { name: "Collapse" }).click();
  await lookup.getByRole("button", { name: "GET Lookup user", exact: true }).click();
  await expect(lookup).toHaveAttribute("aria-selected", "true");

  const handle = billing.getByRole("button", { name: "Billing", exact: true });
  const target = (await accounts.boundingBox())!;
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height - 2, { steps: 8 });
  await expect(accounts).toHaveAttribute("data-drop-position", "after");
  await page.mouse.up();
  await expect.poll(order).toEqual(["Accounts", "Billing", "Search"]);
  await expect(billing).toHaveAttribute("aria-expanded", "false");
  await expect(lookup).toHaveAttribute("aria-selected", "true");

  await billing.focus();
  await billing.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Move up", exact: true }).press("Enter");
  await expect.poll(order).toEqual(["Billing", "Accounts", "Search"]);
  await billing.getByRole("button", { name: "Collection actions for Billing" }).click();
  await expect(page.getByRole("menuitem", { name: "Move up", exact: true })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Move down", exact: true }).click();
  await expect.poll(order).toEqual(["Accounts", "Billing", "Search"]);
  await expect(billing).toHaveAttribute("aria-expanded", "false");
  await expect(lookup).toHaveAttribute("aria-selected", "true");
});
