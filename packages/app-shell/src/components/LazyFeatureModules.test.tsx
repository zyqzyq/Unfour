// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ApiClientModule } from "./LazyFeatureModules";

const rendered = vi.hoisted(() => vi.fn());
function ApiPage({ active }: { active: boolean }) {
  const [draft, setDraft] = useState("");
  rendered();
  return <input aria-label="draft" data-active={active} value={draft} onChange={event => setDraft(event.target.value)} />;
}
vi.mock("./featureModuleLoaders", async (original) => ({
  ...await original<typeof import("./featureModuleLoaders")>(),
  loadApiClientModule: async () => ({ ApiClientPage: ApiPage }),
}));

afterEach(cleanup);
it("updates feature state and activation independently of unrelated shell renders", async () => {
  const view = (active: boolean, slot: number) => <>
    <span>{slot}</span>
    <ApiClientModule active={active} workspaceId="ws" openIntent={null} />
  </>;
  const mounted = render(view(true, 0));
  const draft = await screen.findByRole("textbox", { name: "draft" });
  fireEvent.change(draft, { target: { value: "unsaved" } });
  expect(draft).toHaveValue("unsaved");
  mounted.rerender(view(false, 0));
  rendered.mockClear();
  for (let slot = 1; slot <= 3; slot++) mounted.rerender(view(false, slot));
  expect(rendered).toHaveBeenCalledTimes(0);
  mounted.rerender(view(true, 3));
  expect(draft).toHaveAttribute("data-active", "true");
  expect(draft).toHaveValue("unsaved");
});
