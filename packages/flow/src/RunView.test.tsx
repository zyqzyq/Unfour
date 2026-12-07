// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@unfour/ui";
import { RunDuration } from "./RunMetadata";
import { RunView } from "./RunView";
import type { FlowAttempt, FlowRun, FlowStep } from "@unfour/command-client";
afterEach(() => { cleanup(); vi.useRealTimers(); });

const probe: FlowStep = {
  id: "s", name: "Readiness", kind: "waitUntil", timeoutMs: 60000, intervalMs: 1000, next: null,
  probe: { capability: "api", resourceId: "ready", connectionId: null, arguments: {} },
  successWhen: { left: { $ref: "/probe/state" }, op: "eq", right: "ready" },
  intervalStrategy: "fixed", probeErrorPolicy: "retryTransientErrors",
};

it("runs the elapsed clock only while Flow and the window are visible, until completion", () => {
  vi.useFakeTimers();
  const startedAt = "2026-09-20T00:00:00Z";
  vi.setSystemTime(new Date(startedAt));
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const view = (active: boolean, finishedAt: string | null = null) => <I18nProvider initialLocale="en">
    <RunDuration active={active} run={{ id: "r", flowId: "f", startedAt, finishedAt, status: finishedAt ? "succeeded" : "running" }} />
  </I18nProvider>;
  try {
    const { container, rerender } = render(view(true));
    act(() => vi.advanceTimersByTime(1000));
    expect(container).toHaveTextContent("1 sec");
    rerender(view(false));
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(3000));
    expect(container).toHaveTextContent("1 sec");
    visibility.mockReturnValue("hidden");
    rerender(view(true));
    expect(vi.getTimerCount()).toBe(0);
    visibility.mockReturnValue("visible");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(container).toHaveTextContent("4 sec");
    rerender(view(true, "2026-09-20T00:00:03Z"));
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(1000));
    expect(container).toHaveTextContent("3 sec");
  } finally { visibility.mockRestore(); }
});

