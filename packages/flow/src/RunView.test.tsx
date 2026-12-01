// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { I18nProvider } from "@unfour/ui";
import { RunView } from "./RunView";
import type { FlowRun } from "@unfour/command-client";
afterEach(() => { cleanup(); vi.useRealTimers(); });
it("retains the last result and error while a new check is in flight, with live elapsed time", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-20T00:00:02Z"));
  const run: FlowRun = {
    id: "r", workspaceId: "w", flowId: "f", status: "running", startedAt: "2026-09-20T00:00:00Z", finishedAt: null, error: null, resources: {},
    context: { workspaceId: "w", flowId: "f", environmentId: null, inputs: {}, initiator: "human", confirmEffects: true },
    definition: { id: "f", name: "Flow", workspaceId: "w", revision: 1, inputs: [], steps: [] },
    steps: [{ stepId: "s", status: "running", startedAt: "2026-09-20T00:00:00Z", durationMs: 0, error: null, attempts: [
      { number: 1, input: {}, output: { state: "pending" }, error: null, durationMs: 5 },
      { number: 2, input: {}, output: null, error: "Temporary failure", durationMs: 5 },
      { number: 3, input: {}, output: null, error: null, durationMs: 0 },
    ] }],
  };
  const stringify = vi.spyOn(JSON, "stringify");
  render(<I18nProvider initialLocale="en"><RunView run={run} cancel={() => {}} /></I18nProvider>);
  expect(screen.getByText("Latest result").nextElementSibling).toHaveTextContent('"state": "pending"');
  expect(screen.getByText(/Latest error/)).toHaveTextContent("2");
  expect(screen.getByText(/Elapsed: 2000 ms/)).toBeInTheDocument();
  stringify.mockClear();
  for (let tick = 0; tick < 4; tick++) act(() => vi.advanceTimersByTime(250));
  const snapshotSerializations = stringify.mock.calls.filter(([value]) => value?.definition === run.definition).length;
  stringify.mockRestore();
  expect(screen.getByText(/Elapsed: 3000 ms/)).toBeInTheDocument();
  expect(snapshotSerializations).toBe(0);
  const visibility = vi.spyOn(document, "visibilityState", "get");
  try {
    visibility.mockReturnValue("hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); vi.advanceTimersByTime(1000); });
    expect(screen.getByText(/Elapsed: 3000 ms/)).toBeInTheDocument();
    visibility.mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.getByText(/Elapsed: 4000 ms/)).toBeInTheDocument();
  } finally { visibility.mockRestore(); }
});

it("explains history failure without presenting a completed action as failed", () => {
  const run: FlowRun = {
    id: "r", workspaceId: "w", flowId: "f", status: "interrupted", startedAt: "2026-11-15T00:00:00Z", finishedAt: "2026-11-15T00:00:01Z", error: "FLOW_HISTORY_WRITE_FAILED", resources: {},
    context: { workspaceId: "w", flowId: "f", environmentId: null, inputs: {}, initiator: "human", confirmEffects: true },
    definition: { id: "f", name: "Flow", workspaceId: "w", revision: 1, inputs: [], steps: [] },
    steps: [{ stepId: "s", status: "succeeded", durationMs: 10, error: null, output: { committed: true }, attempts: [] }],
  };
  render(<I18nProvider initialLocale="en"><RunView run={run} /></I18nProvider>);
  expect(screen.getByRole("alert")).toHaveTextContent("history could not be saved");
  expect(screen.getByRole("alert")).toHaveTextContent("Check the remote state");
  expect(screen.getByText(/Succeeded.*Elapsed/)).toBeInTheDocument();
  expect(screen.queryByText("FLOW_HISTORY_WRITE_FAILED")).not.toBeInTheDocument();
});
