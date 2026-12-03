import type { FlowDefinition, FlowStep } from "@unfour/command-client";
import { seedFlowDefinition, seedFlowRecording } from "../../../../packages/command-client/src/tauri/browser-mocks/flow";
import { mockWorkspace } from "../../../../packages/command-client/src/tauri/browser-mocks/state";

const workspaceId = mockWorkspace.id;
function api(id: string, name: string, args: Record<string, unknown> = {}): FlowStep {
  return { id, name, kind: "action", timeoutMs: 60000, next: null,
    action: { capability: "api", resourceId: "status", connectionId: null, arguments: args } };
}
const definition: FlowDefinition = {
  id: "variable-sources", name: "任务来源", workspaceId, revision: 2, inputs: [],
  steps: [api("submit", "提交任务"), api("fetch", "查询任务", { url: "https://example.test/jobs/${/steps/submit/body/data/jobId}" }),
    { id: "verify", name: "核对结果", kind: "condition", timeoutMs: 1000, next: null, ifTrue: "$end", ifFalse: "$end",
      predicate: { left: { $ref: "/steps/submit/status" }, op: "eq", right: 200 } }],
};
seedFlowDefinition(definition);
seedFlowRecording({
  id: "source-run", flowId: definition.id, workspaceId, definition, resources: {}, status: "succeeded", error: null,
  startedAt: "2026-09-30T10:00:00.000Z", finishedAt: "2026-09-30T10:00:01.000Z",
  context: { workspaceId, flowId: definition.id, inputs: {}, environmentId: null, initiator: "human", confirmEffects: true },
  steps: definition.steps.slice(0, 2).map((step) => ({ stepId: step.id, status: "succeeded", durationMs: 400, error: null,
    attempts: [], output: { status: 200, body: { data: { jobId: "123", phase: "pending", "version.1": { id: "v1" }, "state}code": 7 }, token: { neverSuggest: "masked" } } } })),
});
