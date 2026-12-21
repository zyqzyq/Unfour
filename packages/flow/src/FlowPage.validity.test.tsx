// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { flow, mount } from "./FlowPage.test.fixture";
import * as commands from "@unfour/command-client";

it("retains rejected operand text and guards Recent Flows when advanced JSON reparses the same predicate", async () => {
  const predicate = { left: { item: 2 }, op: "eq" as const, right: 1 };
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [], steps: [{
    id: "check", name: "Check", kind: "condition", timeoutMs: 1000, predicate, ifTrue: "$end", ifFalse: "$end",
  }] }]);
  const dirty = vi.fn();
  mount("en", undefined, dirty);
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Check", { selector: ".truncate" }));
  const operand = screen.getByLabelText("Condition · Value");
  fireEvent.change(operand, { target: { value: "{" } });
  fireEvent.change(screen.getByLabelText("Predicate (left / op / right)"), { target: { value: JSON.stringify(predicate) } });
  expect(operand).toHaveValue("{");
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Recent Flows" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(operand).toHaveValue("{");
  fireEvent.change(operand, { target: { value: '{"item":2}' } });
  expect(dirty).toHaveBeenLastCalledWith(false);
  fireEvent.click(screen.getByRole("button", { name: "Recent Flows" }));
  expect(await screen.findByRole("list", { name: "Recent Flows" })).toBeVisible();
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("protects invalid JSON on a step named run until it is corrected or discarded", async () => {
  const predicate = { left: 1, op: "eq" as const, right: 1 };
  vi.mocked(commands.listFlows).mockResolvedValue([{
    ...flow, inputs: [], steps: [{
      id: "run", name: "Check", kind: "condition", timeoutMs: 1000, predicate, ifTrue: "$end", ifFalse: "$end",
    }],
  }, { ...flow, id: "other", name: "Other" }]);
  const dirty = vi.fn();
  mount("en", undefined, dirty);
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Check", { selector: ".truncate" }));
  const field = screen.getByLabelText("Predicate (left / op / right)");
  const save = screen.getByRole("button", { name: "Save" });
  const run = screen.getByRole("button", { name: "Run" });
  expect(save).toBeEnabled();
  fireEvent.change(field, { target: { value: "{" } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(save).toBeDisabled();
  expect(run).toBeDisabled();
  fireEvent.click(screen.getByText("Other"));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(field).toHaveValue("{");
  fireEvent.change(field, { target: { value: JSON.stringify(predicate) } });
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(save).toBeEnabled();
  expect(run).toBeEnabled();
  expect(commands.saveFlow).not.toHaveBeenCalled();
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("keeps invalid input defaults when a step with ID schema is removed", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{
    ...flow,
    inputs: [{ name: "data", type: "json", required: false, secret: false, default: {} }],
    steps: [...flow.steps, { ...flow.steps[0], id: "schema", name: "Extra" }],
  }]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Default (optional)"), { target: { value: "{" } });
  fireEvent.click(screen.getByText("Extra", { selector: ".truncate" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
  expect(screen.getByLabelText("Default (optional)")).toHaveValue("{");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("keeps an input named json independent of the raw run JSON and definition edits", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{
    ...flow, inputs: [{ name: "json", type: "json", required: false, secret: false }],
  }]);
  const dirty = vi.fn();
  mount("en", undefined, dirty);
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  const field = screen.getByLabelText("json", { exact: true });
  fireEvent.change(field, { target: { value: "{" } });
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), { target: { value: "{ }" } });
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  expect(dirty).toHaveBeenLastCalledWith(false);
  fireEvent.change(field, { target: { value: "{}" } });
  expect(screen.getByRole("button", { name: "Run" })).toBeEnabled();
});
