// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import * as commands from "@unfour/command-client";
import { createTranslator, I18nProvider } from "@unfour/ui";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { DesktopApp } from "./DesktopApp";
import { loadFlowModule, loadSshTerminalModule } from "./components/featureModuleLoaders";

const native = vi.hoisted(() => ({
  onCloseRequested: vi.fn<(listen: (event: { preventDefault: () => void }) => void) => Promise<() => void>>(),
  destroy: vi.fn(),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));
vi.mock("./components/module-helpers", async (original) => ({
  ...await original<typeof import("./components/module-helpers")>(), isTauriRuntime: () => true,
}));
vi.mock("./components/WindowControls", () => ({ WindowControls: () => null }));
vi.mock("./components/useExternalSshNavigation", () => ({ useExternalSshNavigation: () => undefined }));
vi.mock("./components/useFeatureModulePreload", () => ({ useFeatureModulePreload: () => async () => undefined }));
vi.mock("@unfour/api-client", () => ({ ApiClientPage: () => null }));
vi.mock("@unfour/database", () => ({ DatabasePage: () => null }));
vi.mock("@unfour/command-client", async (original) => ({
  ...await original<typeof import("@unfour/command-client")>(),
  getWorkspaceState: vi.fn(), getWorkspaceLayout: vi.fn(), setActiveWorkspace: vi.fn(),
  listSshConnections: vi.fn(async () => []), listSshSessions: vi.fn(async () => []),
  listTemporarySsh: vi.fn(async () => []), listSshTasks: vi.fn(), getSshTask: vi.fn(),
  saveSshTask: vi.fn(), runSshTask: vi.fn(), runFlow: vi.fn(), getFlowRun: vi.fn(),
  listFlowRuns: vi.fn(async () => []), listRecentFlowRuns: vi.fn(async () => []),
}));

const date = "2026-01-01T00:00:00Z";
const workspaces: commands.Workspace[] = ["Alpha", "Beta"].map((name) => ({
  id: name.toLowerCase(), name, isDefault: name === "Alpha", createdAt: date, updatedAt: date,
  deletedAt: null, lastOpenedAt: null, revision: 1, mcpPolicy: "auto", environmentType: "dev",
}));
const task: commands.SshTask = {
  id: "deploy", workspaceId: "alpha", name: "Deploy", description: "", sortOrder: 0,
  createdAt: date, updatedAt: date, deletedAt: null,
};
const t = createTranslator("en");
let client: QueryClient;

// Load both real modules outside the DOM query timeout. Neither is mounted here.
beforeAll(async () => { await Promise.all([loadFlowModule(), loadSshTerminalModule()]); });
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  native.onCloseRequested.mockResolvedValue(vi.fn());
  native.destroy.mockResolvedValue(undefined);
  let activeWorkspaceId = "alpha";
  vi.mocked(commands.getWorkspaceState).mockImplementation(async () => ({ activeWorkspaceId, workspaces }));
  vi.mocked(commands.setActiveWorkspace).mockImplementation(async (id) => {
    activeWorkspaceId = id;
    return { activeWorkspaceId, workspaces };
  });
  vi.mocked(commands.getWorkspaceLayout).mockImplementation(async (id) => ({
    ...useWorkspaceStore.getState().snapshotLayout(id), activeTabId: "ssh-main",
  }));
  vi.mocked(commands.listSshTasks).mockImplementation(async (id) => id === "alpha" ? [task] : []);
  vi.mocked(commands.getSshTask).mockResolvedValue({ task, steps: [], localBinding: null, detectedInputs: [] });
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
  vi.unstubAllGlobals();
  expect(commands.runSshTask).not.toHaveBeenCalled();
});

async function editTask() {
  render(<StrictMode><QueryClientProvider client={client}>
    <I18nProvider initialLocale="en"><DesktopApp /></I18nProvider>
  </QueryClientProvider></StrictMode>);
  fireEvent.click(await screen.findByRole("tab", { name: "Tasks" }));
  fireEvent.click(await screen.findByRole("button", { name: task.name }));
  fireEvent.change(await screen.findByDisplayValue(task.name), { target: { value: "Deploy draft" } });
}

async function switchToBeta() {
  const title = within(screen.getByRole("banner"));
  fireEvent.keyDown(title.getByRole("button", { name: /^Alpha/ }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Beta/ }));
}

function requestClose() {
  const preventDefault = vi.fn();
  act(() => native.onCloseRequested.mock.lastCall![0]({ preventDefault }));
  expect(preventDefault).toHaveBeenCalledOnce();
}

