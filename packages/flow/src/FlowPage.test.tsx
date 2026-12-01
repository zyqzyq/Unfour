// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@unfour/ui";
import * as commands from "@unfour/command-client";
import { FlowPage } from "./FlowPage";

vi.mock("@unfour/command-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@unfour/command-client")>()),
  listFlows: vi.fn(),
  listFlowRuns: vi.fn(),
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
  vi.mocked(commands.listFlows).mockResolvedValue([structuredClone(flow)]);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(run)]);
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

it.each([
  ["en", "cloud_sync_flow_payload_too_large", /exceeds the Cloud Sync limit of 64 KiB/],
  ["zh-CN", "cloud_sync_flow_payload_too_large", /超过 Cloud Sync 的 64 KiB 上限/],
  ["en", "cloud_sync_flow_unsafe_definition", /Cloud Sync rejected sensitive or device-local content/],
  ["zh-CN", "cloud_sync_flow_unsafe_definition", /Cloud Sync 拒绝了此 Flow 定义中的敏感或设备本地内容/],
] as const)("keeps rejected edits with localized sync feedback (%s, %s)", async (locale, code, message) => {
  vi.mocked(commands.saveFlow).mockRejectedValueOnce({ code, message: "unsafe raw diagnostic" });
  mount(locale);
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText(locale === "en" ? "Flow name" : "Flow 名称"), { target: { value: "Draft release" } });
  fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Save" : "保存", exact: true }));
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.getByLabelText(locale === "en" ? "Flow name" : "Flow 名称")).toHaveValue("Draft release");
  expect(screen.queryByText(/unsafe raw diagnostic/)).not.toBeInTheDocument();
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("deletes using the draft revision and retains the editor after a conflict", async () => {
  vi.mocked(commands.deleteFlow).mockRejectedValueOnce({ code: "FLOW_REVISION_CONFLICT" });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(commands.deleteFlow).toHaveBeenCalledWith("ws", flow.id, flow.revision));
  expect(await screen.findByText(/FLOW_REVISION_CONFLICT/)).toBeInTheDocument();
  expect(screen.getByLabelText("Flow name")).toHaveValue("Release");
});

it("clears stale run-field validity after changing its schema type", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [{ name: "payload", type: "json", required: false, secret: false }] }]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("payload"), { target: { value: "{" } });
  expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  await closeRun();
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "string" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run" })).toBeEnabled());
});

it("requires discarding an invalid input-default draft before switching", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([
    { ...flow, inputs: [{ name: "payload", type: "json", required: false, secret: false, default: {} }] },
    { ...flow, id: "other", name: "Other" },
  ]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Default (optional)"), { target: { value: "{" } });
  fireEvent.click(screen.getByText("Other"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByLabelText("Flow name")).toHaveValue("Release");
});
function openRun() {
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
}
async function closeRun() {
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel", exact: true }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run", exact: true })).toHaveFocus());
}
async function selectHistory() {
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  fireEvent.click(await screen.findByRole("button", { name: /2026-09-14T00:00:00Z/ }));
}
function Harness({ workspaceId = "ws", active = true, onDirtyChange }: { workspaceId?: string; active?: boolean; onDirtyChange?: (dirty: boolean) => void }) {
  const [sidebar, setSidebar] = useState<ReactNode>(null);
  return (
    <>
      {sidebar}
      <FlowPage active={active} workspaceId={workspaceId} onSidebarContentChange={setSidebar} onDirtyChange={onDirtyChange} />
    </>
  );
}
function mount(locale: "en" | "zh-CN" = "en", client = new QueryClient({ defaultOptions: { queries: { retry: false } } }), onDirtyChange?: (dirty: boolean) => void) {
  return render(
    <QueryClientProvider
      client={client}
    >
      <I18nProvider initialLocale={locale}>
        <Harness onDirtyChange={onDirtyChange} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

it("pauses hidden run observers and reconciles completion on re-entry", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (active: boolean) => <QueryClientProvider client={client}><I18nProvider initialLocale="en"><Harness active={active} /></I18nProvider></QueryClientProvider>;
  const mounted = render(view(true));
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  await screen.findByRole("button", { name: "Back to editor" });
  mounted.rerender(view(false));
  vi.mocked(commands.listFlowRuns).mockClear();
  vi.mocked(commands.getFlowRun).mockClear();
  await act(() => new Promise<void>((done) => setTimeout(done, 1200)));
  expect([vi.mocked(commands.listFlowRuns).mock.calls.length, vi.mocked(commands.getFlowRun).mock.calls.length]).toEqual([0, 0]);
  vi.mocked(commands.getFlowRun).mockResolvedValue({ ...run, status: "succeeded" });
  mounted.rerender(view(true));
  await screen.findByRole("button", { name: "Run again" });
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("offers a first Flow action that creates a draft without saving or running", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([]);
  mount();
  await screen.findByRole("heading", { name: "Create your first Flow" });
  fireEvent.click(screen.getByRole("button", { name: "Create Flow" }));
  expect(screen.getByLabelText("Flow name")).toHaveValue("New Flow");
  expect(commands.saveFlow).not.toHaveBeenCalled();
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("keeps the inspected Redis key out of the saved draft and uses the selected connection", async () => {
  vi.mocked(commands.listRedisConnections).mockResolvedValue([{
    id: "cache", workspaceId: "ws", name: "Orders", host: "localhost", port: 6379,
    username: null, tls: false, dbIndex: 0, hasPassword: false, revision: 1,
  }]);
  const handled = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><I18nProvider initialLocale="en"><FlowPage
    workspaceId="ws" redisIntent={{ workspaceId: "ws", connectionId: "cache", key: "order:fixture:42" }}
    onRedisIntentHandled={handled} onSidebarContentChange={() => {}} /></I18nProvider></QueryClientProvider>);
  expect(await screen.findByLabelText("Flow name")).toHaveValue("Redis key check");
  expect(handled).toHaveBeenCalledTimes(1);
  const save = screen.getByRole("button", { name: "Save", exact: true });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() => expect(commands.saveFlow).toHaveBeenCalledTimes(1));
  const [definition] = vi.mocked(commands.saveFlow).mock.calls[0];
  expect(definition.inputs).toEqual([{ name: "cacheKey", type: "string", required: true, secret: true }]);
  expect(definition.steps[0]).toMatchObject({ action: { capability: "redis", resourceId: "cache", arguments: { key: { $ref: "/inputs/cacheKey" } } } });
  expect(JSON.stringify(definition)).not.toContain("order:fixture:42");
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it.each(["new", "name", "invalid-json"])("reports unsaved %s content to the workspace leave gate", async (edit) => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [{ name: "data", type: "json", required: false, secret: false, default: {} }] }]);
  const dirty = vi.fn();
  const view = mount("en", undefined, dirty);
  await screen.findByText("Release");
  expect(dirty).toHaveBeenLastCalledWith(false);
  if (edit === "new") fireEvent.click(screen.getByRole("button", { name: "New Flow", exact: true }));
  else {
    fireEvent.click(screen.getByText("Release"));
    expect(dirty).toHaveBeenLastCalledWith(false);
    fireEvent.change(screen.getByLabelText(edit === "name" ? "Flow name" : "Default (optional)"), { target: { value: edit === "name" ? "Unsaved name" : '{"unfinished":' } });
  }
  expect(dirty).toHaveBeenLastCalledWith(true);
  if (edit === "invalid-json") {
    expect(screen.getByLabelText("Default (optional)")).toHaveValue('{"unfinished":');
    expect(screen.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  }
  expect(commands.saveFlow).not.toHaveBeenCalled();
  view.unmount();
  expect(dirty).toHaveBeenLastCalledWith(false);
});

it.each(["success", "failure", "FLOW_REVISION_CONFLICT"])("only clears the leave guard after a successful explicit save (%s)", async (outcome) => {
  if (outcome !== "success") vi.mocked(commands.saveFlow).mockRejectedValueOnce({ code: outcome, message: "isolated failure" });
  const dirty = vi.fn();
  mount("en", undefined, dirty);
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "Edited" } });
  fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
  await waitFor(() => expect(commands.saveFlow).toHaveBeenCalled());
  if (outcome === "success") await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  else {
    await screen.findByText(/isolated failure/);
    expect(dirty).toHaveBeenLastCalledWith(true);
    expect(screen.getByLabelText("Flow name")).toHaveValue("Edited");
  }
});

