import { expect, it } from "vitest";
import { variableReference, variablesFor } from "./variables";
import { newStep } from "./model";
import type { FlowDefinition, FlowRun } from "@unfour/command-client";
import { searchableVariables } from "./variableSearch";

it("encodes each pointer segment without losing slash, tilde, empty keys or array indices", () => {
  expect(variableReference(["inputs", "a/b~c"])).toEqual({ $ref: "/inputs/a~1b~0c" });
  expect(variableReference(["steps", "db", "rows", "0", ""])).toEqual({ $ref: "/steps/db/rows/0/" });
});

it("distinguishes identically named API steps and suggests public JSON keys without indexing values", () => {
  const steps = ["submit", "fetch"].map((id) => ({ ...newStep("api", "API"), id }));
  const definition: FlowDefinition = {
    id: "flow", workspaceId: "ws", name: "Flow", revision: 1, steps, inputs: [
      { name: "job", type: "json", required: false, secret: false, default: { data: { id: "value-only", token: { restricted: true } } } },
      { name: "internal", type: "json", required: false, secret: true },
      { name: "apiKey", type: "json", required: false, secret: false },
      { name: "custom", type: "json", required: false, secret: false },
    ],
  };
  const run: FlowRun = {
    id: "run", workspaceId: "ws", flowId: "flow", definition, steps: [], resources: {}, startedAt: "", finishedAt: "", error: null, status: "succeeded",
    context: { workspaceId: "ws", flowId: "flow", inputs: { job: { "a/b": 3 }, internal: { restricted: true }, apiKey: { restricted: true }, custom: { restricted: true } },
      secretInputNames: ["custom"], initiator: "human", confirmEffects: true },
  };
  const variables = variablesFor(definition.inputs, steps);
  const choices = searchableVariables(variables, definition, "next", { run });
  const labels = choices.map((choice) => choice.label);
  expect(labels).toEqual(expect.arrayContaining(["API (submit) › status", "API (fetch) › status", "job › data › id", "job › a/b"]));
  expect(labels.join(" ")).not.toMatch(/restricted|value-only/);
  expect(choices.find((choice) => choice.label === "job › a/b")?.path).toEqual(["inputs", "job", "a/b"]);
  expect(searchableVariables(variables, { ...definition, revision: 2 }, "next", { run }).map((item) => item.label)).not.toContain("job › a/b");
});
it("offers inputs and previous outputs with the engine's distinct Poll and Wait Until shapes", () => {
  const before = ["api", "database", "ssh", "waitUntil", "poll", "condition", "wait"].map((kind) => ({ ...newStep(kind, kind), id: kind }));
  const options = variablesFor([{ name: "x", type: "string", secret: false, required: true }], before);
  const refs = options.map((option) => variableReference(option.path).$ref);
  expect(refs).toContain("/inputs/x");
  expect(refs).toContain("/steps/waitUntil/result");
  expect(refs).toContain("/steps/poll/body");
  expect(refs).not.toContain("/steps/poll/result");
  expect(refs).toContain("/steps/database/affectedRows");
  expect(refs).not.toContain("/probe/body");
  expect(variablesFor([], [], before[3]).map((option) => variableReference(option.path).$ref)).toContain("/probe/body");
});

it("hides configured, default and recorded descendants of current manual secrets", () => {
  const definition: FlowDefinition = {
    id: "flow", workspaceId: "ws", name: "Flow", revision: 1,
    inputs: [{ name: "deploy", type: "json", required: false, secret: false, default: { defaultField: 1 } }],
    steps: [{ id: "condition", name: "check", kind: "condition", timeoutMs: 1000, next: null, ifTrue: "$end", ifFalse: "$end",
      predicate: { left: { $ref: "/inputs/deploy/configuredField" }, op: "eq", right: 1 } }],
  };
  const run: FlowRun = {
    id: "run", workspaceId: "ws", flowId: definition.id, definition, steps: [], resources: {}, startedAt: "", finishedAt: "", error: null, status: "succeeded",
    context: { workspaceId: "ws", flowId: definition.id, inputs: { deploy: { recordedField: 1 } }, initiator: "human", confirmEffects: true },
  };
  const variables = variablesFor(definition.inputs, []);
  expect(searchableVariables(variables, definition, "condition", { run }).map((item) => item.label)).toEqual([
    "deploy", "deploy › configuredField", "deploy › defaultField", "deploy › recordedField",
  ]);
  for (const recording of [run, undefined]) {
    expect(searchableVariables(variables, definition, "condition", { run: recording, manualSecrets: ["deploy"] })).toEqual(variables);
  }
});
