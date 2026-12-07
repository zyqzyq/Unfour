// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { previewWorkspaceVariable, type WorkspaceVariablePreview } from "@unfour/command-client";
import { VariableInput } from "./VariableInput";
import { RequestVariablePreview } from "./RequestVariablePreview";
import { createNewRequestTab, emptyApiTabsState } from "../model/request-tabs";

vi.mock("@unfour/command-client", async (original) => ({
  ...await original<typeof import("@unfour/command-client")>(), previewWorkspaceVariable: vi.fn(),
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.resetAllMocks(); });

it("discards a late read on environment change and refreshes an open card on a local data change", async () => {
  const client = new QueryClient();
  const tab = createNewRequestTab(emptyApiTabsState("ws"), "draft").tabs[0];
  tab.draft.preRequestScript = "throw new Error('preview executed a script')";
  const read = vi.mocked(previewWorkspaceVariable);
  let complete!: (result: WorkspaceVariablePreview) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }))
    .mockResolvedValueOnce({ state: "value", source: "environment", environmentName: "Test", value: "first" })
    .mockResolvedValueOnce({ state: "value", source: "environment", environmentName: "Test", value: "changed" });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(12, 8, 90, 20));
  const view = (environmentId: string) => <QueryClientProvider client={client}>
    <RequestVariablePreview active workspaceId="ws" tab={tab} environmentId={environmentId}>
      <VariableInput aria-label="URL" value="{{v}}" readOnly />
    </RequestVariablePreview>
  </QueryClientProvider>;
  const { rerender } = render(view("dev"));
  const field = screen.getByLabelText("URL") as HTMLInputElement;
  const open = () => {
    field.focus();
    field.setSelectionRange(2, 2);
    fireEvent.keyDown(field, { key: "ArrowDown", altKey: true });
  };
  open();
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  rerender(view("test"));
  await act(async () => complete({ state: "value", source: "workspace", value: "obsolete" }));
  expect(screen.queryByRole("tooltip")).toBeNull();
  open();
  expect(await screen.findByText("first")).toBeVisible();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Value before the pre-request script runs");
  await act(async () => { await client.invalidateQueries({
    predicate: (query) => (query.meta?.localDataDomains as string[])?.includes("environments"),
  }); });
  expect(await screen.findByText("changed")).toBeVisible();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Environment · Test");
  expect(read).toHaveBeenCalledTimes(3);
  expect(field.selectionStart).toBe(2);
  fireEvent.keyDown(field, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
});