it("waits for the Flow list before showing first-use guidance", async () => {
  let resolveFlows!: (value: commands.FlowDefinition[]) => void;
  vi.mocked(commands.listFlows).mockImplementationOnce(() => new Promise((resolve) => { resolveFlows = resolve; }));
  mount();
  expect(screen.queryByRole("heading", { name: "Create your first Flow" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Create Flow" })).not.toBeInTheDocument();
  await act(async () => resolveFlows([structuredClone(flow)]));
  expect(await screen.findByRole("heading", { name: "Open a Flow" })).toBeInTheDocument();
});

it("does not present a failed Flow load as an empty workspace and retries in place", async () => {
  vi.mocked(commands.listFlows).mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue([]);
  mount();
  await screen.findAllByRole("alert");
  expect(screen.queryByRole("heading", { name: "Create your first Flow" })).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Retry" }).at(-1)!);
  expect(await screen.findByRole("heading", { name: "Create your first Flow" })).toBeInTheDocument();
  expect(commands.listFlows).toHaveBeenCalledTimes(2);
});

it("sends explicit context only after run confirmation and supports cancellation", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), {
    target: { value: '{"version":42}' },
  });
  expect(commands.runFlow).not.toHaveBeenCalled();
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(dialog.querySelector("button:last-child")!);
  await waitFor(() =>
    expect(commands.runFlow).toHaveBeenCalledWith({
      workspaceId: "ws",
      flowId: "flow-1",
      environmentId: null,
      inputs: { version: 42 },
      secretInputNames: [],
      initiator: "human",
      confirmEffects: true,
    }, 3),
  );
  fireEvent.click(await screen.findByRole("button", { name: "Cancel run" }));
  await waitFor(() =>
    expect(commands.cancelFlowRun).toHaveBeenCalledWith("ws", "run-1"),
  );
  expect(screen.getByText("r3", { selector: "code" })).toBeInTheDocument();
});

it("blocks invalid JSON instead of saving the last valid value", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Add step"), {
    target: { value: "waitUntil" },
  });
  fireEvent.change(screen.getByLabelText("Arguments (JSON)"), {
    target: { value: '{"url":' },
  });
  fireEvent.change(screen.getByLabelText("Success when (left / op / right)"), {
    target: { value: '{"left":true,"op":"eq","right":true}' },
  });
  expect(
    screen.getByRole("button", { name: "Save" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Run" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Arguments (JSON)"), {
    target: { value: "{}" },
  });
  expect(
    screen.getByRole("button", { name: "Save" }),
  ).toBeEnabled();
});

it("resets inputs, secrets and explicit environment on selection and discard to a new Flow", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([flow, { ...flow, id: "other", name: "Other", inputs: [] }]);
  vi.mocked(commands.listWorkspaceEnvironments).mockResolvedValue([{ id: "prod", name: "Production" }] as Awaited<ReturnType<typeof commands.listWorkspaceEnvironments>>);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), { target: { value: '{"version":42}' } });
  fireEvent.change(screen.getByLabelText("Secret input names (comma separated)"), { target: { value: "version" } });
  fireEvent.change(screen.getByLabelText("Variable environment"), { target: { value: "prod" } });
  await closeRun();
  fireEvent.click(screen.getByText("Other"));
  openRun();
  expect(screen.getByLabelText("Run inputs (JSON object)")).toHaveValue("{}");
  expect(screen.getByLabelText("Secret input names (comma separated)")).toHaveValue("");
  expect(screen.getByLabelText("Variable environment")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), { target: { value: '{"private":"x"}' } });
  await closeRun();
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "Unsaved" } });
  fireEvent.click(screen.getByRole("button", { name: "New Flow" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
  vi.mocked(commands.saveFlow).mockResolvedValue({ ...flow, id: "new", inputs: [] });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run" })).toBeEnabled());
  openRun();
  expect(screen.getByLabelText("Run inputs (JSON object)")).toHaveValue("{}");
});

it("remounts all context when workspace changes", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (workspaceId: string) => <QueryClientProvider client={client}><I18nProvider initialLocale="en"><Harness workspaceId={workspaceId} /></I18nProvider></QueryClientProvider>;
  const mounted = render(view("ws"));
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), { target: { value: '{"version":42}' } });
  mounted.rerender(view("next"));
  expect(screen.queryByLabelText("Flow name")).not.toBeInTheDocument();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  expect(screen.getByLabelText("Run inputs (JSON object)")).toHaveValue("{}");
});

