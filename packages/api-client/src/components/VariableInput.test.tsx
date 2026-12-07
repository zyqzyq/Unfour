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

it("withdraws the open preview for the whole workspace activation, including a late refresh", async () => {
  const client = new QueryClient();
  const tab = createNewRequestTab(emptyApiTabsState("ws"), "draft").tabs[0];
  const read = vi.mocked(previewWorkspaceVariable);
  const old = { state: "value", source: "environment", environmentName: "Test", value: "test-url" } as const;
  let finishRead!: (result: WorkspaceVariablePreview) => void;
  let finishSwitch!: () => void;
  read.mockResolvedValueOnce(old)
    .mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }))
    .mockResolvedValueOnce({ ...old, environmentName: "Next", value: "next-url" });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(12, 8, 90, 20));
  const view = (environmentId: string) => <QueryClientProvider client={client}>
    <RequestVariablePreview active workspaceId="ws" tab={tab} environmentId={environmentId}>
      <VariableInput aria-label="URL" value="{{BASE_URL}}" readOnly />
    </RequestVariablePreview>
  </QueryClientProvider>;
  const { rerender } = render(view("test"));
  const field = screen.getByLabelText("URL") as HTMLInputElement;
  const open = () => fireEvent.keyDown(field, { key: "ArrowDown", altKey: true });
  field.focus();
  field.setSelectionRange(2, 2);
  open();
  expect(await screen.findByText("test-url")).toBeVisible();
  act(() => { void client.invalidateQueries({ queryKey: ["api-variable-preview", "ws"] }); });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const mutation = client.getMutationCache().build(client, {
    mutationKey: ["workspace-environment-activation", "ws"],
    mutationFn: () => new Promise<void>(resolve => { finishSwitch = resolve; }),
  });
  act(() => { void mutation.execute(undefined); });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  open();
  await act(async () => finishRead(old));
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("tooltip")).toBeNull();
  rerender(view("next"));
  await act(async () => finishSwitch());
  await waitFor(() => expect(field).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowDown"));
  open();
  expect(await screen.findByText("next-url")).toBeVisible();
  expect(screen.getByRole("tooltip")).toHaveTextContent("Environment · Next");
});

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
  expect(client.getQueriesData({ queryKey: ["api-variable-preview"] }).map(([, value]) => value)).toEqual([null]);
  expect(read).toHaveBeenCalledTimes(3);
  expect(field.selectionStart).toBe(2);
  fireEvent.keyDown(field, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
});
