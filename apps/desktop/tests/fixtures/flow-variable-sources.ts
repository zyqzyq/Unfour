import type { FlowDefinition, FlowStep } from "@unfour/command-client";
import { seedFlowDefinition, seedFlowRecording } from "../../../../packages/command-client/src/tauri/browser-mocks/flow";
import { mockWorkspace } from "../../../../packages/command-client/src/tauri/browser-mocks/state";

const workspaceId = mockWorkspace.id;
function api(id: string, name: string, args: Record<string, unknown> = {}): FlowStep {
  return { id, name, kind: "action", timeoutMs: 60000, next: null,
    action: { capability: "api", resourceId: "status", connectionId: null, arguments: args } };
}
const submit = (authorization: string) => api("submit", "提交任务", {
  headersPatch: [{ key: "Authorization", value: authorization, enabled: true }],
});
const definition: FlowDefinition = {
  id: "variable-sources", name: "任务来源", workspaceId, revision: 2,
  inputs: ["auth", "backupAuth"].map((name) => ({ name, type: "string", required: false, secret: true })),
  steps: [submit("Bearer ${/inputs/auth}"), api("fetch", "查询任务", { url: "https://example.test/jobs/${/steps/submit/body/data/jobId}" }),
    { id: "verify", name: "核对结果", kind: "condition", timeoutMs: 1000, next: null, ifTrue: "$end", ifFalse: "$end",
      predicate: { left: { $ref: "/steps/submit/status" }, op: "eq", right: 200 } }],
};
seedFlowDefinition(definition);
seedFlowRecording({
  id: "source-run", flowId: definition.id, workspaceId, resources: {}, status: "succeeded", error: null,
  definition: { ...definition, steps: [submit("<redacted>"), ...definition.steps.slice(1)] },
  startedAt: "2026-09-30T10:00:00.000Z", finishedAt: "2026-09-30T10:00:01.000Z",
  context: { workspaceId, flowId: definition.id, inputs: { auth: "<redacted>" }, environmentId: null, initiator: "human", confirmEffects: true },
  steps: definition.steps.slice(0, 2).map((step) => ({ stepId: step.id, status: "succeeded", durationMs: 400, error: null,
    attempts: [], output: { status: 200, body: { data: { jobId: "123", phase: "pending", "version.1": { id: "v1" }, "state}code": 7 }, token: { neverSuggest: "masked" } } } })),
});

const waitSample = new URLSearchParams(location.search).get("waitSample");
if (waitSample === "exhausted" || waitSample === "ready") {
  const succeeded = waitSample === "ready";
  const wait: FlowStep = { id: "wait", name: "Wait", kind: "waitUntil", next: null, timeoutMs: 10000,
    intervalMs: 1000, maxAttempts: 2, intervalStrategy: "fixed", probeErrorPolicy: "failImmediately",
    probe: { capability: "api", resourceId: "status", connectionId: null, arguments: {} },
    successWhen: { left: { $ref: "/probe/body/state" }, op: "eq", right: "ready" } };
  const downstream: FlowStep = { id: "verify", name: "核对结果", kind: "condition", next: null, timeoutMs: 1000,
    predicate: { left: { $ref: "/steps/wait/attempts" }, op: "eq", right: 2 }, ifTrue: "$end", ifFalse: "$end" };
  const flow: FlowDefinition = { id: "wait-sources", name: "检查结果来源", revision: 1, workspaceId, inputs: [], steps: [wait, downstream] };
  const attempts = [1, 2].map((number) => ({ number, input: {}, error: null, durationMs: 10,
    output: { body: { state: succeeded && number === 2 ? "ready" : "pending", checkId: number } } }));
  const last = attempts[1].output;
  const error = succeeded ? null : "FLOW_MAX_ATTEMPTS";
  seedFlowDefinition(flow);
  seedFlowRecording({
    id: "wait-run", flowId: flow.id, workspaceId, definition: flow, resources: {}, status: succeeded ? "succeeded" : "failed", error,
    startedAt: "2026-09-30T10:00:00.000Z", finishedAt: "2026-09-30T10:00:01.020Z",
    context: { workspaceId, flowId: flow.id, inputs: {}, environmentId: null, initiator: "human", confirmEffects: true },
    steps: [
      { stepId: wait.id, status: succeeded ? "succeeded" : "failed", attempts, durationMs: 1020, error,
        output: succeeded ? { result: last, attempts: 2, elapsedMs: 1020 } : last },
      { stepId: downstream.id, status: succeeded ? "succeeded" : "pending", attempts: [], durationMs: 0, error: null,
        output: succeeded ? { matched: true } : null },
    ],
  });
}
