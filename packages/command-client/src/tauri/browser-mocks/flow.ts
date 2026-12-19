import type { FlowDefinition, FlowRun, FlowRunSummary, RecentFlowRun } from "../../types/flow";
import { UNHANDLED, type MockResult } from "./types";

// The browser supports authoring and reading fixtures. Execution requires Rust.
const definitions = new Map<string, FlowDefinition>();
const deleted = new Set<string>();
const recordings = new Map<string, FlowRun>();
const conflict = () => ({ code: "FLOW_REVISION_CONFLICT", message: "FLOW_REVISION_CONFLICT" });

// The opt-in preview can add runs independently of the editable definition.
export function seedFlowDefinition(definition: FlowDefinition) {
  definitions.set(definition.id, structuredClone(definition));
}

export function seedFlowRecording(run: FlowRun) {
  recordings.set(run.id, structuredClone(run));
}

function listRecordings(workspaceId: string, flowId: unknown): FlowRunSummary[] {
  return [...recordings.values()]
    .filter((run) => run.workspaceId === workspaceId && run.flowId === flowId)
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
    .map(({ id, flowId, status, startedAt, finishedAt }) => ({ id, flowId, status, startedAt, finishedAt }));
}

function matchesRecording(run: FlowRun) {
  return run.definition.id === run.flowId && run.definition.workspaceId === run.workspaceId
    && run.context.flowId === run.flowId && run.context.workspaceId === run.workspaceId;
}

function recentRecordings(workspaceId: string): RecentFlowRun[] {
  const runs = [...recordings.values()]
    .filter(run => run.workspaceId === workspaceId && !deleted.has(run.flowId)
      && definitions.get(run.flowId)?.workspaceId === workspaceId)
    .sort((a, b) => {
      const left = a.startedAt === b.startedAt ? a.id : a.startedAt;
      const right = a.startedAt === b.startedAt ? b.id : b.startedAt;
      return left === right ? 0 : left > right ? -1 : 1;
    });
  const seen = new Set<string>();
  const result: RecentFlowRun[] = [];
  for (const run of runs) {
    if (seen.size === 3) break;
    if (seen.has(run.flowId)) continue;
    seen.add(run.flowId);
    if (!matchesRecording(run)) continue;
    const { id, flowId, status, startedAt, finishedAt, definition } = run;
    const records = new Map(run.steps.map(step => [step.stepId, step]));
    const conditions = definition.steps.filter(step => step.kind === "condition").map(step => {
      const record = records.get(step.id);
      if (record?.status !== "succeeded" || record.error) return null;
      const last = record.attempts[record.attempts.length - 1];
      if (last?.error) return null;
      const output = record.output ?? last?.output;
      if (!output || typeof output !== "object" || !("matched" in output)) return null;
      return typeof output.matched === "boolean" ? output.matched : null;
    });
    result.push({
      id, flowId, status, startedAt, finishedAt,
      ...(status === "failed" && run.error === "FLOW_OUTCOME_UNCERTAIN" && { outcomeUncertain: true }),
      definitionRevision: definition.revision,
      conditions: definition.steps.length ? conditions : null,
      otherChecks: definition.steps.some(step => step.kind === "poll" || step.kind === "waitUntil"
        || (step.kind === "action" && step.action.capability === "redis")),
    });
  }
  return result;
}

function getRecording(workspaceId: string, runId: string) {
  const run = recordings.get(runId);
  if (run?.workspaceId !== workspaceId || !matchesRecording(run)) throw { code: "NOT_FOUND", message: "flow run" };
  return structuredClone(run);
}

function atRevision(id: string, workspace: string, revision: unknown) {
  const current = definitions.get(id);
  if (!current || current.workspaceId !== workspace || deleted.has(id) || current.revision !== revision)
    throw conflict();
  return current;
}

function saveDefinition(input: FlowDefinition) {
  if (input.id) {
    atRevision(input.id, input.workspaceId, input.revision);
    input.revision += 1;
  } else {
    input.id = crypto.randomUUID();
    input.revision = 1;
  }
  definitions.set(input.id, input);
  return structuredClone(input);
}

function getDefinition(workspace: string, id: string) {
  const current = definitions.get(id);
  if (!current || current.workspaceId !== workspace || deleted.has(id))
    throw { code: "NOT_FOUND", message: "flow" };
  return structuredClone(current);
}
export function handleFlowMock<T>(
  command: string,
  args: Record<string, unknown> = {},
): MockResult<T> {
  const workspace = String(args.workspaceId ?? "");
  if (command === "flow_list")
    return [...definitions.values()].filter(
      (d) => d.workspaceId === workspace && !deleted.has(d.id),
    ) as T;
  if (command === "flow_runs_list") return listRecordings(workspace, args.flowId) as T;
  if (command === "flow_recent_runs") return recentRecordings(workspace) as T;
  if (command === "flow_run_get" && recordings.size) return getRecording(workspace, String(args.runId)) as T;
  if (command === "flow_save") {
    const input = structuredClone(args.input as FlowDefinition);
    return saveDefinition(input) as T;
  }
  if (command === "flow_get") {
    return getDefinition(workspace, String(args.flowId)) as T;
  }
  if (command === "flow_delete") {
    const id = String(args.flowId);
    const current = atRevision(id, workspace, args.expectedRevision);
    current.revision += 1;
    deleted.add(id);
    return undefined as T;
  }
  if (command.startsWith("flow_run"))
    throw {
      code: "FLOW_DESKTOP_REQUIRED",
      message: "Flow execution requires the desktop Rust runtime.",
    };
  return UNHANDLED;
}
