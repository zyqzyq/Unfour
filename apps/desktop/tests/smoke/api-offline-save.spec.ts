import { expect, test } from "@playwright/test";

test("a local request can be saved without a browser reconnect", async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request URL", exact: true }).fill("https://example.test/offline");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("offline-case");
  await context.setOffline(true);
  try {
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("tab", { name: /offline-case/ })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
