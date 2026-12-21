import { afterEach, beforeEach, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@unfour/ui";
import * as commands from "@unfour/command-client";
import { FlowPage } from "./FlowPage";

vi.mock("@unfour/command-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@unfour/command-client")>()),
  listFlows: vi.fn(),
  listFlowRuns: vi.fn(),
  listRecentFlowRuns: vi.fn(),
  getFlowRun: vi.fn(),
  saveFlow: vi.fn(),
  deleteFlow: vi.fn(),
  getFlow: vi.fn(),
  runFlow: vi.fn(),
  cancelFlowRun: vi.fn(),
  listSavedApiRequests: vi.fn(),
  listSshTasks: vi.fn(),
  listDatabaseConnections: vi.fn(),
  listRedisConnections: vi.fn(),
  listSshConnections: vi.fn(),
  listWorkspaceEnvironments: vi.fn(),
  listWorkspaceVariables: vi.fn(),
  getSshTask: vi.fn(),
}));
const flow: commands.FlowDefinition = {
  id: "flow-1",
  workspaceId: "ws",
  name: "Release",
  revision: 3,
  inputs: [{ name: "version", type: "number", required: true, secret: false }],
  steps: [
    {
      id: "wait",
      name: "Wait",
      kind: "wait",
      durationMs: 10,
      timeoutMs: 1000,
      next: null,
    },
  ],
};
const summary = ({ id, flowId, status, startedAt, finishedAt }: commands.FlowRun): commands.FlowRunSummary => ({ id, flowId, status, startedAt, finishedAt });
const run: commands.FlowRun = {
  id: "run-1",
  workspaceId: "ws",
  flowId: flow.id,
  definition: flow,
  context: {
    workspaceId: "ws",
    flowId: flow.id,
    environmentId: null,
    inputs: { version: 42 },
    initiator: "human",
    confirmEffects: true,
  },
  resources: {},
  status: "running",
  error: null,
  startedAt: "2026-09-14T00:00:00Z",
  finishedAt: null,
  steps: [
    {
      stepId: "wait",
      status: "running",
      attempts: [
        {
          number: 1,
          input: { version: 42 },
          output: null,
          error: null,
          durationMs: 0,
        },
      ],
      durationMs: 0,
      error: null,
    },
  ],
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.mocked(commands.listFlows).mockImplementation(async (workspaceId) => [{ ...structuredClone(flow), workspaceId }]);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(run)]);
  vi.mocked(commands.listRecentFlowRuns).mockResolvedValue([]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(structuredClone(run));
  vi.mocked(commands.runFlow).mockResolvedValue(run);
  vi.mocked(commands.saveFlow).mockImplementation(async (input) => ({
    ...input,
    id: input.id || "new",
    revision: input.revision + 1,
  }));
  for (const command of [
    commands.listSavedApiRequests,
    commands.listSshTasks,
    commands.listDatabaseConnections,
    commands.listRedisConnections,
    commands.listSshConnections,
    commands.listWorkspaceEnvironments,
    commands.listWorkspaceVariables,
  ])
    vi.mocked(command).mockResolvedValue([]);
});
afterEach(cleanup);

type HarnessProps = { registerLeaveGuard?: React.ComponentProps<typeof FlowPage>["registerLeaveGuard"]; workspaceId?: string; active?: boolean; onDirtyChange?: (dirty: boolean) => void; onSavingChange?: (saving: boolean) => void; onOpenApi?: () => void; onExpandSidebar?: () => void };
function Harness({ registerLeaveGuard, workspaceId = "ws", active = true, onDirtyChange, onSavingChange, onOpenApi, onExpandSidebar }: HarnessProps) {
  const [sidebar, setSidebar] = useState<ReactNode>(null);
  return (
    <>
      {sidebar}
      <FlowPage registerLeaveGuard={registerLeaveGuard} active={active} workspaceId={workspaceId} onSidebarContentChange={setSidebar} onDirtyChange={onDirtyChange} onSavingChange={onSavingChange} onOpenApi={onOpenApi} onExpandSidebar={onExpandSidebar} />
    </>
  );
}
function flowPageView(client: QueryClient, props: HarnessProps, locale: "en" | "zh-CN" = "en") {
  return (
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale={locale}>
        <Harness {...props} />
      </I18nProvider>
    </QueryClientProvider>
  );
}
function mount(locale: "en" | "zh-CN" = "en", client = new QueryClient({ defaultOptions: { queries: { retry: false } } }), onDirtyChange?: (dirty: boolean) => void) {
  return render(flowPageView(client, { onDirtyChange }, locale));
}
export { flow, run, summary, flowPageView, mount };
