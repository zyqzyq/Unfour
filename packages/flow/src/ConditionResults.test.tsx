// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createTranslator, I18nProvider } from "@unfour/ui";
import { flow, mount, run, summary } from "./FlowPage.test.fixture";
import * as commands from "@unfour/command-client";
import { RunView } from "./RunView";
import { conditionRoute, runConditions, runConditionSummary, summarizeMatches } from "./runConditions";

const en = createTranslator("en");
const check: commands.FlowStep = {
  id: "check", name: "Compare statuses", kind: "condition", timeoutMs: 1000, next: null,
  predicate: { left: { $ref: "/inputs/left" }, op: "eq", right: { $ref: "/inputs/right" } },
  ifTrue: "$end", ifFalse: "$end",
};
const result: commands.FlowStepRun = {
  stepId: check.id, durationMs: 1, error: null, status: "succeeded", output: { matched: false },
  attempts: [{ number: 1, durationMs: 0, error: null, output: { matched: false },
    input: { left: "paid", op: "eq", right: "pending" } }],
};
const recorded: commands.FlowRun = {
  ...run, definition: { ...flow, inputs: [], steps: [check] }, steps: [result],
  status: "succeeded", finishedAt: "2026-09-14T00:00:01Z",
};

it("shares the same distinction between missing snapshots, no branches and recorded decisions in recent runs", () => {
  expect(summarizeMatches(null, false, en)).toBe("Condition result unavailable");
  expect(summarizeMatches([], false, en)).toBe("No check condition set");
  expect(summarizeMatches([], true, en)).toBe("No branch condition set");
  expect(summarizeMatches([null], false, en)).toBe("Condition result unavailable");
  expect(summarizeMatches([false], false, en)).toBe("Condition not met");
  expect(summarizeMatches([true], false, en)).toBe("Condition met");
  expect(summarizeMatches([true, false, null], true, en)).toBe("Conditions · 1 met · 1 not met · 1 without a result");
});

it("separates a successful execution from an unmet branch and links to its original JSON", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([recorded.definition]);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(recorded)]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(recorded);
  mount();
  fireEvent.click(await screen.findByText(flow.name));
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  fireEvent.click(await screen.findByRole("button", { name: /Succeeded/ }));
  const toolbar = within((await screen.findByText("Viewing run")).parentElement!);
  expect(await toolbar.findByText("Execution")).toBeVisible();
  expect(toolbar.getByText("Succeeded")).toBeVisible();
  expect(toolbar.getByText("Condition not met")).toBeVisible();
  const inspector = within(screen.getByRole("complementary", { name: "Run detail" }));
  const conditions = within(inspector.getByRole("list", { name: "Condition results" }));
  expect(conditions.getByText("Condition not met → End")).toBeVisible();
  expect(conditions.getByText("paid")).toBeVisible();
  expect(conditions.getByText("pending")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  fireEvent.click(conditions.getByRole("button", { name: "Locate: Compare statuses" }));
  expect(inspector.getByText("Run input values").nextElementSibling).toHaveTextContent('"left": "paid"');
  expect(inspector.getByText("Latest result").nextElementSibling).toHaveTextContent('"matched": false');
  expect(inspector.getByText(/Finished/).querySelector("time")).toHaveAttribute("datetime", recorded.finishedAt);
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("shows the recorded destination when the editable revision now has a different target", async () => {
  const target = { ...flow.steps[0], name: "Recorded route" };
  const previous: commands.FlowRun = {
    ...recorded,
    definition: { ...recorded.definition, revision: 2, steps: [{ ...check, ifFalse: target.id }, target] },
    steps: [result, { ...run.steps[0], status: "succeeded" }],
  };
  vi.mocked(commands.listFlows).mockResolvedValue([recorded.definition]);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(previous)]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(previous);
  mount("zh-CN");
  fireEvent.click(await screen.findByText(flow.name));
  fireEvent.click(screen.getByRole("button", { name: "运行历史" }));
  fireEvent.click(await screen.findByRole("button", { name: /成功/ }));
  const inspector = within(screen.getByRole("complementary", { name: "运行详情" }));
  expect(await inspector.findByText("条件未满足 → Recorded route · 成功")).toBeVisible();
  expect(screen.queryByText("条件未满足 → 结束")).not.toBeInTheDocument();
  expect(document.querySelector(".flow-canvas-node[data-status]")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "返回编辑态" }));
  fireEvent.click(screen.getByText(check.name, { selector: ".flow-node-title" }));
  fireEvent.click(screen.getByRole("radio", { name: "最近运行" }));
  expect(await screen.findByText("条件未满足 → Recorded route · 成功")).toBeVisible();
  expect(screen.getByText("记录版本 r2")).toBeVisible();
});

