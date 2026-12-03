import type { FlowDefinition, FlowRun, FlowRunSummary } from "../../types/flow";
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

function getRecording(workspaceId: string, runId: string) {
  const run = recordings.get(runId);
  if (run?.workspaceId !== workspaceId) throw { code: "NOT_FOUND", message: "flow run" };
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
