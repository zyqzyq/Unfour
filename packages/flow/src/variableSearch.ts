import type { FlowDefinition, FlowRun, FlowStep, FlowStepRun } from "@unfour/command-client";
import { sensitiveKey } from "./model";
import { referencesIn } from "./referenceGraph";
import { resolveVariable, variableReference, type Variable } from "./variables";

function expressions(step: FlowStep) {
  switch (step.kind) {
    case "action": return step.action.arguments;
    case "condition": return step.predicate;
    case "poll": return [step.probe.arguments, step.predicate];
    case "waitUntil": return [step.probe.arguments, step.successWhen, step.failureWhen];
    case "wait": return null;
  }
}

function succeededOutput(step?: FlowStepRun) {
  // A failed step can retain a diagnostic payload. An oversized result has only a history marker.
  if (step?.status !== "succeeded") return;
  const output = step.output;
  if (output && typeof output === "object" && "outputOmitted" in output && output.outputOmitted === true) return;
  return output;
}

type MatchingStepRuns = { steps: Map<string, FlowStepRun>; probe?: FlowStepRun };

function recordedSample(root: Variable, matches: MatchingStepRuns) {
  const [scope, id] = root.path;
  if (scope === "steps" && root.path.length === 2) return succeededOutput(matches.steps.get(id));
  if (scope === "probe" && root.path.length === 1) {
    const attempts = matches.probe?.attempts ?? [];
    for (let i = attempts.length - 1; i >= 0; i--) {
      const attempt = attempts[i];
      if (!attempt.error && attempt.output != null) return attempt.output;
    }
  }
}

// Index field names only. Never descend through a masked field or serialize
// its value. A sample budget bounds traversal of large responses and arrays.
function addRecordedFields(index: Map<string, Variable>, root: Variable, sample: unknown, masked: (key: string) => boolean) {
  let budget = 160;
  function visit(value: unknown, path: string[], depth: number) {
    if (!value || typeof value !== "object" || depth >= 8) return;
    for (const key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
      if (--budget < 0) return;
      const next = [...path, key];
      const pointer = variableReference(next).$ref;
      if (!index.has(pointer)) index.set(pointer, { path: next, label: [root.label, ...next.slice(root.path.length)].join(" › ") });
      if (!masked(key)) visit((value as Record<string, unknown>)[key], next, depth + 1);
    }
  }
  visit(sample, root.path, 0);
}

function sameRevision(a: FlowDefinition, b: FlowDefinition) {
  return a.workspaceId === b.workspaceId && a.id === b.id && a.revision === b.revision;
}

function matchingRecording(definition: FlowDefinition, run?: FlowRun) {
  return run?.flowId === definition.id && run.workspaceId === definition.workspaceId && sameRevision(definition, run.definition) ? run : undefined;
}

function executionConfig({ name: _name, next: _next, ...step }: FlowStep) {
  if (step.kind === "condition") return { kind: step.kind, predicate: step.predicate, timeoutMs: step.timeoutMs };
  return step;
}

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
  const entries = Object.entries(left);
  return entries.length === Object.keys(right).length && entries.every(([key, value]) =>
    Object.prototype.hasOwnProperty.call(right, key) && sameJson(value, (right as Record<string, unknown>)[key]));
}

function matchingStepRuns(definition: FlowDefinition, stepId: string, run?: FlowRun, savedDefinition?: FlowDefinition) {
  const matches: MatchingStepRuns = { steps: new Map() };
  if (!run) return matches;
  const snapshot = new Map(run.definition.steps.map((step) => [step.id, step]));
  // History masks some configuration, including credential references and Redis
  // operands. The saved definition of that exact revision retains their identities.
  const savedSteps = savedDefinition && sameRevision(savedDefinition, run.definition)
    ? new Map(savedDefinition.steps.map((step) => [step.id, step]))
    : undefined;
  const records = new Map(run.steps.map((step) => [step.stepId, step]));
  for (const step of definition.steps) {
    const recordedStep = snapshot.get(step.id);
    const record = records.get(step.id);
    if (!record || !recordedStep) continue;
    const source = savedSteps?.get(step.id) ?? recordedStep;
    if (sameJson(executionConfig(step), executionConfig(source))) matches.steps.set(step.id, record);
    if (step.id === stepId && "probe" in step && "probe" in source && sameJson(step.probe, source.probe)) {
      matches.probe = record;
    }
  }
  return matches;
}

function configuredFields(variables: Variable[], definition: FlowDefinition, stepId: string, masked: (key: string) => boolean) {
  const visible = (item: Variable) => !item.path.slice(item.path[0] === "steps" ? 2 : 1, -1).some(masked);
  const byPointer = new Map(variables.filter(visible).map((item) => [variableReference(item.path).$ref, item]));
  for (const step of definition.steps) {
    for (const pointer of referencesIn(expressions(step), true)) {
      if (byPointer.has(pointer) || (pointer.startsWith("/probe/") && step.id !== stepId)) continue;
      const item = resolveVariable(variables, pointer);
      if (item && visible(item)) byPointer.set(pointer, item);
    }
  }
  return byPointer;
}

export function searchableVariables(
  variables: Variable[], definition: FlowDefinition, stepId: string,
  { run, savedDefinition, manualSecrets = [] }: { run?: FlowRun; savedDefinition?: FlowDefinition; manualSecrets?: string[] } = {},
) {
  const recording = matchingRecording(definition, run);
  const secretKeys = new Set([...manualSecrets, ...definition.inputs.filter((input) => input.secret).map((input) => input.name), ...(recording?.context.secretInputNames ?? [])].map((name) => name.toLowerCase()));
  const masked = (key: string) => sensitiveKey(key) || secretKeys.has(key.toLowerCase());
  const byPointer = configuredFields(variables, definition, stepId, masked);
  const matches = matchingStepRuns(definition, stepId, recording, savedDefinition);
  const inputs = new Map(definition.inputs.map((input) => [input.name, input]));
  for (const root of variables) {
    const [scope, name] = root.path;
    if (scope === "inputs" && !masked(name)) {
      addRecordedFields(byPointer, root, inputs.get(name)?.default, masked);
      addRecordedFields(byPointer, root, recording?.context.inputs[name], masked);
    } else {
      addRecordedFields(byPointer, root, recordedSample(root, matches), masked);
    }
  }
  return [...byPointer.values()];
}