it("generates typed fields, checks required inputs and masks confirmation context", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [
    ...flow.inputs,
    { name: "enabled", type: "boolean", required: true, secret: false, default: false },
    { name: "credential", type: "string", required: true, secret: true },
  ] }]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  const secret = screen.getByLabelText("credential", { exact: true });
  expect(secret).toHaveAttribute("type", "password");
  fireEvent.change(secret, { target: { value: "never-show" } });
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("Release");
  expect(dialog).toHaveTextContent("ws");
  expect(dialog).toHaveTextContent("Workspace variables only");
  expect(dialog).toHaveTextContent("42");
  expect(dialog).toHaveTextContent("false");
  expect(within(dialog).getByLabelText("Input preview (masked)")).not.toHaveTextContent("never-show");
});

it("blocks running broken resources while preserving Save", async () => {
  const broken: commands.FlowDefinition = { ...flow, inputs: [], steps: [{ id: "api", name: "Fetch", kind: "action", timeoutMs: 1000, next: null, action: { capability: "api", resourceId: "deleted", connectionId: null, arguments: {} } }] };
  vi.mocked(commands.listFlows).mockResolvedValue([broken]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  expect(await screen.findByText(/Referenced resource is missing/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("blocks Save and Run for blank or duplicate input definitions", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Add input" }));
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.change(screen.getAllByLabelText("Input name")[1], { target: { value: "version" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.change(screen.getAllByLabelText("Input name")[1], { target: { value: "other" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("cannot switch definitions while a save is pending", async () => {
  let finishSave!: (flow: commands.FlowDefinition) => void;
  vi.mocked(commands.listFlows).mockResolvedValue([flow, { ...flow, id: "other", name: "Other" }]);
  vi.mocked(commands.saveFlow).mockImplementation(() => new Promise((resolve) => { finishSave = resolve; }));
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(screen.getByRole("button", { name: "New Flow" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Other" })).toBeDisabled();
  fireEvent.click(screen.getByText("Other"));
  expect(screen.getByLabelText("Flow name")).toHaveValue("Release");
  finishSave(flow);
  await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
  expect(screen.getByRole("button", { name: "New Flow" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Other" })).toBeEnabled();
});

it("selects Flows by keyboard and keeps the dirty-draft confirmation", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([flow, { ...flow, id: "other", name: "Other" }]);
  mount();
  await screen.findByText("Release");
  const [first, second] = screen.getAllByRole("treeitem");
  act(() => first.focus());
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(second).toHaveFocus();
  fireEvent.keyDown(second, { key: "Enter" });
  expect(screen.getByLabelText("Flow name")).toHaveValue("Other");
  expect(second).toHaveAttribute("aria-selected", "true");
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "Unsaved draft" } });
  fireEvent.keyDown(second, { key: "Home" });
  fireEvent.keyDown(first, { key: "Enter" });
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(screen.getByLabelText("Flow name")).toHaveValue("Unsaved draft");
  fireEvent.keyDown(first, { key: "Enter" });
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
  expect(screen.getByLabelText("Flow name")).toHaveValue("Release");
  expect(first).toHaveAttribute("aria-selected", "true");
});

it("shows persisted latest result, error, attempts and next check", async () => {
  vi.mocked(commands.getFlowRun).mockResolvedValue({ ...run, steps: [{ ...run.steps[0], startedAt: "2026-09-14T00:00:00Z", nextCheckAt: "2026-09-14T00:00:02Z", output: { ready: false }, attempts: [{ ...run.steps[0].attempts[0], output: { ready: false }, error: "Transient connection failure" }] }] });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  fireEvent.click(screen.getByText("Wait", { selector: ".truncate" }));
  expect(await screen.findByText(/Next check/)).toHaveTextContent("2026-09-14T00:00:02Z");
  expect(screen.getByText("Latest result")).toBeInTheDocument();
  expect(screen.getByText(/Latest error/)).toBeInTheDocument();
  expect(screen.getByText(/1 attempts/)).toBeInTheDocument();
});

it("requires a deliberate discard when switching a dirty definition", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Flow name"), {
    target: { value: "Changed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "New Flow" }));
  expect(await screen.findByRole("dialog")).toHaveTextContent(
    "Discard unsaved changes",
  );
  expect(screen.getByLabelText("Flow name")).toHaveValue("Changed");
});

it("loads and saves an existing definition without Canvas normalization or payload loss", async () => {
  const original = { ...flow, steps: [...flow.steps, { id: "legacy", name: "Legacy", kind: "poll" as const, timeoutMs: 500, intervalMs: 10, maxAttempts: 5, next: "$end", probe: { capability: "api" as const, resourceId: "old", connectionId: null, arguments: { url: { $ref: "/inputs/version" } } }, predicate: { left: true, op: "eq" as const, right: true } }] };
  vi.mocked(commands.listFlows).mockResolvedValue([original]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  expect(screen.getByLabelText("Flow Canvas")).toBeInTheDocument();
  expect(screen.getByLabelText("Input name")).toBeVisible();
  expect(screen.getAllByLabelText("Step name")[0]).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(commands.saveFlow).toHaveBeenCalledWith(original));
});

it("validates manual secret names against runtime inputs without sending optional declared secrets as manual names", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [...flow.inputs, { name: "optionalSecret", type: "string", required: false, secret: true }] }]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  fireEvent.change(screen.getByLabelText("Secret input names (comma separated)"), { target: { value: "optionalSecret" } });
  expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent("must exist");
  fireEvent.change(screen.getByLabelText("Secret input names (comma separated)"), { target: { value: "version" } });
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Run" }));
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({ secretInputNames: ["version"] }), 3));
});

it("projects matching run status onto nodes and hides it after editing", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  await waitFor(() => expect(document.querySelector('.flow-canvas-node[data-status="running"]')).not.toBeNull());
  expect(screen.getByLabelText("Flow name")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Back to editor" }));
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "Edited" } });
  await selectHistory();
  expect(document.querySelector('.flow-canvas-node[data-status="running"]')).toBeNull();
});

it("keeps incomplete failure conditions invalid and exposes hidden editor errors", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Add step"), { target: { value: "waitUntil" } });
  fireEvent.click(screen.getByRole("button", { name: "Add condition" }));
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
  expect(screen.getByLabelText("Failure when (left / op / right, or null)")).not.toHaveValue('{"left":true,"op":"eq","right":true}');
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  expect(screen.getByText("Incomplete or invalid configuration. Check these nodes:")).toBeVisible();
  fireEvent.click(screen.getAllByRole("button", { name: "Wait Until", exact: true })[0]);
  fireEvent.change(screen.getByLabelText("Failure condition · Value · Variable"), { target: { value: "/probe/status" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Failure condition · Operator"), { target: { value: "contains" } });
  const leftType = screen.getByLabelText("Failure condition · Value · Type");
  expect(within(leftType).getByRole("option", { name: "Object / array" })).toBeInTheDocument();
  expect(within(leftType).getByRole("option", { name: "Variable" })).toBeInTheDocument();
  fireEvent.change(leftType, { target: { value: "json" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByText("Contains requires an array or an array variable on the left.")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Failure condition · Value", { exact: true }), { target: { value: "[400,404]" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  fireEvent.change(leftType, { target: { value: "variable" } });
  fireEvent.change(screen.getByLabelText("Failure condition · Value · Variable"), { target: { value: "/inputs/version" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("keeps selected and failed states together on the same node", async () => {
  vi.mocked(commands.getFlowRun).mockResolvedValue({ ...run, status: "failed", steps: [{ ...run.steps[0], status: "failed" }] });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  await waitFor(() => expect(document.querySelector('.flow-canvas-node[data-status="failed"]')).not.toBeNull());
  fireEvent.click(document.querySelector('.flow-canvas-node[data-status="failed"]')!);
  expect(document.querySelector('.flow-canvas-node[data-status="failed"]')).toHaveClass("is-selected");
});

it("renders Chinese Condition ports separately from Inspector branch labels", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [], steps: [{ id: "condition", name: "分支", kind: "condition", timeoutMs: 1000, predicate: { left: 1, op: "eq", right: 1 }, ifTrue: "$end", ifFalse: "$end" }] }]);
  mount("zh-CN");
  fireEvent.click(await screen.findByText("Release"));
  expect(screen.getByText("满足", { selector: ".flow-canvas-port" })).toBeInTheDocument();
  expect(screen.getByText("不满足", { selector: ".flow-canvas-port" })).toBeInTheDocument();
  fireEvent.click(screen.getByText("分支", { selector: ".truncate" }));
  expect(screen.getByLabelText("满足时")).toBeVisible();
  expect(screen.getByLabelText("不满足时")).toBeVisible();
});

it("rejects non-array in operands in Advanced JSON before saving", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Add step"), { target: { value: "waitUntil" } });
  const field = screen.getByLabelText("Failure when (left / op / right, or null)");
  fireEvent.change(field, { target: { value: '{"left":400,"op":"in","right":"400"}' } });
  expect(field).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.change(field, { target: { value: '{"left":400,"op":"in","right":400}' } });
  expect(field).toHaveAttribute("aria-invalid", "true");
  fireEvent.change(field, { target: { value: '{"left":400,"op":"in","right":true}' } });
  expect(field).toHaveAttribute("aria-invalid", "true");
  fireEvent.change(field, { target: { value: '{"left":400,"op":"in","right":{"$ref":""}}' } });
  expect(field).toHaveAttribute("aria-invalid", "true");
  fireEvent.change(field, { target: { value: '{"left":400,"op":"in","right":{"$ref":"/inputs/allowedStatuses"}}' } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  fireEvent.change(field, { target: { value: '{"left":400,"op":"in","right":[400,404]}' } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("loads and saves a legacy in operand whose right value is a $ref array", async () => {
  const original: commands.FlowDefinition = {
    ...flow,
    inputs: [...flow.inputs, { name: "allowedStatuses", type: "json", required: true, secret: false }],
    steps: [{
      id: "ready",
      name: "Ready",
      kind: "waitUntil",
      timeoutMs: 1000,
      intervalMs: 1000,
      maxAttempts: null,
      next: null,
      probe: { capability: "api", resourceId: "probe", connectionId: null, arguments: {} },
      probeErrorPolicy: "failImmediately",
      intervalStrategy: "fixed",
      successWhen: { left: { $ref: "/probe/status" }, op: "eq", right: 200 },
      failureWhen: { left: { $ref: "/probe/status" }, op: "in", right: { $ref: "/inputs/allowedStatuses" } },
    }],
  };
  vi.mocked(commands.listFlows).mockResolvedValue([original]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  fireEvent.click(screen.getByText("Ready", { selector: ".truncate" }));
  expect(screen.getByLabelText("Failure condition · Compare with · Type")).toHaveValue("variable");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(commands.saveFlow).toHaveBeenCalledWith(original));
});


it("keeps runtime fields in the dialog and restores the editor after inspecting a run", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  expect(screen.queryByText("Run inputs & history")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("version", { exact: true })).not.toBeInTheDocument();
  openRun();
  expect(within(screen.getByRole("dialog")).getByLabelText("Variable environment")).toBeVisible();
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  await closeRun();
  expect(commands.runFlow).not.toHaveBeenCalled();
  await selectHistory();
  expect(screen.getByText("Viewing run")).toBeVisible();
  expect(screen.getByLabelText("Flow name")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.queryByLabelText("Add step")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Wait", { selector: ".truncate" }));
  const inspector = screen.getByRole("complementary", { name: "Run detail" });
  expect((await within(inspector).findByText("Run input values")).nextElementSibling).toHaveTextContent('"version": 42');
  expect(within(inspector).getByText("Latest result")).toBeVisible();
  expect(screen.getByLabelText("Step name")).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Back to editor" }));
  expect(screen.queryByText("Viewing run")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Step name")).toBeVisible();
  expect(screen.getByLabelText("Flow name")).toBeEnabled();
  expect(document.querySelector(".flow-canvas-node[data-status]")).toBeNull();
  openRun();
  expect(screen.getByLabelText("version", { exact: true })).toHaveValue(42);
});

it("does not project a different revision and shows recorded details explicitly", async () => {
  const previous = { ...run, definition: { ...flow, revision: 2 } };
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(previous)]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(previous);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  expect(await screen.findByText(/Node status is hidden/)).toBeVisible();
  expect(document.querySelector(".flow-canvas-node[data-status]")).toBeNull();
  fireEvent.click(screen.getByText("Wait", { selector: ".truncate" }));
  expect(screen.getByRole("complementary", { name: "Run detail" })).toHaveTextContent("r2");
  expect(screen.getByText(/1 attempts/)).toBeVisible();
});

it("lists history status, time and duration with an empty state", async () => {
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary({ ...run, status: "succeeded", finishedAt: "2026-09-14T00:00:02Z" })]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  const entry = await screen.findByRole("button", { name: /2026-09-14T00:00:00Z/ });
  expect(entry).toHaveTextContent("Succeeded");
  expect(entry).toHaveTextContent("2000 ms");
  fireEvent.click(entry);
  expect(screen.queryByRole("dialog", { name: "Run history" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Back to editor" }));
  vi.mocked(commands.listFlowRuns).mockResolvedValue([]);
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  expect(await screen.findByText("No runs yet.")).toBeVisible();
});

it("submits the selected environment only after effects confirmation", async () => {
  // Invocation happens before the async result and React's dialog update.
  let finishRun!: (value: commands.FlowRun) => void;
  vi.mocked(commands.runFlow).mockImplementationOnce(() => new Promise((resolve) => { finishRun = resolve; }));
  vi.mocked(commands.listWorkspaceEnvironments).mockResolvedValue([{ id: "prod", name: "Production" }] as Awaited<ReturnType<typeof commands.listWorkspaceEnvironments>>);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("Variable environment"), { target: { value: "prod" } });
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  expect(screen.getByRole("dialog")).toHaveTextContent("Production");
  expect(commands.runFlow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({ environmentId: "prod", confirmEffects: true }), 3));
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  finishRun(run);
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(await screen.findByText("Viewing run")).toBeVisible();
});

it("blocks invalid runtime JSON inside the dialog and allows correcting it", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), { target: { value: "{" } });
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  expect(commands.runFlow).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Run inputs (JSON object)"), { target: { value: '{"version":42}' } });
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
});


it("keeps removed historical nodes inspectable without projecting them onto the current Canvas", async () => {
  const previous = { ...run, definition: { ...flow, revision: 2, steps: [{ ...flow.steps[0], id: "removed", name: "Old wait" }] }, steps: [{ ...run.steps[0], stepId: "removed" }] };
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(previous)]);
  vi.mocked(commands.getFlowRun).mockResolvedValue(previous);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  fireEvent.change(await screen.findByLabelText("Recorded node"), { target: { value: "removed" } });
  expect(screen.getByRole("complementary", { name: "Run detail" })).toHaveTextContent("Old wait");
  expect(screen.getByText(/1 attempts/)).toBeVisible();
  expect(document.querySelector(".flow-canvas-node[data-status]")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Back to editor" }));
  expect(screen.getByLabelText("Flow name")).toBeEnabled();
});


it("keeps summary failures inside History and clears the alert when closed", async () => {
  vi.mocked(commands.listFlowRuns).mockRejectedValue(new Error("History unavailable"));
  mount();
  fireEvent.click(await screen.findByText("Release"));
  expect(commands.listFlowRuns).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  const history = await screen.findByRole("dialog", { name: "Run history" });
  await within(history).findByRole("alert");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  fireEvent.keyDown(history, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(commands.getFlowRun).not.toHaveBeenCalled();
});

it("still shows selected run detail failures on the main page", async () => {
  vi.mocked(commands.getFlowRun).mockRejectedValue(new Error("Detail unavailable"));
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByRole("dialog", { name: "Run history" })).not.toBeInTheDocument();
});

it("distinguishes unknown outcomes from failures in history without loading snapshots until selection", async () => {
  const error = "FLOW_OUTCOME_UNCERTAIN";
  const recorded: commands.FlowRun = {
    ...run, status: "failed", error, finishedAt: "2026-09-14T00:00:02Z",
    steps: [{ ...run.steps[0], status: "failed", error }],
  };
  vi.mocked(commands.listFlowRuns).mockResolvedValue([
    { ...summary(recorded), outcomeUncertain: true },
    { ...summary(recorded), id: "ordinary-failure" },
  ]);
  let resolveDetail!: (value: commands.FlowRun) => void;
  vi.mocked(commands.getFlowRun).mockImplementation(() => new Promise((resolve) => { resolveDetail = resolve; }));
  mount();
  fireEvent.click(await screen.findByText("Release"));
  expect(commands.listFlowRuns).not.toHaveBeenCalled();
  expect(commands.getFlowRun).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  const entry = await screen.findByRole("button", { name: /Outcome unknown ·/ });
  expect(screen.getByRole("button", { name: /Failed ·/ })).toBeVisible();
  expect(commands.listFlowRuns).toHaveBeenCalledTimes(1);
  expect(commands.getFlowRun).not.toHaveBeenCalled();
  fireEvent.click(entry);
  await waitFor(() => expect(commands.getFlowRun).toHaveBeenCalledWith("ws", "run-1"));
  expect(document.querySelector(".flow-canvas-node[data-status]")).toBeNull();
  resolveDetail(recorded);
  fireEvent.click(await screen.findByRole("button", { name: "Locate: Wait · Outcome unknown" }));
  expect(document.querySelector('.flow-canvas-node[data-status="outcomeUncertain"]')).toHaveTextContent("Outcome unknown");
  const inspector = within(screen.getByRole("complementary", { name: "Run detail" }));
  expect(inspector.getByText("Outcome unknown", { selector: "strong" })).toBeVisible();
  expect(inspector.getByText(/Outcome unknown/, { selector: "summary" })).toBeVisible();
});

it("refreshes open running summaries to completed without fetching detail", async () => {
  vi.mocked(commands.listFlowRuns).mockResolvedValueOnce([summary(run)]).mockResolvedValue([summary({ ...run, status: "succeeded", finishedAt: "2026-09-14T00:00:02Z" })]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  expect(await screen.findByRole("button", { name: /Running.*2026-09-14/ })).toBeVisible();
  expect(await screen.findByRole("button", { name: /Succeeded.*2000 ms/ })).toBeVisible();
  expect(commands.getFlowRun).not.toHaveBeenCalled();
});


it("refreshes a newly completed run in history and stops showing cancellation", async () => {
  const done: commands.FlowRun = { ...run, status: "succeeded", finishedAt: "2026-09-14T00:00:02Z", steps: [{ ...run.steps[0], status: "succeeded" }] };
  vi.mocked(commands.getFlowRun).mockResolvedValueOnce(run).mockResolvedValue(done);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(done)]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  expect(await screen.findByRole("button", { name: "Cancel run" })).toBeVisible();
  await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel run" })).not.toBeInTheDocument());
  expect(commands.listFlowRuns).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  expect(await screen.findByRole("button", { name: /Succeeded.*2000 ms/ })).toBeVisible();
});


it("blocks legacy branch-unsafe references and recomputes picker availability after routing changes", async () => {
  const split: commands.FlowStep = { id: "split", name: "Split", kind: "condition", timeoutMs: 1000, next: null, predicate: { left: true, op: "eq", right: true }, ifTrue: "branch", ifFalse: "join" };
  const branch: commands.FlowStep = { ...flow.steps[0], id: "branch", name: "Only true", next: "join" };
  const join: commands.FlowStep = { ...split, id: "join", name: "Joined", predicate: { left: { $ref: "/steps/branch/waitedMs" }, op: "eq", right: 10 }, ifTrue: "$end", ifFalse: "$end" };
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, steps: [split, branch, join] }]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  expect(screen.getByText(/This output is not guaranteed/)).toBeVisible();
  fireEvent.click(screen.getByText("Joined", { selector: ".truncate" }));
  const picker = screen.getAllByLabelText("Condition · Value · Variable").find((field) => field.closest('[hidden]') === null)!;
  expect(within(picker).queryByRole("option", { name: /Only true/ })).not.toBeInTheDocument();
  expect(within(picker).getByRole("option", { name: "Split · matched" })).toBeInTheDocument();
  fireEvent.click(screen.getByText("Split", { selector: ".truncate" }));
  fireEvent.change(screen.getAllByLabelText("If false")[0], { target: { value: "branch" } });
  expect(screen.queryByText(/This output is not guaranteed/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  fireEvent.click(screen.getByText("Joined", { selector: ".truncate" }));
  expect(within(picker).getByRole("option", { name: "Only true · waitedMs" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(commands.saveFlow).toHaveBeenCalledWith(expect.objectContaining({ steps: [expect.objectContaining({ ifFalse: "branch" }), branch, join] })));
});

it.each([false, true])("blocks dev-only API variables in Production unless workspace fallback exists (%s)", async (fallback) => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [], steps: [{ id: "api", name: "Deploy API", kind: "action", timeoutMs: 1000, next: null, action: { capability: "api", resourceId: "api", connectionId: null, arguments: {} } }] }]);
  vi.mocked(commands.listSavedApiRequests).mockResolvedValue([{ id: "api", name: "Deploy", url: "https://example.test/{{DEV_TOKEN}}" }] as Awaited<ReturnType<typeof commands.listSavedApiRequests>>);
  vi.mocked(commands.listWorkspaceEnvironments).mockResolvedValue([{ id: "dev", name: "Development", variables: [{ key: "DEV_TOKEN", value: "dev", isEnabled: true }] }, { id: "prod", name: "Production", variables: [] }] as unknown as Awaited<ReturnType<typeof commands.listWorkspaceEnvironments>>);
  vi.mocked(commands.listWorkspaceVariables).mockResolvedValue((fallback ? [{ key: "DEV_TOKEN", value: "fallback", isEnabled: true }] : []) as Awaited<ReturnType<typeof commands.listWorkspaceVariables>>);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("Variable environment"), { target: { value: "prod" } });
  const button = screen.getByRole("button", { name: "Run", exact: true });
  if (fallback) {
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.queryByText("Deploy API: DEV_TOKEN is unavailable in Production")).not.toBeInTheDocument();
  } else {
    expect(await screen.findByText("Deploy API: DEV_TOKEN is unavailable in Production")).toBeVisible();
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(commands.runFlow).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Variable environment"), { target: { value: "dev" } });
    await waitFor(() => expect(button).toBeEnabled());
  }
});

it("explains pending and failed workspace variables in an API-only Run dialog", async () => {
  let rejectVariables!: (reason: Error) => void;
  vi.mocked(commands.listWorkspaceVariables).mockImplementation(() => new Promise((_, reject) => { rejectVariables = reject; }));
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [], steps: [{ id: "api", name: "Deploy API", kind: "action", timeoutMs: 1000, next: null, action: { capability: "api", resourceId: "api", connectionId: null, arguments: {} } }] }]);
  vi.mocked(commands.listSavedApiRequests).mockResolvedValue([{ id: "api", name: "Deploy", url: "https://example.test" }] as Awaited<ReturnType<typeof commands.listSavedApiRequests>>);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Deploy API", { selector: ".truncate" }));
  await screen.findByRole("option", { name: "Deploy" });
  openRun();
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Loading…")).toBeVisible();
  expect(dialog.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  await act(async () => { rejectVariables(new Error("Variables unavailable")); });
  expect(await dialog.findByRole("alert")).toHaveTextContent("Unable to load workspace variables");
  expect(dialog.queryByText("Loading…")).not.toBeInTheDocument();
  expect(dialog.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("shows invalid reference feedback for Advanced JSON and prevents saving", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, inputs: [], steps: [{ id: "api", name: "Deploy API", kind: "action", timeoutMs: 1000, next: null, action: { capability: "api", resourceId: "api", connectionId: null, arguments: {} } }] }]);
  vi.mocked(commands.listSavedApiRequests).mockResolvedValue([{ id: "api", name: "Deploy", url: "https://example.test" }] as Awaited<ReturnType<typeof commands.listSavedApiRequests>>);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Deploy API", { selector: ".truncate" }));
  fireEvent.change(screen.getByLabelText("Arguments (JSON)"), { target: { value: JSON.stringify({ body: { $ref: "/inputs/body", extra: true } }) } });
  expect(screen.getByText(/Invalid reference\. Use a JSON pointer/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});


it("keeps resource errors visible and navigable after closing the inspector", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, steps: [{ id: "api", name: "Fetch", kind: "action", timeoutMs: 1000, action: { capability: "api", resourceId: "missing", arguments: {} } }] }]);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  expect(await screen.findByText(/Referenced resource is missing/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Fetch", exact: true }));
  expect(screen.getByLabelText("Step name")).toBeVisible();
});

it("explains invalid timing before save and keeps the error reachable", async () => {
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Wait", { selector: ".truncate" }));
  fireEvent.change(screen.getByLabelText("Wait (ms)"), { target: { value: "1000" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  expect(screen.getByText(/Wait duration must/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Wait", exact: true }));
  fireEvent.change(screen.getByLabelText("Wait (ms)"), { target: { value: "999" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});

it("preserves edits on a revision conflict until latest-version discard is confirmed", async () => {
  vi.mocked(commands.saveFlow).mockRejectedValue({ code: "FLOW_REVISION_CONFLICT", message: "The saved version has changed." });
  vi.mocked(commands.getFlow).mockResolvedValue({ ...flow, name: "Latest release", revision: 4 });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "My edits" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.click(await screen.findByRole("button", { name: "Load latest version" }));
  const dialog = await screen.findByRole("dialog");
  expect(screen.getByLabelText("Flow name")).toHaveValue("My edits");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.getByLabelText("Flow name")).toHaveValue("My edits");
  expect(screen.getByText("Release")).toBeInTheDocument();
  expect(screen.queryByText("Latest release")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Load latest version" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
  expect(screen.getByLabelText("Flow name")).toHaveValue("Latest release");
  expect(commands.getFlow).toHaveBeenCalledWith("ws", "flow-1");
  fireEvent.click(screen.getByText("Latest release"));
  expect(screen.getByLabelText("Flow name")).toHaveValue("Latest release");
  expect(screen.getByText("r4")).toBeInTheDocument();
});

it("retries failed run detail without leaving a misleading loading state", async () => {
  vi.mocked(commands.getFlowRun).mockRejectedValueOnce(new Error("Unavailable"));
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  const inspector = within(screen.getByRole("complementary", { name: "Run detail" }));
  await screen.findByRole("button", { name: "Retry" });
  expect(inspector.queryByText("Loading…")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await inspector.findByLabelText("Recorded node");
  expect(commands.getFlowRun).toHaveBeenCalledTimes(2);
});

it("locates the failed step, edits it, and reconfirms Run again without replaying history inputs", async () => {
  vi.mocked(commands.getFlowRun).mockResolvedValue({ ...run, status: "failed", steps: [{ ...run.steps[0], status: "failed", error: "Connection refused" }] });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  fireEvent.click(await screen.findByRole("button", { name: "Locate: Wait · Failed" }));
  expect(screen.getByText("Connection refused")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Edit this step" }));
  expect(screen.getByLabelText("Step name")).toBeVisible();
  await selectHistory();
  fireEvent.click(await screen.findByRole("button", { name: "Run again" }));
  expect(screen.getByLabelText("version", { exact: true })).toHaveValue(null);
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  expect(commands.runFlow).not.toHaveBeenCalled();
});


it("rejects stale Desktop confirmation and requires loading and reconfirming latest", async () => {
  vi.mocked(commands.runFlow).mockRejectedValueOnce({ code: "FLOW_CONFIRMATION_STALE", message: "The confirmed version has changed." });
  vi.mocked(commands.getFlow).mockResolvedValue({ ...flow, revision: 4 });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  await screen.findByText("This Flow has changed. Load the latest version and confirm again before running.");
  expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({ flowId: flow.id }), 3);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(commands.getFlowRun).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Load latest version" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
  expect(screen.getByText("r4")).toBeInTheDocument();
  expect(commands.runFlow).toHaveBeenCalledTimes(1);
  openRun();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "43" } });
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  await waitFor(() => expect(commands.runFlow).toHaveBeenLastCalledWith(expect.objectContaining({ inputs: { version: 43 } }), 4));
});

it("pins Run again to the current draft rather than the historical revision", async () => {
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, revision: 4 }]);
  vi.mocked(commands.getFlowRun).mockResolvedValue({ ...run, status: "succeeded" });
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  fireEvent.click(await screen.findByRole("button", { name: "Run again" }));
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "43" } });
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({ flowId: flow.id }), 4));
});

it("retains an incomplete hidden editor draft when the Flow list refreshes", async () => {
  const definition: commands.FlowDefinition = { ...flow, steps: [{ id: "api", name: "Fetch", kind: "action", timeoutMs: 1000, action: { capability: "api", resourceId: "saved", arguments: {} } }] };
  vi.mocked(commands.listFlows).mockResolvedValue([definition]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mount("en", client);
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByText("Fetch", { selector: ".truncate" }));
  fireEvent.change(screen.getByLabelText("Arguments (JSON)"), { target: { value: "{" } });
  fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
  await act(async () => {
    client.setQueryData(["flows", "ws"], [{ ...definition, name: "Remote release", revision: 4 }]);
  });
  expect(screen.getByLabelText("Flow name")).toHaveValue("Release");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.click(screen.getAllByRole("button", { name: "Fetch", exact: true })[0]);
  expect(screen.getByLabelText("Arguments (JSON)")).toHaveValue("{");
  fireEvent.click(screen.getByText("Remote release"));
  expect(screen.getByRole("dialog")).toHaveTextContent("Discard unsaved changes");
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(screen.getByLabelText("Arguments (JSON)")).toHaveValue("{");
});

it("keeps the saved revision and runtime inputs when invalidation refreshes an older list", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  mount("en", client);
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  await closeRun();
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "Saved release" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Run" })).toBeEnabled());
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["flows", "ws"] });
  expect(screen.getByLabelText("Flow name")).toHaveValue("Saved release");
  expect(screen.getByText("r4")).toBeVisible();
  openRun();
  expect(screen.getByLabelText("version", { exact: true })).toHaveValue(42);
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({ inputs: { version: 42 } }), 4));
  expect(client.getQueryData(["flow-run", "ws", "run-1"])).toEqual(run);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["flow-runs", "ws", "flow-1"] });
});

