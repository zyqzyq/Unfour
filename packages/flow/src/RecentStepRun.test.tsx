// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { flow, run, summary, mount } from "./FlowPage.test.fixture";
import * as commands from "@unfour/command-client";

it("reopens the selected step's incomplete JSON from a validation link while inspecting an older revision", async () => {
  const api: commands.FlowStep = {
    id: "api", name: "Fetch", kind: "action", timeoutMs: 1000, next: null,
    action: { capability: "api", resourceId: "saved", connectionId: null, arguments: {} },
  };
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, revision: 4, steps: [api] }]);
  vi.mocked(commands.listSavedApiRequests).mockResolvedValue([{ id: "saved", name: "Saved request", url: "/ready" }] as Awaited<ReturnType<typeof commands.listSavedApiRequests>>);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Fetch", { selector: ".flow-node-title" }));
  const args = screen.getByLabelText("Arguments (JSON)");
  fireEvent.click(args.closest("details")!.querySelector("summary")!);
  fireEvent.change(args, { target: { value: "{" } });
  fireEvent.click(screen.getByRole("radio", { name: "Latest run" }));
  expect(await screen.findByText("This step was not part of the recorded revision.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Fetch", exact: true }));
  expect(args).toBeVisible();
  expect(args).toHaveValue("{");
  fireEvent.change(args, { target: { value: "{}" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("opens the new step's configuration when inserting from Advanced while inspecting the latest run", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Wait", { selector: ".flow-node-title" }));
  fireEvent.click(screen.getByRole("radio", { name: "Latest run" }));
  const insertStep = screen.getByLabelText("Add step");
  fireEvent.click(insertStep.closest("details")!.querySelector("summary")!);
  fireEvent.change(insertStep, { target: { value: "wait" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Step name" }), { target: { value: "Inserted wait" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(commands.saveFlow).toHaveBeenCalledWith(expect.objectContaining({
    steps: [expect.objectContaining({ id: "wait", name: "Wait" }), expect.objectContaining({ kind: "wait", name: "Inserted wait" })],
  }));
});

it("inspects the latest recorded revision beside a dirty draft and distinguishes unexecuted steps", async () => {
  const snapshot = { ...flow, steps: [...flow.steps, { ...flow.steps[0], id: "skip", name: "Alternate" }, { ...flow.steps[0], id: "end", name: "Join" }] };
  const output = { status: 200, body: { status: "failed", reason: "Readiness probe timed out" } };
  const record: commands.FlowRun = {
    ...run, definition: snapshot, status: "failed",
    steps: [
      { ...run.steps[0], status: "failed", durationMs: 320, error: "FLOW_FAILURE_CONDITION",
        attempts: [{ number: 1, input: { url: "/ready" }, output, error: null, durationMs: 300 }] },
      { stepId: "skip", status: "skipped", durationMs: 0, attempts: [], error: null },
      { stepId: "end", status: "pending", durationMs: 0, attempts: [], error: null },
    ],
  };
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...snapshot, revision: 4 }]);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(record)]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(record);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Wait", { selector: ".flow-node-title" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Step name" }), { target: { value: "Draft step" } });
  fireEvent.click(screen.getByRole("radio", { name: "Latest run" }));
  const inspector = within(screen.getByRole("complementary", { name: "Inspector" }));
  expect(await inspector.findByText("Recorded at r3")).toBeVisible();
  expect(inspector.getByText("Failed", { exact: true })).toBeVisible();
  expect(inspector.getByText(/320 ms/)).toBeVisible();
  expect(inspector.getByRole("alert")).toHaveTextContent("matched the failure condition");
  expect(inspector.getByText("Readiness probe timed out")).toBeVisible();
  expect(inspector.getByText("/ready")).toBeVisible();
  expect(inspector.getByText("Full step JSON").parentElement).not.toHaveAttribute("open");
  fireEvent.click(inspector.getByText("Full step JSON"));
  expect(await inspector.findByText(/"error": "FLOW_FAILURE_CONDITION"/, { selector: "pre" })).toBeVisible();
  for (const name of ["Alternate", "Join"]) {
    fireEvent.click(screen.getByText(name, { selector: ".flow-node-title" }));
    expect(inspector.getByText("This step did not execute in this run.")).toBeVisible();
  }
  expect(commands.getFlowRun).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("Draft step", { selector: ".flow-node-title" }));
  fireEvent.click(inspector.getByRole("radio", { name: "Configuration" }));
  expect(inspector.getByRole("textbox", { name: "Step name" })).toHaveValue("Draft step");
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("refreshes an open empty inspector to the latest run, including one that skipped the selected step", async () => {
  const selectedStep = { ...flow.steps[0], id: "second", name: "Second" };
  const definition = { ...flow, steps: [...flow.steps, selectedStep] };
  const first: commands.FlowRun = {
    ...run, definition, status: "succeeded", finishedAt: "2026-09-14T00:00:01Z",
    steps: [
      { ...run.steps[0], status: "succeeded" },
      { ...run.steps[0], stepId: selectedStep.id, status: "succeeded", output: { message: "First result" } },
    ],
  };
  const second: commands.FlowRun = {
    ...first, id: "run-2", status: "failed", startedAt: "2026-09-15T00:00:00Z", finishedAt: "2026-09-15T00:00:01Z",
    steps: [
      { ...first.steps[0], status: "failed", error: "Timeout" },
      { stepId: selectedStep.id, status: "skipped", durationMs: 0, attempts: [], error: null },
    ],
  };
  vi.mocked(commands.listFlows).mockResolvedValue([definition]);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Second", { selector: ".flow-node-title" }));
  const inspector = within(screen.getByRole("complementary", { name: "Inspector" }));
  fireEvent.change(inspector.getByRole("textbox", { name: "Step name" }), { target: { value: "Unsaved step" } });
  fireEvent.click(inspector.getByRole("radio", { name: "Latest run" }));
  expect(await inspector.findByText("No runs yet.")).toBeVisible();
  expect(commands.getFlowRun).not.toHaveBeenCalled();

  const refresh = inspector.getByRole("button", { name: "Refresh latest run" });
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(first)]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(first);
  fireEvent.click(refresh);
  expect(await inspector.findByText("First result")).toBeVisible();
  expect(commands.getFlowRun).toHaveBeenLastCalledWith(flow.workspaceId, first.id);

  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(second), summary(first)]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(second);
  fireEvent.click(refresh);
  expect(await inspector.findByText("This step did not execute in this run.")).toBeVisible();
  expect(inspector.queryByText("First result")).not.toBeInTheDocument();
  expect(commands.getFlowRun).toHaveBeenLastCalledWith(flow.workspaceId, second.id);
  expect(commands.listFlowRuns).toHaveBeenLastCalledWith(flow.workspaceId, flow.id);
  fireEvent.click(inspector.getByRole("radio", { name: "Configuration" }));
  expect(inspector.getByRole("textbox", { name: "Step name" })).toHaveValue("Unsaved step");
});

