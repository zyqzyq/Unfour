// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { flow, flowPageView, mount } from "./FlowPage.test.fixture";
import * as commands from "@unfour/command-client";
import { emptyAction, newStep, resourceErrors, type Resources } from "./model";

const request = [{ id: "saved", name: "Fetch order", url: "/order" }] as Awaited<ReturnType<typeof commands.listSavedApiRequests>>;

it("guides the first API selection, refreshes in place and requires an explicit selection and save", async () => {
  const goToApi = vi.fn();
  vi.mocked(commands.listFlows).mockResolvedValue([]);
  render(flowPageView(new QueryClient(), { onOpenApi: goToApi }));
  fireEvent.click(await screen.findByRole("button", { name: "Create Flow" }));
  expect(await screen.findByText(/No saved requests. Save a request in API/)).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByText(/Referenced resource is missing/)).not.toBeInTheDocument();
  const select = screen.getByRole("combobox", { name: "Referenced resource" });
  expect(select).toHaveDisplayValue("Select saved request");
  const runButton = screen.getByRole("button", { name: "Run" });
  expect(runButton).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "Order review" } });
  fireEvent.click(screen.getByRole("button", { name: "Go to API" }));
  expect(goToApi).toHaveBeenCalledTimes(1);
  expect(commands.saveFlow).not.toHaveBeenCalled();
  vi.mocked(commands.listSavedApiRequests).mockResolvedValue(request);
  fireEvent.click(screen.getByRole("button", { name: "Refresh resources" }));
  expect(await screen.findByText("Choose a saved API request for this step.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Go to API" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Flow name")).toHaveValue("Order review");
  expect(select).toHaveValue("");
  expect(runButton).toBeDisabled();
  fireEvent.change(select, { target: { value: "saved" } });
  expect(screen.queryByText(/Choose a saved API request/)).not.toBeInTheDocument();
  expect(runButton).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(runButton).toBeEnabled());
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("blocks a saved but unconfigured step without treating it as a deleted resource", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [], steps: [newStep("api", "Order")] }]);
  vi.mocked(commands.listSavedApiRequests).mockResolvedValue(request);
  mount("zh-CN");
  fireEvent.click(await screen.findByText(flow.name));
  expect(await screen.findByText("请为此步骤选择已保存的 API 请求。")).toBeVisible();
  expect(screen.getByRole("button", { name: "运行" })).toBeDisabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Order" }));
  expect(screen.getByRole("combobox", { name: "引用资源" })).toHaveDisplayValue("选择已保存请求");
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("keeps a failed resources query distinct from an empty workspace", async () => {
  vi.mocked(commands.listSavedApiRequests).mockRejectedValueOnce(new Error("offline"));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Create Flow" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load Flow resources");
  expect(screen.queryByText(/No saved requests/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Referenced resource is missing/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/No saved requests/)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Go to API" })).not.toBeInTheDocument();
});

it("keeps a saved unconfigured step blocked while loading resources and after a failed lookup", async () => {
  let reject!: (error: Error) => void;
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [], steps: [newStep("api", "Order")] }]);
  vi.mocked(commands.listSavedApiRequests).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  mount();
  fireEvent.click(await screen.findByText(flow.name));
  const trigger = screen.getByRole("button", { name: "Run" });
  expect(trigger).toBeDisabled();
  reject(new Error("offline"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load Flow resources");
  expect(trigger).toBeDisabled();
  expect(screen.queryByText(/No saved requests/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/No saved requests/)).toBeVisible();
  expect(trigger).toBeDisabled();
});

const empty: Resources = { api: [], database: [], ssh: [], redis: [], connections: [] };
it.each(["api", "database", "redis", "ssh", "poll", "waitUntil"])("marks %s as unconfigured before its resource is chosen", (kind) => {
  const draft = { ...flow, steps: [newStep(kind, "Step")] };
  expect(resourceErrors(draft, empty)).toMatchObject([{ needsSelection: true, key: expect.stringMatching(/^flow\.emptyResource\./) }]);
});

it("distinguishes an unselected SSH connection from a stale one", () => {
  const resources = { ...empty, ssh: [{ id: "task", name: "Task" }] };
  const action = { ...emptyAction("ssh"), resourceId: "task" };
  const step: commands.FlowStep = { ...flow.steps[0], kind: "action", action };
  expect(resourceErrors({ ...flow, steps: [step] }, resources))
    .toMatchObject([{ key: "flow.emptyResource.connections", needsSelection: true }]);
  action.connectionId = "gone";
  expect(resourceErrors({ ...flow, steps: [step] }, resources))
    .toEqual([{ key: "flow.missingConnection", name: step.name, stepId: step.id }]);
});
