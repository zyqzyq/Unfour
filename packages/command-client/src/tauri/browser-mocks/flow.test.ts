import { expect, it } from "vitest";
import type { FlowDefinition, FlowRun } from "../../types/flow";
import { listRecentFlowRuns } from "../flow";
import { handleFlowMock, seedFlowDefinition, seedFlowRecording } from "./flow";
import { UNHANDLED } from "./types";

it("matches the persisted revision and tombstone contract in authoring preview", async () => {
  const input: FlowDefinition = { id: "", workspaceId: "preview-flow", name: "Preview", revision: 0,
    inputs: [], steps: [{ id: "wait", name: "Wait", kind: "wait", durationMs: 0, timeoutMs: 1000, next: null }] };
  const saved = await handleFlowMock<FlowDefinition>("flow_save", { input });
  if (saved === UNHANDLED) throw new Error("flow_save must be handled");
  const revised = await handleFlowMock<FlowDefinition>("flow_save", { input: saved });
  if (revised === UNHANDLED) throw new Error("flow_save must be handled");
  const args = { workspaceId: saved.workspaceId, flowId: saved.id, expectedRevision: saved.revision };
  expect(() => handleFlowMock("flow_delete", args)).toThrow();
  expect(() => handleFlowMock("flow_save", { input: saved })).toThrow();
  expect(() => handleFlowMock("flow_delete", { ...args, workspaceId: "foreign", expectedRevision: revised.revision })).toThrow();
  handleFlowMock("flow_delete", { ...args, expectedRevision: revised.revision });
  expect(await handleFlowMock("flow_list", { workspaceId: saved.workspaceId })).toEqual([]);
  expect(() => handleFlowMock("flow_get", args)).toThrow();
  expect(() => handleFlowMock("flow_save", { input: revised })).toThrow();
  expect(() => handleFlowMock("flow_delete", { ...args, expectedRevision: revised.revision + 1 })).toThrow();
});

it("limits recent summaries to live flows and recorded boolean decisions", async () => {
  const workspaceId = "recent-test";
  for (const [id, flowId] of [["a", "first"], ["b", "second"], ["c", "third"], ["d", "fourth"], ["e", "fourth"], ["f", "deleted"]]) {
    const definition: FlowDefinition = {
      id: flowId, workspaceId, name: flowId, revision: 4, inputs: [],
      steps: [
        { id: "gate", name: "Branch", kind: "condition", timeoutMs: 10, next: null,
          predicate: { left: 1, op: "eq", right: 1 }, ifTrue: "$end", ifFalse: "$end" },
        { id: "check", name: "Check", kind: "action", timeoutMs: 10, next: null,
          action: { capability: "redis", resourceId: "private", connectionId: null, arguments: {} } },
      ],
    };
    seedFlowDefinition({ ...definition, revision: 5 });
    const run: FlowRun = {
      id, flowId, workspaceId, definition, startedAt: "now", finishedAt: "done",
      status: "succeeded", error: null, resources: { value: "private" },
      context: { workspaceId, flowId, environmentId: null, inputs: {}, initiator: "human", confirmEffects: true },
      steps: [
        { stepId: "gate", status: "succeeded", error: null, durationMs: 1,
          attempts: [{ number: 1, input: {}, output: { matched: false }, error: id === "c" ? "failed" : null, durationMs: 1 }] },
        { stepId: "check", status: "succeeded", error: null, durationMs: 1, attempts: [], output: { matched: true } },
      ],
    };
    seedFlowRecording(run);
  }
  handleFlowMock("flow_delete", { workspaceId, flowId: "deleted", expectedRevision: 5 });
  const recent = await listRecentFlowRuns(workspaceId);
  expect(recent.map(row => row.id)).toEqual(["e", "c", "b"]);
  expect(recent[0]).toEqual({ id: "e", flowId: "fourth", status: "succeeded", startedAt: "now", finishedAt: "done",
    definitionRevision: 4, conditions: [false], otherChecks: true });
  expect(recent[1].conditions).toEqual([null]);
  expect(await listRecentFlowRuns("foreign")).toEqual([]);
  const selected = await handleFlowMock<FlowRun>("flow_run_get", { workspaceId, runId: "e" });
  if (selected === UNHANDLED) throw new Error("flow_run_get must be handled");
  seedFlowRecording({ ...selected, context: { ...selected.context, workspaceId: "foreign" } });
  expect((await listRecentFlowRuns(workspaceId)).map(row => row.id)).toEqual(["c", "b"]);
  expect(() => handleFlowMock("flow_run_get", { workspaceId, runId: "e" })).toThrow();
});
