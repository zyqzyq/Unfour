import type { FlowAction, FlowDefinition, FlowRun, FlowStep, FlowStepRun } from "@unfour/command-client";
import { expect, it } from "vitest";
import { searchableVariables } from "./variableSearch";
import { variableReference, variablesFor } from "./variables";

const api: FlowAction = { capability: "api", resourceId: "request", connectionId: null, arguments: {} };
const wait: FlowStep = {
  id: "wait", name: "Wait", kind: "waitUntil", next: null, timeoutMs: 10000, intervalMs: 1000, maxAttempts: 2,
  probe: api, successWhen: { left: { $ref: "/probe/body/state" }, op: "eq", right: "ready" },
  intervalStrategy: "fixed", probeErrorPolicy: "failImmediately",
};

function recording(steps: FlowStep[], records: FlowStepRun[]): FlowRun {
  const definition: FlowDefinition = { id: "flow", workspaceId: "ws", name: "Flow", revision: 1, steps, inputs: [] };
  return {
    id: "run", workspaceId: "ws", flowId: "flow", definition, steps: records, resources: {},
    startedAt: "", finishedAt: "", error: null, status: "succeeded",
    context: { workspaceId: "ws", flowId: "flow", inputs: {}, environmentId: null, initiator: "human", confirmEffects: true },
  };
}

function fields(run: FlowRun, steps = run.definition.steps, probe?: FlowStep, savedDefinition?: FlowDefinition) {
  const variables = variablesFor([], probe ? [] : steps, probe);
  return searchableVariables(variables, { ...run.definition, steps }, probe?.id ?? "downstream", { run, savedDefinition })
    .map((item) => variableReference(item.path).$ref);
}

it("uses exhausted Wait Until responses only inside the probe and samples the wrapped output on success", () => {
  const output = { body: { state: "pending", checkId: 1 } };
  const attempts = [1, 2].map((number) => ({ number, input: {}, output, durationMs: 1, error: null }));
  const record: FlowStepRun = { stepId: wait.id, status: "failed", output, error: "FLOW_MAX_ATTEMPTS", durationMs: 1002, attempts };
  const failed = recording([wait], [record]);
  failed.status = "failed";
  expect(fields(failed)).not.toContain("/steps/wait/body/state");
  expect(fields(failed)).not.toContain("/steps/wait/result/body/state");
  expect(fields(failed, [wait], wait)).toContain("/probe/body/checkId");

  const ready = { body: { state: "ready", checkId: 2 } };
  const succeeded = recording([wait], [{ ...record, status: "succeeded", error: null,
    attempts: [attempts[0], { ...attempts[1], output: ready }], output: { result: ready, attempts: 2, elapsedMs: 1002 } }]);
  expect(fields(succeeded)).toContain("/steps/wait/result/body/state");
  expect(fields(succeeded)).not.toContain("/steps/wait/body/state");
});

it("uses the latest valid probe response across failed or unfinished checks, until the probe config changes", () => {
  const outputs = [{ old: 1 }, { latest: 2 }, { diagnostics: 3 }, null];
  const run = recording([wait], [{ stepId: wait.id, status: "running", durationMs: 2000, error: null,
    attempts: outputs.map((output, i) => ({ number: i + 1, output, input: {}, error: i === 2 ? "HTTP_503" : null, durationMs: 0 })) }]);
  const probe = fields(run, [wait], wait);
  expect(probe).toContain("/probe/latest");
  expect(probe).not.toContain("/probe/diagnostics");
  expect(probe).not.toContain("/probe/old");
  const draft = { ...wait, probe: { ...api, resourceId: "another-request" } };
  expect(fields(run, [draft], draft)).not.toContain("/probe/latest");
});

