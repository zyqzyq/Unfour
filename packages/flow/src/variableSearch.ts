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

function recordedSample(root: Variable, outputs: Map<string, FlowStepRun>, stepId: string) {
  const [scope, id] = root.path;
  if (scope === "steps" && root.path.length === 2) return outputs.get(id)?.output;
  if (scope === "probe" && root.path.length === 1) {
    const attempts = outputs.get(stepId)?.attempts;
    return attempts?.[attempts.length - 1]?.output;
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

function matchingRecording(definition: FlowDefinition, run?: FlowRun) {
  return run?.flowId === definition.id && run.workspaceId === definition.workspaceId && run.definition.revision === definition.revision ? run : undefined;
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

export function searchableVariables(variables: Variable[], definition: FlowDefinition, stepId: string, run?: FlowRun, manualSecrets: string[] = []) {
  const recording = matchingRecording(definition, run);
  const secretKeys = new Set([...manualSecrets, ...definition.inputs.filter((input) => input.secret).map((input) => input.name), ...(recording?.context.secretInputNames ?? [])].map((name) => name.toLowerCase()));
  const masked = (key: string) => sensitiveKey(key) || secretKeys.has(key.toLowerCase());
  const byPointer = configuredFields(variables, definition, stepId, masked);
  const outputs = new Map(recording?.steps.map((step) => [step.stepId, step]));
  const inputs = new Map(definition.inputs.map((input) => [input.name, input]));
  for (const root of variables) {
    const [scope, name] = root.path;
    if (scope === "inputs" && !masked(name)) {
      addRecordedFields(byPointer, root, inputs.get(name)?.default, masked);
      addRecordedFields(byPointer, root, recording?.context.inputs[name], masked);
    } else {
      addRecordedFields(byPointer, root, recordedSample(root, outputs, stepId), masked);
    }
  }
  return [...byPointer.values()];
}