it("cannot switch Flow or dismiss confirmation while run submission is pending", async () => {
  let finishRun!: (value: commands.FlowRun) => void;
  vi.mocked(commands.listFlows).mockResolvedValue([flow, { ...flow, id: "other", name: "Other" }]);
  vi.mocked(commands.runFlow).mockImplementationOnce(() => new Promise((resolve) => { finishRun = resolve; }));
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  fireEvent.click(screen.getByText("Other"));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.getByLabelText("Flow name")).toHaveValue("Release");
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeDisabled();
  await act(async () => { finishRun(run); });
  expect(await screen.findByText("Viewing run")).toBeVisible();
  expect(commands.runFlow).toHaveBeenCalledTimes(1);
});

it("holds selection during cancellation and refreshes detail and history when it finishes", async () => {
  let finishCancel!: () => void;
  const cancelled: commands.FlowRun = { ...run, status: "interrupted", finishedAt: "2026-09-14T00:00:02Z", steps: [{ ...run.steps[0], status: "interrupted" }] };
  vi.mocked(commands.listFlows).mockResolvedValue([flow, { ...flow, id: "other", name: "Other" }]);
  vi.mocked(commands.cancelFlowRun).mockImplementationOnce(() => new Promise((resolve) => { finishCancel = resolve; }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  mount("en", client);
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel run" }));
  fireEvent.click(screen.getByText("Other"));
  expect(screen.getByLabelText("Flow name")).toHaveValue("Release");
  expect(screen.getByRole("button", { name: "Cancel run" })).toBeDisabled();
  vi.mocked(commands.getFlowRun).mockResolvedValue(cancelled);
  vi.mocked(commands.listFlowRuns).mockResolvedValue([summary(cancelled)]);
  await act(async () => { finishCancel(); });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel run" })).not.toBeInTheDocument());
  expect(commands.cancelFlowRun).toHaveBeenCalledWith("ws", "run-1");
  expect(client.getQueryData(["flow-run", "ws", "run-1"])).toEqual(cancelled);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["flow-runs", "ws", "flow-1"] });
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  expect(await screen.findByRole("button", { name: /Interrupted.*2000 ms/ })).toBeVisible();
});