it("keeps recorded probe fields after a Wait Until condition edit until the request changes", () => {
  const source: FlowStep = { ...wait, successWhen: { left: { $ref: "/probe/status" }, op: "eq", right: 200 } };
  const response = { status: 200, body: { data: { jobId: 7 } } };
  const run = recording([source], [{
    stepId: source.id, status: "succeeded", error: null, durationMs: 1,
    attempts: [{ number: 1, input: {}, output: response, error: null, durationMs: 1 }],
    output: { result: response, attempts: 1, elapsedMs: 1 },
  }]);
  const sample = "/probe/body/data/jobId";
  expect(fields(run, [source], source)).toContain(sample);

  const edited = { ...source, successWhen: { ...source.successWhen, right: 202 } };
  expect(fields(run, [edited], edited)).toContain(sample);
  expect(fields(run, [edited])).not.toContain("/steps/wait/result/body/data/jobId");

  const changedRequest = { ...edited, probe: { ...edited.probe, resourceId: "another-request" } };
  expect(fields(run, [changedRequest], changedRequest)).not.toContain(sample);
});

it("reuses individual samples only for matching execution configs, including resource, connection and arguments", () => {
  const source = { id: "api", kind: "action" as const, name: "Fetch", next: null, timeoutMs: 1000,
    action: { ...api, arguments: { url: "/job", headers: [{ name: "X-Mode", value: "one" }] } } };
  const other = { ...source, id: "other" };
  const run = recording([source, other], [source, other].map(({ id }) => ({
    stepId: id, status: "succeeded", output: { body: { data: { jobId: 1 } } }, attempts: [], error: null, durationMs: 1,
  })));
  const sample = "/steps/api/body/data/jobId";
  for (const action of [
    { ...api, capability: "database" as const, arguments: { sql: "SELECT 1" } },
    { ...source.action, resourceId: "other-request" }, { ...source.action, connectionId: "connection" },
    { ...source.action, arguments: { ...source.action.arguments, headers: [{ name: "X-Mode", value: "two" }] } },
  ]) {
    const options = fields(run, [{ ...source, action }, other]);
    expect(options).not.toContain(sample);
    expect(options).toContain("/steps/other/body/data/jobId");
    if (action.capability === "database") expect(options).toContain("/steps/api/rows");
  }
  const renamed = { ...source, name: "Renamed", next: "$end", action: { ...api,
    arguments: { headers: [{ value: "one", name: "X-Mode" }], url: "/job" } } };
  expect(fields(run, [renamed])).toContain(sample);
});

it("excludes the engine's omitted-output marker for an otherwise successful action", () => {
  const source: FlowStep = { id: "api", name: "Fetch", kind: "action", action: api, next: null, timeoutMs: 1000 };
  const run = recording([source], [{ stepId: source.id, status: "succeeded", error: null, attempts: [], durationMs: 1,
    output: { outputOmitted: true, reason: "FLOW_OUTPUT_TOO_LARGE" } }]);
  expect(fields(run)).not.toContain("/steps/api/outputOmitted");
});

it("compares a masked credential reference using only the saved definition of the recorded revision", () => {
  const withAuthorization = (value: string): FlowStep => ({
    id: "fetch", kind: "action", name: "Fetch", next: null, timeoutMs: 1000,
    action: { ...api, arguments: { headersPatch: [{ key: "Authorization", value, enabled: true }] } },
  });
  const source = withAuthorization("Bearer ${/inputs/auth}");
  const run = recording([withAuthorization("<redacted>")], [{
    stepId: source.id, status: "succeeded", output: { body: { jobId: 7 } }, attempts: [], error: null, durationMs: 1,
  }]);
  const saved = { ...run.definition, steps: [source] };
  const renamed = [{ ...source, name: "Renamed" }];
  const sample = "/steps/fetch/body/jobId";
  expect(fields(run, renamed, undefined, saved)).toContain(sample);
  expect(fields(run, [withAuthorization("Bearer ${/inputs/backup}")], undefined, saved)).not.toContain(sample);
  for (const other of [undefined, { ...saved, workspaceId: "other" }, { ...saved, id: "other" }, { ...saved, revision: 2 }]) {
    expect(fields(run, renamed, undefined, other)).not.toContain(sample);
  }
  const missingSource = { ...run, definition: { ...run.definition, steps: [] } };
  expect(fields(missingSource, renamed, undefined, saved)).not.toContain(sample);
});