it("warns on native close for a Flow SSH task without ever opening the SSH module", async () => {
  const definition: commands.FlowDefinition = {
    id: "flow", workspaceId: "alpha", name: "Deploy flow", revision: 1, inputs: [],
    steps: [{ id: "step", name: "Deploy", kind: "action", timeoutMs: 10000, next: null,
      action: { capability: "ssh", resourceId: task.id, connectionId: "host", arguments: {} } }],
  };
  const run: commands.FlowRun = {
    id: "run", flowId: definition.id, workspaceId: "alpha", definition, status: "running",
    startedAt: date, finishedAt: null, resources: {}, error: null, steps: [],
    context: { workspaceId: "alpha", flowId: definition.id, environmentId: null, inputs: {}, initiator: "human", confirmEffects: true },
  };
  vi.mocked(commands.getWorkspaceLayout).mockImplementation(async (id) => ({
    ...useWorkspaceStore.getState().snapshotLayout(id), activeTabId: "flow-main",
  }));
  vi.mocked(commands.runFlow).mockResolvedValue(run);
  vi.mocked(commands.getFlowRun).mockResolvedValue(run);
  client.setQueryData(["flows", "alpha"], [definition]);
  client.setQueryData(["workspace-environments", "alpha"], []);
  client.setQueryData(["flow-workspace-variables", "alpha"], []);
  client.setQueryData(["flow-resources", "alpha"], {
    api: [], ssh: [task], connections: [{ id: "host", name: "Host" }], database: [], redis: [],
  });
  render(<QueryClientProvider client={client}>
    <I18nProvider initialLocale="en"><DesktopApp /></I18nProvider>
  </QueryClientProvider>);
  fireEvent.click(await screen.findByRole("button", { name: definition.name, exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Run" }));
  await waitFor(() => expect(commands.runFlow).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "API Client" }));
  requestClose();
  const dialog = await screen.findByRole("dialog", { name: t("app.leave.active") });
  expect(dialog).toHaveTextContent("Flow");
  expect(dialog).toHaveTextContent("Alpha");
  expect(within(dialog).queryByRole("button", { name: "Review" })).toBeNull();
  expect(commands.listSshSessions).not.toHaveBeenCalled();
  expect(native.destroy).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await act(async () => { client.setQueryData(["flow-run", "alpha", run.id], { ...run, status: "succeeded" }); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  requestClose();
  expect(native.destroy).toHaveBeenCalledOnce();
});

it("protects edits hidden behind Connections and another module until workspace discard is explicit", async () => {
  await editTask();
  fireEvent.click(screen.getByRole("tab", { name: "Connections" }));
  fireEvent.click(screen.getByRole("button", { name: "API Client" }));
  await switchToBeta();
  const dialog = await screen.findByRole("dialog", { name: "Unsaved work" });
  expect(dialog).toHaveTextContent("SSH · Deploy draft");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(commands.setActiveWorkspace).not.toHaveBeenCalled();
  await switchToBeta();
  fireEvent.click(await screen.findByRole("button", { name: "Review" }));
  expect(screen.getByRole("button", { name: "SSH Terminal" })).toHaveAttribute("aria-current", "page");
  expect(await screen.findByRole("tab", { name: "Tasks", selected: true })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: t("ssh.tasks.editor.name") })).toHaveValue("Deploy draft");
  expect(commands.setActiveWorkspace).not.toHaveBeenCalled();
  await switchToBeta();
  fireEvent.click(await screen.findByRole("button", { name: "Discard and continue" }));
  await waitFor(() => expect(useWorkspaceStore.getState().layoutWorkspaceId).toBe("beta"));
  expect(commands.setActiveWorkspace).toHaveBeenCalledOnce();
  expect(commands.saveSshTask).not.toHaveBeenCalled();
  expect(screen.queryByDisplayValue("Deploy draft")).not.toBeInTheDocument();
  requestClose();
  expect(native.destroy).toHaveBeenCalledOnce();
});

it("does not unmount an edited task if the chosen workspace is no longer accessible", async () => {
  let rejectSwitch!: (reason: Error) => void;
  vi.mocked(commands.setActiveWorkspace).mockReturnValueOnce(new Promise((_, reject) => { rejectSwitch = reject; }));
  await editTask();
  await switchToBeta();
  fireEvent.click(await screen.findByRole("button", { name: "Discard and continue" }));
  await waitFor(() => expect(commands.setActiveWorkspace).toHaveBeenCalledOnce());
  expect(useWorkspaceStore.getState().activeWorkspaceId).toBe("alpha");
  expect(screen.getByDisplayValue("Deploy draft")).toBeInTheDocument();
  await act(async () => rejectSwitch(new Error("Workspace unavailable")));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByDisplayValue("Deploy draft")).toBeInTheDocument();
  requestClose();
  expect(await screen.findByRole("dialog", { name: "Unsaved work" })).toHaveTextContent("Deploy draft");
  expect(native.destroy).not.toHaveBeenCalled();
});

it("blocks native close and behind-dialog shortcuts, then closes normally after saving in the editor", async () => {
  await editTask();
  requestClose();
  const dialog = await screen.findByRole("dialog", { name: "Unsaved work" });
  expect(dialog).toHaveTextContent("SSH · Deploy draft");
  fireEvent.keyDown(window, { key: "s", ctrlKey: true });
  fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(native.destroy).not.toHaveBeenCalled();
  expect(commands.saveSshTask).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue("Deploy draft")).toBeInTheDocument();
  const saved = { ...task, name: "Deploy draft" };
  const detail = { task: saved, steps: [], localBinding: null, detectedInputs: [] };
  vi.mocked(commands.saveSshTask).mockResolvedValue(detail);
  vi.mocked(commands.getSshTask).mockResolvedValue(detail);
  vi.mocked(commands.listSshTasks).mockResolvedValue([saved]);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(commands.saveSshTask).toHaveBeenCalledOnce());
  await screen.findByRole("button", { name: saved.name });
  requestClose();
  expect(native.destroy).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
