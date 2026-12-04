import { expect, test, type Route } from "@playwright/test";

test("background bastion checks keep SSH task parameters in place", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("unfour.locale", "en"));
  await page.route("**/tauri/temporary-ssh.ts*", async (route) => {
    const original = new URL(route.request().url());
    if (original.searchParams.has("original")) return route.continue();
    original.searchParams.set("original", "1");
    await route.fulfill({ contentType: "text/javascript", body: `
      export * from ${JSON.stringify(original.href)};
      export const listTemporaryRoutes = () => fetch("/fixture/temporary-targets").then(response => response.json());
    ` });
  });
  await page.route("**/fixture/temporary-targets", (route) => route.fulfill({ json: [] }));
  await page.goto("/");
  await page.getByRole("navigation", { name: "Modules" }).getByRole("button", { name: "SSH Terminal" }).click();
  await page.getByRole("tab", { name: "Tasks", exact: true }).click();
  await page.getByRole("button", { name: "Use Docker Image Export example" }).first().click();

  const reads: Route[] = [];
  await page.route("**/fixture/temporary-targets", (route) => { reads.push(route); });
  await page.getByRole("button", { name: "Run", exact: true }).last().click();
  const dialog = page.getByRole("dialog", { name: "Run SSH Task" });
  const loading = dialog.getByText("Loading bastion sessions in this workspace…");
  await expect(loading).toBeVisible();
  await expect.poll(() => reads.length).toBe(1);
  await reads[0].fulfill({ json: [] });
  await expect(loading).toHaveCount(0);

  const parameter = dialog.getByRole("textbox", { name: "source_image", exact: true });
  await parameter.fill("example:latest");
  const position = await parameter.boundingBox();
  await expect.poll(() => reads.length).toBe(2);
  expect(await parameter.boundingBox()).toEqual(position);
  await expect(loading).toHaveCount(0);
  await expect(parameter).toBeFocused();
  await expect(parameter).toHaveValue("example:latest");

  await reads[1].fulfill({ json: [{ handle: "live", displayName: "Test bastion", endpoint: "" }] });
  await expect(dialog.getByRole("option", { name: /Test bastion/ })).toBeAttached();
});
