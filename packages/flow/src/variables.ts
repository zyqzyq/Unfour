import type { FlowInputDefinition, FlowStep } from "@unfour/command-client";

export type Variable = { label: string; path: string[] };
export const variableReference = (path: string[]) => ({ $ref: "/" + path.map((part) => part.replace(/~/g, "~0").replace(/\//g, "~1")).join("/") });
// Flow text interpolation ends at the first closing brace. JSON $ref values
// and workspace environment templates use different grammars.
export function supportsTextPointer(pointer: string) {
  return pointer.startsWith("/environment/") || !pointer.includes("}");
}
export function variablesFor(inputs: FlowInputDefinition[], before: FlowStep[], probe?: FlowStep): Variable[] {
  const names = new Map<string, number>();
  for (const step of before) names.set(step.name, (names.get(step.name) ?? 0) + 1);
  const outputFields = (step: FlowStep): string[] => {
    if (step.kind === "waitUntil") return ["result", "attempts", "elapsedMs"];
    if (step.kind === "poll") return outputFields({ ...step, kind: "action", action: step.probe });
    if (step.kind === "condition") return ["matched"];
    if (step.kind === "wait") return ["waitedMs"];
    if (step.action.capability === "redis") return ["exists", "keyType", "pttlMs", "matched"];
    return step.action.capability === "api" ? ["status", "headers", "body", "durationMs"] : step.action.capability === "database" ? ["columns", "rows", "affectedRows", "durationMs"] : ["runId", "status", "log"];
  };
  const outputPaths = (step: FlowStep): string[][] => [[], ...outputFields(step).map((field) => [field]),
    ...(step.kind === "waitUntil" ? outputFields({ ...step, kind: "action", action: step.probe }).map((field) => ["result", field]) : []),
  ];
  return [
    ...inputs.map((input) => ({ label: input.name, path: ["inputs", input.name] })),
    ...before.flatMap((step) => {
      const label = names.get(step.name) === 1 ? step.name : `${step.name} (${step.id})`;
      return outputPaths(step).map((suffix) => ({ label: [label, ...suffix].join(" › "), path: ["steps", step.id, ...suffix] }));
    }),
    ...(probe && (probe.kind === "poll" || probe.kind === "waitUntil") ? outputPaths({ ...probe, kind: "action", action: probe.probe }).map((suffix) => ({ label: [probe.name, ...suffix].join(" › "), path: ["probe", ...suffix] })) : []),
  ];
}

export function pointerPath(pointer: string) {
  return pointer.slice(1).split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
}

export function resolveVariable(variables: Variable[], pointer: string): Variable | undefined {
  const path = pointerPath(pointer);
  const root = variables.find((item) => item.path.length === (path[0] === "probe" ? 1 : 2)
    && item.path.every((part, i) => part === path[i]));
  if (!root) return;
  return { path, label: [root.label, ...path.slice(root.path.length)].join(" › ") };
}
