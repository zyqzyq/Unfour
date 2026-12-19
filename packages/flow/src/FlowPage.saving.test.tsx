// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { flow, flowPageView } from "./FlowPage.test.fixture";
import * as commands from "@unfour/command-client";

it("clears a reverted definition while preserving a rejected raw edit until corrected", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [
    { name: "data", type: "json", required: false, secret: false, default: {} },
  ] }]);
  const onDirtyChange = vi.fn();
  render(flowPageView(new QueryClient(), { onDirtyChange }));
  fireEvent.click(await screen.findByText(flow.name));
  const name = screen.getByLabelText("Flow name");
  fireEvent.change(name, { target: { value: "Edited" } });
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  fireEvent.change(name, { target: { value: flow.name } });
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  const input = screen.getByLabelText("Default (optional)");
  fireEvent.change(input, { target: { value: "{" } });
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  fireEvent.change(input, { target: { value: "{}" } });
  expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  expect(commands.saveFlow).not.toHaveBeenCalled();
});

it.each(["saved", "failed"])("reports a hidden Flow write separately from selection and refresh (%s)", async (outcome) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onDirtyChange = vi.fn();
  const onSavingChange = vi.fn();
  const view = (active: boolean) => flowPageView(client, { active, onDirtyChange, onSavingChange });
  const mounted = render(view(true));
  fireEvent.click(await screen.findByText(flow.name));
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "Edited" } });
  expect(onSavingChange).not.toHaveBeenCalledWith(true);
  const saved = { ...flow, name: "Edited", revision: flow.revision + 1 };
  let finishWrite!: () => void;
  vi.mocked(commands.saveFlow).mockImplementationOnce(() => new Promise((resolve, reject) => {
    finishWrite = () => outcome === "saved" ? resolve(saved) : reject(new Error("Write failed"));
  }));
  let finishRefresh!: () => void;
  if (outcome === "saved") {
    vi.mocked(commands.listFlows).mockImplementationOnce(() => new Promise((resolve) => {
      finishRefresh = () => resolve([saved]);
    }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  mounted.rerender(view(false));
  expect(onSavingChange).toHaveBeenLastCalledWith(true);
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  await act(async () => finishWrite());
  await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(false));
  expect(onDirtyChange).toHaveBeenLastCalledWith(outcome === "failed");
  if (outcome === "saved") {
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await act(async () => finishRefresh());
  }
});