it("retains the last result and error while a new check is in flight, with live elapsed time", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-20T00:00:02Z"));
  const run: FlowRun = {
    id: "r", workspaceId: "w", flowId: "f", status: "running", startedAt: "2026-09-20T00:00:00Z", finishedAt: null, error: null, resources: {},
    context: { workspaceId: "w", flowId: "f", environmentId: null, inputs: {}, initiator: "human", confirmEffects: true },
    definition: { id: "f", name: "Flow", workspaceId: "w", revision: 1, inputs: [], steps: [probe] },
    steps: [{ stepId: "s", status: "running", startedAt: "2026-09-20T00:00:00Z", durationMs: 0, error: null, attempts: [
      { number: 1, input: {}, output: { state: "pending" }, error: null, durationMs: 5 },
      { number: 2, input: {}, output: null, error: "Temporary failure", durationMs: 5 },
      { number: 3, input: {}, output: null, error: null, durationMs: 0 },
    ] }],
  };
  const stringify = vi.spyOn(JSON, "stringify");
  render(<I18nProvider initialLocale="en"><RunView run={run} cancel={() => {}} /></I18nProvider>);
  const attemptRows = screen.getByRole("region", { name: "Attempt history" }).querySelectorAll("summary");
  expect(attemptRows[0]).toHaveTextContent("state = pending");
  expect(attemptRows[1]).toHaveTextContent("Execution error · Temporary failure");
  expect(attemptRows[2]).toHaveTextContent("Checking…");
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

it("distinguishes the dispatched check from earlier attempts, a retry interval and incomplete history", () => {
  const empty: FlowAttempt = { number: 1, input: {}, output: null, error: null, durationMs: 0 };
  const run: FlowRun = {
    id: "r", workspaceId: "w", flowId: "f", status: "running", startedAt: "", finishedAt: null, error: null, resources: {},
    context: { workspaceId: "w", flowId: "f", environmentId: null, inputs: {}, initiator: "human", confirmEffects: true },
    definition: { id: "f", workspaceId: "w", name: "Flow", revision: 1, inputs: [], steps: [probe] },
    steps: [{ stepId: "s", status: "running", durationMs: 0, error: null, attempts: [empty, { ...empty, number: 2 }] }],
  };
  const view = () => <I18nProvider initialLocale="en"><RunView run={run} selectedStep="s" /></I18nProvider>;
  const { rerender } = render(view());
  const rows = screen.getByRole("region", { name: "Attempt history" }).querySelectorAll("summary");
  const step = run.steps[0];
  expect(rows[0]).toHaveTextContent("No value recorded");
  expect(rows[1]).toHaveTextContent("Checking…");
  expect(rows[1]).not.toHaveTextContent("ms");

  step.attempts[1].output = { state: "pending" };
  rerender(view());
  expect(rows[1]).toHaveTextContent("0 ms");
  expect(rows[1]).toHaveTextContent("state = pending");

  step.attempts[1].output = null;
  step.nextCheckAt = "2026-09-20T00:00:02Z";
  rerender(view());
  expect(rows[1]).toHaveTextContent("No value recorded");
  step.nextCheckAt = null;
  step.status = "succeeded";
  rerender(view());
  expect(rows[1]).toHaveTextContent("No value recorded");
  step.status = "running";
  run.status = "interrupted";
  rerender(view());
  expect(rows[1]).toHaveTextContent("No value recorded");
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

it("reads recorded predicate operands per check and serializes only the expanded attempt", async () => {
  const attempts: FlowAttempt[] = Array.from({ length: 150 }, (_, index) => ({
    number: index + 1, input: {}, output: { rows: [{ "job/state": index === 149 ? "ready" : "pending", count: 0 }] }, error: null, durationMs: 17,
  }));
  attempts[1] = { ...attempts[1], error: "NETWORK_ERROR", output: { diagnostic: "temporary" } };
  attempts[2].output = { rows: [{ count: null }] };
  attempts[3].output = { rows: [{ "job/state": ["pending", { ready: false }] }] };
  const typedValues: [unknown, string][] = [
    ["true", '"true"'], [true, "true"], ["200", '"200"'], [200, "200"], ["null", '"null"'], [null, "null"],
    ["[200]", '"[200]"'], [[200], "[200]"],
    ['{"ready":true}', '"{\\"ready\\":true}"'], [{ ready: true }, "{ready: true}"],
    ["[".repeat(200_000), '"' + "[".repeat(154) + '…"'],
  ];
  typedValues.forEach(([value], i) => { attempts[i + 4].output = { rows: [{ "job/state": value }] }; });
  const run: FlowRun = {
    id: "r", workspaceId: "w", flowId: "f", status: "succeeded", startedAt: "", finishedAt: null, error: null, resources: {},
    context: { workspaceId: "w", flowId: "f", environmentId: null, inputs: { expected: "<redacted>" }, initiator: "human", confirmEffects: true },
    definition: { id: "f", workspaceId: "w", revision: 2, name: "Flow", inputs: [], steps: [{
      id: "legacy", name: "Earlier step", kind: "wait", durationMs: 10, timeoutMs: 1000, next: "check",
    }, {
      id: "check", name: "Check", kind: "waitUntil", next: null, timeoutMs: 60000, intervalMs: 100,
      intervalStrategy: "fixed", probeErrorPolicy: "retryTransientErrors", probe: { capability: "api", connectionId: null, resourceId: "status", arguments: {} },
      successWhen: { left: { $ref: "/probe/rows/0/job~1state" }, op: "eq", right: { $ref: "/inputs/expected" } },
      failureWhen: { left: "${/probe/rows/0/count}", op: "eq", right: { $ref: "/steps/legacy" } },
    }] },
    steps: [
      { stepId: "legacy", status: "succeeded", durationMs: 10, attempts: [], output: null, error: null },
      { stepId: "check", status: "succeeded", durationMs: 10000, attempts, error: null },
    ],
  };
  const stringify = vi.spyOn(JSON, "stringify");
  try {
    render(<I18nProvider initialLocale="en"><RunView run={run} selectedStep="check" /></I18nProvider>);
    const history = screen.getByRole("region", { name: "Attempt history" });
    const rows = history.querySelectorAll("summary");
    expect(rows).toHaveLength(150);
    expect(rows[0]).toHaveTextContent("rows.0.job/state = pending");
    expect(rows[0]).toHaveTextContent("rows.0.count = 0");
    expect(rows[0]).toHaveTextContent("inputs.expected = <redacted>");
    expect(rows[0]).toHaveTextContent("steps.legacy = No value recorded");
    expect(rows[1]).toHaveTextContent("Execution error · NETWORK_ERROR");
    expect(rows[1]).not.toHaveTextContent("rows");
    expect(rows[2]).toHaveTextContent("rows.0.job/state = No value recorded");
    expect(rows[2]).toHaveTextContent("rows.0.count = null");
    expect(rows[3]).toHaveTextContent("rows.0.job/state = [pending, {ready: false}]");
    typedValues.forEach(([, text], i) => expect(rows[i + 4].querySelector("strong")?.textContent).toBe(text));
    expect(rows[149]).toHaveTextContent("rows.0.job/state = ready");
    expect(history.querySelector("pre")).toBeNull();
    expect(stringify.mock.calls.some(([value]) => attempts.includes(value))).toBe(false);
    fireEvent.click(rows[1]);
    expect(await within(history).findByText(/"diagnostic": "temporary"/)).toBeVisible();
    expect(history.querySelectorAll("pre")).toHaveLength(1);
    expect(stringify.mock.calls.filter(([value]) => attempts.includes(value))).toEqual([[attempts[1], null, 2]]);
  } finally { stringify.mockRestore(); }
});
