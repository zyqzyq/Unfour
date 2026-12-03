// Adapts the deployment probe from flow-control-authoring.spec.ts for hands-on review.
// This entry runs in its own browser document and uses the normal editor and mock commands.
import type { ApiSavedRequest, FlowRun } from "@unfour/command-client";
import { seedFlowRecording } from "../../../../packages/command-client/src/tauri/browser-mocks/flow";
import { firstOrCreateMockCollectionId, getMockLayout, mockStore, mockWorkspace } from "../../../../packages/command-client/src/tauri/browser-mocks/state";

const workspaceId = mockWorkspace.id;
const flowId = "deployment-readiness";
const startedAt = "2026-09-27T10:00:00.000Z";
const endpoint = "https://example.test/deployments/checkout/status";
const request: ApiSavedRequest = {
  id: "status", name: "部署状态", workspaceId, collectionId: firstOrCreateMockCollectionId(workspaceId),
  parentFolderId: null, sortOrder: 0, method: "GET", url: endpoint, headersJson: "[]",
  queryJson: "[]", body: null, bodyKind: "none", settingsJson: "{}", preRequestScript: null,
  postResponseScript: null, scriptSchemaVersion: 1, createdAt: startedAt, updatedAt: startedAt,
  deletedAt: null, revision: 1, syncStatus: "local", remoteId: null,
};
const output = {
  status: 200, body: { status: "failed", reason: "Readiness probe timed out", readyReplicas: 0, desiredReplicas: 2 },
};
const matched = { matched: false };
const probe = { capability: "api" as const, resourceId: request.id, connectionId: null, arguments: { url: endpoint } };
const run: FlowRun = {
  id: "readiness-run-03", workspaceId, flowId, startedAt, finishedAt: "2026-09-27T10:00:01.248Z",
  status: "failed", error: "FLOW_FAILURE_CONDITION",
  context: { workspaceId, flowId, environmentId: null, inputs: { ready: false }, initiator: "human", confirmEffects: true },
  resources: { verify: { request } },
  definition: {
    id: flowId, workspaceId, name: "发布就绪检查", revision: 3,
    inputs: [{ name: "ready", type: "boolean", required: true, secret: false, default: false }],
    steps: [
      { id: "gate", name: "服务已就绪？", kind: "condition", timeoutMs: 1000, next: null,
        predicate: { left: { $ref: "/inputs/ready" }, op: "eq", right: true }, ifTrue: "settle", ifFalse: "verify" },
      { id: "settle", name: "等待流量稳定", kind: "wait", durationMs: 5000, timeoutMs: 6000, next: "join" },
      { id: "verify", name: "等待服务就绪", kind: "waitUntil", timeoutMs: 60000, next: "join", intervalMs: 1000,
        maxAttempts: 5, probeErrorPolicy: "failImmediately", intervalStrategy: "fixed", probe,
        successWhen: { left: { $ref: "/probe/body/status" }, op: "eq", right: "ready" },
        failureWhen: { left: { $ref: "/probe/body/status" }, op: "eq", right: "failed" } },
      { id: "join", name: "等待发布窗口", kind: "wait", durationMs: 10000, timeoutMs: 15000, next: null },
    ],
  },
  steps: [
    { stepId: "gate", status: "succeeded", startedAt, durationMs: 0, output: matched, error: null,
      attempts: [{ number: 1, input: { left: false, op: "eq", right: true }, output: matched, error: null, durationMs: 0 }] },
    { stepId: "settle", status: "skipped", durationMs: 0, error: null, attempts: [] },
    { stepId: "verify", status: "failed", startedAt, durationMs: 1248, error: "FLOW_FAILURE_CONDITION", output,
      attempts: [
        { number: 1, input: probe.arguments, output: { status: 200, body: { status: "starting" } }, durationMs: 119, error: null },
        { number: 2, input: probe.arguments, output, durationMs: 129, error: null },
      ] },
    { stepId: "join", status: "pending", durationMs: 0, error: null, attempts: [] },
  ],
};

mockStore.savedRequests.push(request);
seedFlowRecording(run);
getMockLayout(workspaceId).activeTabId = "flow-main";
for (const [key, value] of [["unfour.locale", "zh-CN"], ["unfour.theme", "light"]]) {
  if (!localStorage.getItem(key)) localStorage.setItem(key, value);
}
void import("../../src/main");