it("does not restore an old run when its detail resolves after switching Flow", async () => {
  let finishDetail!: (value: commands.FlowRun) => void;
  vi.mocked(commands.listFlows).mockResolvedValue([flow, { ...flow, id: "other", name: "Other", inputs: [] }]);
  vi.mocked(commands.getFlowRun).mockImplementationOnce(() => new Promise((resolve) => { finishDetail = resolve; }));
  mount();
  fireEvent.click(await screen.findByText("Release"));
  await selectHistory();
  await waitFor(() => expect(commands.getFlowRun).toHaveBeenCalledWith("ws", "run-1"));
  fireEvent.click(screen.getByText("Other"));
  expect(screen.queryByText("Viewing run")).not.toBeInTheDocument();
  await act(async () => { finishDetail(run); });
  expect(screen.getByLabelText("Flow name")).toHaveValue("Other");
  expect(document.querySelector(".flow-canvas-node[data-status]")).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel run" })).not.toBeInTheDocument();
  vi.mocked(commands.listFlowRuns).mockResolvedValue([]);
  fireEvent.click(screen.getByRole("button", { name: "Run history" }));
  expect(await screen.findByText("No runs yet.")).toBeVisible();
  expect(commands.listFlowRuns).toHaveBeenLastCalledWith("ws", "other");
});