it("keeps the original decision with masked operands and preserves JSON value types", () => {
  const data: commands.FlowRun = { ...recorded, context: { ...run.context, inputs: { left: "do not replay" } },
    steps: [{ ...result, output: null, attempts: [{ ...result.attempts[0],
      input: { left: "<redacted>", op: "eq", right: "42" }, output: { matched: true } }] }],
  };
  render(<I18nProvider initialLocale="en"><RunView run={data} /></I18nProvider>);
  const list = screen.getByRole("list", { name: "Condition results" });
  expect(list).toHaveTextContent("Condition met → End");
  expect(list).toHaveTextContent("<redacted>");
  expect(list).toHaveTextContent('"42"');
  expect(list).not.toHaveTextContent("do not replay");
});

it.each([
  ["skipped", "Condition · Skipped"], ["pending", "Condition not evaluated"],
  ["failed", "Condition · Failed"], ["cancelled", "Condition · Cancelled"],
  ["timedOut", "Condition · Timed out"], ["interrupted", "Condition · Interrupted"],
] as const)("does not trust diagnostic output from a %s branch", (status, expected) => {
  const data: commands.FlowRun = { ...recorded, status: "failed", steps: [{ ...result, status }] };
  expect(runConditionSummary(data, en)).toBe(expected);
  expect(conditionRoute(data, runConditions(data)[0], en)).toBe(expected);
});

it.each([null, { matched: "false" }, { matched: "<redacted>" }, { truncated: true }, { matched: 0 }])(
  "does not reconstruct a missing or malformed decision from equal targets or inputs (%j)", (output) => {
    const data = { ...recorded, steps: [{ ...result, output, attempts: [] }] };
    expect(runConditionSummary(data, en)).toBe("Condition result unavailable");
    expect(runConditionSummary({ ...data, steps: [] }, en)).toBe("Condition result unavailable");
  },
);

it("separates branch conditions from action output fields and wait probes", () => {
  const action = { resourceId: "saved", capability: "api" as const, connectionId: null, arguments: {} };
  const actionRun: commands.FlowRun = { ...recorded, definition: { ...flow, steps: [{ ...check, kind: "action", action }] } };
  expect(runConditionSummary(actionRun, createTranslator("zh-CN"))).toBe("未设置核对条件");
  const poll: commands.FlowStep = { ...check, kind: "poll", probe: action, intervalMs: 10, maxAttempts: 3 };
  expect(runConditionSummary({ ...recorded, definition: { ...flow, steps: [poll] } }, en)).toBe("No branch condition set");
});

it("summarizes each outcome independently and distinguishes a selected target from a reached one", () => {
  const data: commands.FlowRun = {
    ...recorded, status: "cancelled",
    definition: { ...flow, steps: [{ ...check, ifFalse: "next" }, { ...check, id: "next", name: "Pending step" }] },
    steps: [result, { ...result, stepId: "next", status: "pending" }],
  };
  expect(runConditionSummary(data, en)).toBe("Conditions · 0 met · 1 not met · 1 without a result");
  expect(conditionRoute(data, runConditions(data)[0], en)).toBe("Condition not met → Pending step · Not reached");
});
