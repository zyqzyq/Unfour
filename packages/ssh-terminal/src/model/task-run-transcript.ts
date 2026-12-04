import type { SshTaskRunEvent, SshTaskStep } from "@unfour/command-client";
import type { TFunction } from "@unfour/ui";
import { taskDisplayStatus } from "./errors";
import { formatFileSize } from "./sftp-format";
import type { LiveTaskRunEvent } from "./task-run-events";

export type TaskRunTranscriptLine = {
  key: string;
  stepId?: string;
  /** Final status recorded in a saved log, when a complete marker is available. */
  recordedStatus?: string;
  recordedDetail?: Pick<SshTaskRunEvent, "durationMs" | "exitCode">;
  recordedStep?: Pick<SshTaskStep, "id" | "position" | "name">;
  kind: "header" | "command" | "output" | "meta" | "transfer" | "terminal" | "error";
  stream?: SshTaskRunEvent["stream"];
  text: string;
};

type TranscriptLabels = {
  stepHeader: (position: number, name: string) => string;
  stepDone: (status: string, detail: string) => string;
  stepDetails: (event: SshTaskRunEvent) => string;
  stepError: (error: string) => string;
  transfer: (direction: string, transferred: string, total: string, speed: string) => string;
};

type TranscriptState = {
  lines: TaskRunTranscriptLine[];
  lastStepId: string | null;
  lastTransferByStep: Map<string, SshTaskRunEvent>;
};

function headerLine(
  event: SshTaskRunEvent,
  stepId: string,
  key: string,
  labels: TranscriptLabels,
): TaskRunTranscriptLine {
  return {
    key,
    stepId,
    kind: "header",
    text: labels.stepHeader((event.position ?? 0) + 1, event.stepName?.trim() || stepId),
  };
}

function transferLine(
  event: SshTaskRunEvent,
  key: string,
  labels: TranscriptLabels,
): TaskRunTranscriptLine {
  return {
    key,
    stepId: event.stepId ?? undefined,
    kind: "transfer",
    text: labels.transfer(
      event.direction ?? "transfer",
      formatFileSize(event.transferredBytes ?? 0),
      formatFileSize(event.totalBytes ?? 0),
      `${formatFileSize(event.bytesPerSecond ?? 0)}/s`,
    ),
  };
}

export function formatTaskDuration(ms: number, t: TFunction) {
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? t("ssh.tasks.run.elapsedSeconds", { seconds })
    : t("ssh.tasks.run.elapsedMinutes", { minutes: Math.floor(seconds / 60), seconds: seconds % 60 });
}

export function stepDetails(event: Pick<SshTaskRunEvent, "durationMs" | "exitCode">, t: TFunction): string {
  const details: string[] = [];
  if (event.durationMs !== null && event.durationMs !== undefined) {
    details.push(formatTaskDuration(event.durationMs, t));
  }
  if (event.exitCode !== null && event.exitCode !== undefined) {
    details.push(t("ssh.tasks.run.exitCode", { code: event.exitCode }));
  }
  return details.join(" · ");
}

function appendStep(
  state: TranscriptState,
  event: LiveTaskRunEvent,
  labels: TranscriptLabels,
) {
  if (!event.stepId || !event.status) return;
  if (event.status === "running") {
    state.lastStepId = event.stepId;
    state.lines.push(
      headerLine(event, event.stepId, `header-${event.sequence}`, labels),
    );
    return;
  }

  const transfer = state.lastTransferByStep.get(event.stepId);
  if (transfer) {
    state.lines.push(transferLine(transfer, `transfer-${event.sequence}`, labels));
    state.lastTransferByStep.delete(event.stepId);
  }
  state.lines.push({
    key: `done-${event.sequence}`,
    stepId: event.stepId,
    kind: "meta",
    text: labels.stepDone(taskDisplayStatus(event.status, event.error), labels.stepDetails(event)),
  });
  if (event.error) {
    state.lines.push({ key: `error-${event.sequence}`, stepId: event.stepId, kind: "error", text: labels.stepError(event.error) });
  }
}

function appendOutput(
  state: TranscriptState,
  event: LiveTaskRunEvent,
  labels: TranscriptLabels,
) {
  if (!event.data) return;
  if (event.stepId && event.stepId !== state.lastStepId) {
    state.lastStepId = event.stepId;
    state.lines.push(headerLine(event, event.stepId, `header-${event.sequence}`, labels));
  }
  state.lines.push({
    key: `output-${event.sequence}`,
    kind: event.stream === "command" ? "command" : event.stream === "diagnostic" ? "meta" : "output",
    stream: event.stream,
    text: event.stream === "diagnostic" ? labels.stepError(event.data.trim()) : event.data,
  });
}

/** Build a readable transcript from live task-run events, in received order. */
export function buildTaskRunTranscript(
  events: LiveTaskRunEvent[],
  labels: TranscriptLabels,
): TaskRunTranscriptLine[] {
  const state: TranscriptState = {
    lines: [],
    lastStepId: null,
    lastTransferByStep: new Map(),
  };
  let screen: LiveTaskRunEvent | null = null;
  for (const event of events) {
    switch (event.kind) {
      case "terminal":
        screen = event;
        break;
      case "run":
        if (event.status !== "running") screen = null;
        break;
      case "step":
        if (screen?.stepId === event.stepId && event.status !== "running") screen = null;
        appendStep(state, event, labels);
        break;
      case "output":
        appendOutput(state, event, labels);
        break;
      case "transfer":
        if (event.stepId) state.lastTransferByStep.set(event.stepId, event);
        break;
    }
  }
  // Unfinished transfers retain first-seen step order and latest progress.
  for (const [stepId, transfer] of state.lastTransferByStep) {
    state.lines.push(transferLine(transfer, `transfer-live-${stepId}`, labels));
  }
  if (screen?.data) state.lines.push({
    key: `terminal-${screen.stepId}`, kind: "terminal", text: screen.data,
  });
  return state.lines;
}

export function stepLogTargets(lines: TaskRunTranscriptLine[]) {
  const targets = new Map<string, Pick<TaskRunTranscriptLine, "key" | "recordedStatus" | "recordedDetail">>();
  for (const { stepId, kind, key, recordedStatus, recordedDetail } of lines) {
    if (!stepId) continue;
    const previous = targets.get(stepId);
    if (!previous || kind === "error" || recordedStatus) {
      targets.set(stepId, { key: recordedStatus === "success" && previous ? previous.key : key, recordedStatus, recordedDetail });
    }
  }
  return targets;
}