it("resets confirmation context only after accepting the latest revision", async () => {
  vi.mocked(commands.saveFlow).mockRejectedValue({ code: "FLOW_REVISION_CONFLICT", message: "Changed" });
  vi.mocked(commands.getFlow).mockResolvedValue({ ...flow, revision: 4, inputs: [{ ...flow.inputs[0], default: 7 }] });
  vi.mocked(commands.listWorkspaceEnvironments).mockResolvedValue([{ id: "prod", name: "Production" }] as Awaited<ReturnType<typeof commands.listWorkspaceEnvironments>>);
  mount();
  fireEvent.click(await screen.findByText("Release"));
  openRun();
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  fireEvent.change(screen.getByLabelText("Variable environment"), { target: { value: "prod" } });
  fireEvent.change(screen.getByLabelText("Secret input names (comma separated)"), { target: { value: "version" } });
  await closeRun();
  fireEvent.change(screen.getByLabelText("Flow name"), { target: { value: "My edits" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  fireEvent.click(await screen.findByRole("button", { name: "Load latest version" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(screen.getByLabelText("Flow name")).toHaveValue("My edits");
  fireEvent.click(screen.getByRole("button", { name: "Load latest version" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard" }));
  openRun();
  expect(screen.getByLabelText("version", { exact: true })).toHaveValue(7);
  expect(screen.getByLabelText("Variable environment")).toHaveValue("");
  expect(screen.getByLabelText("Secret input names (comma separated)")).toHaveValue("");
  expect(screen.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Run", exact: true }));
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledWith(expect.objectContaining({ inputs: { version: 7 }, environmentId: null, secretInputNames: [] }), 4));
});
