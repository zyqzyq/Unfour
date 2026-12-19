import type { FlowRun, FlowStep, FlowStepRun } from "@unfour/command-client";
import type { TFunction } from "@unfour/ui";
import { recordedValueAt } from "./recordedValues";
import { flowDisplayStatus } from "./runStatus";

type ConditionStep = Extract<FlowStep, { kind: "condition" }>;

// Only branch steps record the engine's decision. Actions (including Redis)
// and probe responses can have their own, unrelated "matched" field.
function recordedMatch(step: FlowStepRun | undefined) {
  if (step?.status !== "succeeded" || step.error) return;
  const attempt = step.attempts[step.attempts.length - 1];
  if (attempt?.error) return;
  // Older records may have only the attempt output. Never re-evaluate operands
  // or infer the result from a target, since both branches can lead to End.
  const matched = recordedValueAt(step.output ?? attempt?.output, ["matched"]);
  if (typeof matched === "boolean") return matched;
}

export function runConditions(run: FlowRun) {
  const steps = new Map(run.steps.map((step) => [step.stepId, step]));
  return run.definition.steps.filter((definition): definition is ConditionStep => definition.kind === "condition")
    .map((definition) => {
      const step = steps.get(definition.id);
      return { definition, step, matched: recordedMatch(step) };
    });
}

export type RunCondition = ReturnType<typeof runConditions>[number];

export function recordedStepName(run: FlowRun, step: FlowStep) {
  if (!step.name.trim()) return step.id;
  const duplicate = run.definition.steps.some((other) => other.id !== step.id && other.name === step.name);
  return duplicate ? `${step.name} · ${step.id}` : step.name;
}

function conditionResult(run: FlowRun, { step, matched }: RunCondition, t: TFunction) {
  if (!step || step.status === "succeeded") return summarizeMatches([matched ?? null], false, t);
  if (step.status === "pending" && run.status !== "running") return t("flow.results.notRun");
  return t("flow.results.status", { status: t(`flow.status.${flowDisplayStatus(step)}`) });
}

export function conditionRoute(run: FlowRun, condition: RunCondition, t: TFunction) {
  const result = conditionResult(run, condition, t);
  const { definition, matched } = condition;
  if (matched === undefined) return result;
  const target = matched ? definition.ifTrue : definition.ifFalse;
  if (target === "$end") return `${result} → ${t("flow.canvas.end")}`;
  const next = run.definition.steps.find((step) => step.id === target);
  if (!next) return `${result} → ${t("flow.results.unknownTarget")}`;
  // A selected branch need not have started (e.g. cancellation between steps).
  const record = run.steps.find((step) => step.stepId === target);
  const suffix = !record ? t("flow.noRecordedValue")
    : record.status === "pending" && run.status !== "running" ? t("flow.results.notReached")
    : t(`flow.status.${flowDisplayStatus(record)}`);
  return `${result} → ${recordedStepName(run, next)} · ${suffix}`;
}

// The lightweight recent-run query omits operands, targets and step statuses.
// Distinguish an unavailable snapshot from one with no branch conditions.
export function summarizeMatches(matches: (boolean | null)[] | null, otherChecks: boolean, t: TFunction) {
  if (!matches) return t("flow.results.unknown");
  if (!matches.length) return t(otherChecks ? "flow.results.noBranch" : "flow.results.none");
  if (matches.length === 1) {
    if (typeof matches[0] !== "boolean") return t("flow.results.unknown");
    return t(matches[0] ? "flow.results.met" : "flow.results.unmet");
  }
  const met = matches.filter((matched) => matched === true).length;
  const unmet = matches.filter((matched) => matched === false).length;
  return t("flow.results.counts", { met, unmet, other: matches.length - met - unmet });
}

export function runConditionSummary(run: FlowRun, t: TFunction) {
  const conditions = runConditions(run);
  if (conditions.length === 1) return conditionResult(run, conditions[0], t);
  const steps = run.definition.steps;
  const otherChecks = steps.some((step) => step.kind === "poll" || step.kind === "waitUntil"
    || (step.kind === "action" && step.action.capability === "redis"));
  return summarizeMatches(steps.length ? conditions.map(({ matched }) => matched ?? null) : null, otherChecks, t);
}
