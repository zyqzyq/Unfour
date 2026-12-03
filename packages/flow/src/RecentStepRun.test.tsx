// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { flow, run, summary, mount } from "./FlowPage.test.fixture";
import * as commands from "@unfour/command-client";

it("retains an incomplete JSON draft while inspecting a revision that predates this step", async () => {
  const api: commands.FlowStep = {
    id: "api", name: "Fetch", kind: "action", timeoutMs: 1000, next: null,
    action: { capability: "api", resourceId: "saved", connectionId: null, arguments: {} },
  };
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, revision: 4, steps: [api] }]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Fetch", { selector: ".flow-node-title" }));
  fireEvent.change(screen.getByLabelText("Arguments (JSON)"), { target: { value: "{" } });
  fireEvent.click(screen.getByRole("radio", { name: "Latest run" }));
  expect(await screen.findByText("This step was not part of the recorded revision.")).toBeVisible();
  fireEvent.click(screen.getByRole("radio", { name: "Configuration" }));
  expect(screen.getByLabelText("Arguments (JSON)")).toHaveValue("{");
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

it("shows an empty latest run without requesting a detail", async () => {
  vi.mocked(commands.listFlowRuns).mockResolvedValue([]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Wait", { selector: ".flow-node-title" }));
  fireEvent.click(screen.getByRole("radio", { name: "Latest run" }));
  expect(await screen.findByText("No runs yet.")).toBeVisible();
  expect(commands.getFlowRun).not.toHaveBeenCalled();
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