it("keeps an earlier failed probe in full JSON after the final attempt succeeds", async () => {
  vi.mocked(commands.getFlowRun).mockResolvedValue({
    ...run, status: "succeeded",
    steps: [{
      ...run.steps[0], status: "succeeded", output: { matched: true }, durationMs: 300,
      attempts: [
        { number: 1, input: { url: "/old" }, output: { status: 503 }, error: "Unavailable", durationMs: 150 },
        { number: 2, input: { url: "/new" }, output: { status: 200 }, error: null, durationMs: 150 },
      ],
    }],
  });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Wait", { selector: ".flow-node-title" }));
  fireEvent.click(screen.getByRole("radio", { name: "Latest run" }));
  const inspector = within(screen.getByRole("complementary", { name: "Inspector" }));
  expect(await inspector.findByText("Succeeded")).toBeVisible();
  expect(inspector.getByText("/new")).toBeVisible();
  expect(inspector.getByText("matched")).toBeVisible();
  expect(inspector.queryByRole("alert")).not.toBeInTheDocument();
  expect(inspector.queryByText("503")).not.toBeInTheDocument();
  fireEvent.click(inspector.getByText("Full step JSON"));
  expect(await inspector.findByText(/"error": "Unavailable"/, { selector: "pre" })).toBeVisible();
});
