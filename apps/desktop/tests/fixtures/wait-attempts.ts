import type { FlowAttempt, FlowRun } from "@unfour/command-client";
import { seedFlowRecording } from "../../../../packages/command-client/src/tauri/browser-mocks/flow";

// Mirror the engine's two journal writes around a test-controlled HTTP response.
export async function recordSlowCheck(base: FlowRun) {
  const run = structuredClone(base);
  const step = run.steps.find((candidate) => candidate.stepId === "verify")!;
  const attempt = step.attempts[0];
  const started = Date.now();
  run.startedAt = new Date(started).toISOString();
  run.finishedAt = null;
  run.status = step.status = "running";
  run.error = step.error = null;
  step.startedAt = run.startedAt;
  step.output = attempt.output = null;
  step.durationMs = attempt.durationMs = 0;
  step.attempts = [attempt];
  seedFlowRecording(run);

  const response = await fetch("/test-probe/readiness");
  attempt.output = { status: response.status, body: await response.json() };
  attempt.durationMs = step.durationMs = Date.now() - started;
  step.output = { result: attempt.output, attempts: 1, elapsedMs: step.durationMs };
  step.status = "succeeded";
  const join = run.steps.find((candidate) => candidate.stepId === "join")!;
  join.status = "running";
  join.startedAt = new Date().toISOString();
  seedFlowRecording(run);
}

export function readinessCheckRecording(base: FlowRun, retry: boolean): FlowRun {
  const definition = structuredClone(base.definition);
  const probeStep = definition.steps.find((step) => step.id === "verify");
  if (probeStep?.kind !== "waitUntil") throw new Error("Missing readiness probe");
  if (retry) probeStep.probeErrorPolicy = "retryTransientErrors";
  const attempts: FlowAttempt[] = [118, 136, 105].map((durationMs, index) => ({
    number: index + 1, durationMs, input: probeStep.probe.arguments, error: null,
    output: { status: 200, body: { status: index === 2 ? "ready" : "pending" } },
  }));
  if (retry) {
    attempts[0].output = { status: 503, body: { message: "Service unavailable" } };
    attempts[0].error = "FLOW_HTTP_STATUS_503";
  }
  const elapsedMs = attempts.reduce((total, attempt) => total + attempt.durationMs, 2 * probeStep.intervalMs);
  const joinTime = new Date(Date.parse(base.startedAt) + elapsedMs);
  return {
    ...base, definition, id: retry ? "readiness-retry" : "readiness-checks", status: "succeeded",
    finishedAt: new Date(joinTime.valueOf() + 10000).toISOString(), error: null,
    steps: base.steps.map((step) => {
      if (step.stepId === "verify") return {
        ...step, status: "succeeded", error: null, durationMs: elapsedMs, attempts,
        output: { result: attempts[2].output, attempts: attempts.length, elapsedMs },
      };
      if (step.stepId === "join") return {
        ...step, status: "succeeded", startedAt: joinTime.toISOString(), durationMs: 10000, output: { waitedMs: 10000 },
        attempts: [{ number: 1, durationMs: 10000, input: { durationMs: 10000 }, output: { waitedMs: 10000 }, error: null }],
      };
      return step;
    }),
  };
}
