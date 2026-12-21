// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as commands from "@unfour/command-client";
import { createTranslator, I18nProvider, type Locale } from "@unfour/ui";
import type { RegisterLeaveGuard } from "@unfour/workspace-core";
import { trackSavedTaskStart, recordTaskState } from "../model/live-ssh-work";
import { SshTasksPage } from "./SshTasksPage";

vi.mock("@unfour/command-client", async (original) => ({
  ...await original<typeof import("@unfour/command-client")>(),
  listSshTasks: vi.fn(),
  getSshTask: vi.fn(),
  runSshTask: vi.fn(),
  saveSshTask: vi.fn(),
  listSshTaskRuns: vi.fn(),
  readSshTaskRunLog: vi.fn(),
  registerSshTaskRunChannel: vi.fn(async () => () => {}),
}));

const task: commands.SshTask = {
  id: "task", workspaceId: "workspace", name: "Deploy", description: "",
  sortOrder: 0, createdAt: "2026-10-22", updatedAt: "2026-10-22", deletedAt: null,
};
const run: commands.SshTaskRun = {
  id: "run", taskId: task.id, workspaceId: task.workspaceId, connectionId: null,
  status: "failed", startedAt: "2026-10-22T00:00:00Z", finishedAt: null,
  errorMessage: "Connection refused", logPath: "run.log",
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.mocked(commands.listSshTasks).mockResolvedValue([task]);
  vi.mocked(commands.getSshTask).mockResolvedValue({ task, steps: [], localBinding: null, detectedInputs: [] });
  vi.mocked(commands.listSshTaskRuns).mockResolvedValue([]);
  vi.mocked(commands.readSshTaskRunLog).mockResolvedValue("");
  vi.mocked(commands.registerSshTaskRunChannel).mockResolvedValue(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const onOpenConnections = vi.fn();
function Harness({ registerLeaveGuard }: { registerLeaveGuard?: RegisterLeaveGuard }) {
  const [sidebar, setSidebar] = useState<ReactNode>(null);
  return <>
    <aside aria-label="Task sidebar">{sidebar}</aside>
    <SshTasksPage connections={[]} onOpenConnections={onOpenConnections} onShellSidebarChange={setSidebar} registerLeaveGuard={registerLeaveGuard} workspaceId="workspace" />
  </>;
}

function mount(locale: Locale, registerLeaveGuard?: RegisterLeaveGuard) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(<QueryClientProvider client={client}><I18nProvider initialLocale={locale}><Harness registerLeaveGuard={registerLeaveGuard} /></I18nProvider></QueryClientProvider>);
  return client;
}

it("opens one of the three most recently updated local tasks in the editor without running it", async () => {
  vi.mocked(commands.listSshTasks).mockResolvedValue([
    { ...task, id: "other", name: "Other workspace", workspaceId: "other", updatedAt: "2026-12-10" },
    { ...task, id: "gone", name: "Deleted", deletedAt: "2026-12-11", updatedAt: "2026-12-10" },
    { ...task, id: "old", name: "Old", updatedAt: "2026-06-01" },
    task,
    { ...task, id: "new", name: "New", updatedAt: "2026-11-01" },
    { ...task, id: "third", name: "Third", updatedAt: "2026-10-01" },
  ]);
  mount("en");
  const recent = within(await screen.findByRole("group", { name: "Recently updated" }));
  expect(recent.getAllByRole("button").map((button) => button.textContent)).toEqual(["New", "Deploy", "Third"]);
  expect(commands.getSshTask).not.toHaveBeenCalled();
  fireEvent.click(recent.getByRole("button", { name: "Open task “Deploy”" }));
  expect(await screen.findByDisplayValue(task.name)).toBeVisible();
  expect(commands.getSshTask).toHaveBeenCalledExactlyOnceWith("workspace", task.id);
  expect(commands.runSshTask).not.toHaveBeenCalled();
  expect(commands.listSshTaskRuns).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it.each([{ workspaceId: "other" }, { id: "other" }, { deletedAt: "now" }])("rejects a recent task detail that no longer matches the selection %o", async (patch) => {
  vi.mocked(commands.getSshTask).mockResolvedValueOnce({
    task: { ...task, name: "Wrong task", ...patch }, steps: [], localBinding: null, detectedInputs: [],
  });
  mount("en");
  fireEvent.click(await screen.findByRole("button", { name: "Open task “Deploy”" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Unable to load this SSH task.");
  expect(screen.queryByDisplayValue("Wrong task")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByDisplayValue(task.name)).toBeVisible();
  expect(commands.runSshTask).not.toHaveBeenCalled();
});

it("guards pending and accepted task starts until the terminal event", async () => {
  let guard!: Parameters<RegisterLeaveGuard>[0];
  const client = mount("en", (read) => { guard = read; return () => {}; });
  let resolve!: (run: commands.SshTaskRun) => void;
  const starting = trackSavedTaskStart(client, "workspace", () => new Promise((done) => { resolve = done; }));
  expect(guard("window")).toMatchObject([{ workspaceId: "workspace", running: true }]);
  expect(guard("workspace")).toEqual([]);
  await act(async () => { resolve({ ...run, status: "running" }); await starting; });
  expect(guard("window")).toMatchObject([{ workspaceId: "workspace", running: true }]);
  recordTaskState(client, "workspace", run.id, false);
  expect(guard("window")).toEqual([]);
});

it("guards each edited task until saved or reverted and reviews the requested tab without saving", async () => {
  const guards = new Set<Parameters<RegisterLeaveGuard>[0]>();
  const collect = (reason: "workspace" | "window") => [...guards].flatMap((guard) => guard(reason));
  mount("en", (guard) => { guards.add(guard); return () => guards.delete(guard); });
  const t = createTranslator("en");
  const name = () => screen.getByRole("textbox", { name: t("ssh.tasks.editor.name") });
  const sidebar = within(screen.getByRole("complementary"));
  fireEvent.click(await sidebar.findByRole("button", { name: task.name }));
  await screen.findByDisplayValue(task.name);
  expect(collect("workspace")).toEqual([]);
  fireEvent.change(name(), { target: { value: "Edited deploy" } });
  fireEvent.click(sidebar.getByRole("button", { name: t("ssh.tasks.actions.new") }));
  expect(collect("window")).toHaveLength(1);
  fireEvent.change(name(), { target: { value: "New task" } });
  for (const reason of ["workspace", "window"] as const) {
    expect(collect(reason)).toMatchObject([
      { workspaceId: task.workspaceId, id: `task:${task.id}`, label: "SSH · Edited deploy", busy: false },
      { workspaceId: task.workspaceId, id: "new:1", label: "SSH · New task", busy: false },
    ]);
  }
  act(() => collect("workspace")[0].review!());
  expect(name()).toHaveValue("Edited deploy");
  fireEvent.change(name(), { target: { value: task.name } });
  expect(collect("workspace")).toMatchObject([{ label: "SSH · New task" }]);
  act(() => collect("window")[0].review!());
  expect(name()).toHaveValue("New task");
  expect(commands.saveSshTask).not.toHaveBeenCalled();
  cleanup();
  expect(guards.size).toBe(0);
});

it("keeps a new task guarded during a pending or failed save and releases it after success", async () => {
  const register = vi.fn<RegisterLeaveGuard>(() => vi.fn());
  const items = () => register.mock.lastCall![0]("window");
  mount("en", register);
  const t = createTranslator("en");
  const sidebar = within(screen.getByRole("complementary"));
  await sidebar.findByRole("button", { name: task.name });
  fireEvent.click(sidebar.getByRole("button", { name: t("ssh.tasks.actions.new") }));
  const saved = { ...task, id: "new", name: "New task" };
  const detail = { task: saved, steps: [], localBinding: null, detectedInputs: [] };
  fireEvent.change(screen.getByRole("textbox", { name: t("ssh.tasks.editor.name") }), { target: { value: saved.name } });
  let reject!: (error: Error) => void;
  vi.mocked(commands.saveSshTask).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; })).mockResolvedValue(detail);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(items()).toMatchObject([{ busy: true }]));
  await act(async () => reject(new Error("Save failed")));
  await waitFor(() => expect(items()).toMatchObject([{ label: "SSH · New task", busy: false }]));
  expect(screen.getByDisplayValue(saved.name)).toBeInTheDocument();
  vi.mocked(commands.getSshTask).mockResolvedValue(detail);
  vi.mocked(commands.listSshTasks).mockResolvedValue([task, saved]);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(items()).toEqual([]));
  expect(commands.saveSshTask).toHaveBeenCalledTimes(2);
});

it("guards a sample with an empty name without copying commands into the leave item", async () => {
  const register = vi.fn<RegisterLeaveGuard>(() => vi.fn());
  vi.mocked(commands.listSshTasks).mockResolvedValue([]);
  mount("zh-CN", register);
  const t = createTranslator("zh-CN");
  const sidebar = within(screen.getByRole("complementary"));
  fireEvent.click(await sidebar.findByRole("button", { name: t("ssh.tasks.actions.dockerExample") }));
  const items = () => register.mock.lastCall![0]("workspace");
  expect(items()).toMatchObject([{ label: `SSH · ${t("ssh.tasks.dockerExample.name")}` }]);
  fireEvent.change(screen.getByRole("textbox", { name: t("ssh.tasks.editor.name") }), { target: { value: "" } });
  expect(items()).toMatchObject([{ label: `SSH · ${t("ssh.tasks.editor.untitled")}` }]);
  expect(JSON.stringify(items())).not.toContain("docker pull");
});

it("refreshes a clean task, preserves a dirty external conflict, and reloads explicitly", async () => {
  const client = mount("en");
  fireEvent.click(await screen.findByRole("button", { name: "Deploy" }));
  const input = await screen.findByRole("textbox", { name: createTranslator("en")("ssh.tasks.editor.name") });
  act(() => client.setQueryData(["ssh-task", "workspace", "task"], { task: { ...task, name: "External" }, steps: [], localBinding: null, detectedInputs: [] }));
  await waitFor(() => expect(input).toHaveValue("External"));
  fireEvent.change(input, { target: { value: "My draft" } });
  act(() => client.setQueryData(["ssh-task", "workspace", "task"], { task: { ...task, name: "External again" }, steps: [], localBinding: null, detectedInputs: [] }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Your draft is retained");
  expect(input).toHaveValue("My draft");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Load latest version" }));
  expect(input).toHaveValue("External again");
  act(() => client.setQueryData(["ssh-tasks", "workspace"], []));
  expect(await screen.findByRole("alert")).toHaveTextContent("deleted externally");
  expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
});

it("does not downgrade a saved task when a pre-save detail read finishes late", async () => {
  const client = mount("en");
  fireEvent.click(await screen.findByRole("button", { name: "Deploy" }));
  const input = await screen.findByRole("textbox", { name: createTranslator("en")("ssh.tasks.editor.name") });
  let finishOldRead!: (value: commands.SshTaskDetail) => void;
  const oldDetail = { task, steps: [], localBinding: null, detectedInputs: [] };
  const saved = { ...oldDetail, task: { ...task, name: "Saved draft" } };
  vi.mocked(commands.getSshTask).mockImplementationOnce(() => new Promise((resolve) => { finishOldRead = resolve; })).mockResolvedValue(saved);
  void client.invalidateQueries({ queryKey: ["ssh-task", "workspace", "task"], exact: true });
  await waitFor(() => expect(finishOldRead).toBeDefined());
  fireEvent.change(input, { target: { value: "Saved draft" } });
  vi.mocked(commands.saveSshTask).mockResolvedValue(saved);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(commands.saveSshTask).toHaveBeenCalledOnce());
  await waitFor(() => expect(commands.getSshTask).toHaveBeenCalledTimes(3));
  await act(async () => finishOldRead(oldDetail));
  expect(input).toHaveValue("Saved draft");
  expect(client.getQueryData(["ssh-task", "workspace", "task"])).toEqual(saved);
});

it.each(["create", "rename"] as const)("shows the saved task during a delayed list refresh (%s)", async (operation) => {
  const client = mount("en");
  const sidebar = within(screen.getByRole("complementary", { name: "Task sidebar" }));
  const existing = await sidebar.findByRole("button", { name: task.name });
  const t = createTranslator("en");
  fireEvent.click(operation === "create" ? sidebar.getByRole("button", { name: t("ssh.tasks.actions.new") }) : existing);
  const name = await screen.findByRole("textbox", { name: t("ssh.tasks.editor.name") });
  const saved = { ...task, id: operation === "create" ? "new" : task.id, name: "Saved task" };
  const detail = { task: saved, steps: [], localBinding: null, detectedInputs: [] };
  const expected = operation === "create" ? [task, saved] : [saved];
  const listKey = ["ssh-tasks", task.workspaceId];
  let finishOldRead!: (rows: commands.SshTask[]) => void;
  let finishRefresh!: (rows: commands.SshTask[]) => void;
  vi.mocked(commands.listSshTasks)
    .mockImplementationOnce(() => new Promise((resolve) => { finishOldRead = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
  void client.invalidateQueries({ queryKey: listKey, exact: true });
  await waitFor(() => expect(finishOldRead).toBeDefined());
  vi.mocked(commands.saveSshTask).mockResolvedValue(detail);
  vi.mocked(commands.getSshTask).mockResolvedValue(detail);
  fireEvent.change(name, { target: { value: saved.name } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(finishRefresh).toBeDefined());
  await act(async () => finishOldRead([task]));
  expect(client.getQueryData(listKey)).toEqual(expected);
  expect(await sidebar.findByRole("button", { name: saved.name })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  await act(async () => finishRefresh(expected));
});

it("refreshes immediately after a save conflict and ignores run-only task metadata", async () => {
  const client = mount("en");
  fireEvent.click(await screen.findByRole("button", { name: "Deploy" }));
  const input = await screen.findByRole("textbox", { name: createTranslator("en")("ssh.tasks.editor.name") });
  fireEvent.change(input, { target: { value: "Draft" } });
  act(() => client.setQueryData(["ssh-task", "workspace", "task"], {
    task: { ...task, sortOrder: 9, updatedAt: "later" }, steps: [], detectedInputs: [],
    localBinding: { taskId: "task", workspaceId: "workspace", defaultConnectionId: null, lastUsedConnectionId: "recent", createdAt: "now", updatedAt: "later" },
  }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  vi.mocked(commands.getSshTask).mockResolvedValue({ task: { ...task, name: "External" }, steps: [], localBinding: null, detectedInputs: [] });
  vi.mocked(commands.saveSshTask).mockRejectedValue({ code: "ROW_CONFLICT", message: "changed" });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/Your draft is retained/)).toBeInTheDocument();
  expect(input).toHaveValue("Draft");
  expect(commands.getSshTask).toHaveBeenCalledTimes(2);
});

it.each(["en", "zh-CN"] as const)("distinguishes a task list failure from an empty workspace and retries (%s)", async (locale) => {
  vi.mocked(commands.listSshTasks).mockRejectedValueOnce(new Error("offline"));
  mount(locale);
  const t = createTranslator(locale);
  const sidebar = within(screen.getByRole("complementary", { name: "Task sidebar" }));
  expect(await sidebar.findByRole("alert")).toHaveTextContent(locale === "en" ? "Unable to load SSH tasks." : "无法加载 SSH Tasks。");
  expect(screen.queryByText(t("ssh.tasks.list.emptyTitle"))).not.toBeInTheDocument();
  fireEvent.click(sidebar.getByRole("button", { name: t("ssh.tasks.actions.retry") }));
  expect(await sidebar.findByRole("button", { name: "Deploy" })).toBeInTheDocument();
  expect(sidebar.queryByRole("alert")).not.toBeInTheDocument();
  expect(commands.listSshTasks).toHaveBeenCalledTimes(2);
});

it.each(["en", "zh-CN"] as const)("localizes task detail failures and retries without closing the tab (%s)", async (locale) => {
  vi.mocked(commands.getSshTask).mockRejectedValueOnce({ code: "IO", message: "offline" });
  mount(locale);
  const t = createTranslator(locale);
  fireEvent.click(await screen.findByRole("button", { name: "Deploy" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(locale === "en" ? "Unable to load this SSH task." : "无法加载此 SSH Task。");
  expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: t("ssh.tasks.actions.retry") }));
  expect(await screen.findByRole("textbox", { name: t("ssh.tasks.editor.name") })).toHaveValue("Deploy");
  expect(commands.getSshTask).toHaveBeenCalledTimes(2);
});

it.each(["en", "zh-CN"] as const)("distinguishes a history failure from no runs and retries (%s)", async (locale) => {
  vi.mocked(commands.listSshTaskRuns).mockRejectedValueOnce(new Error("offline")).mockResolvedValue([run]);
  mount(locale);
  const t = createTranslator(locale);
  fireEvent.click(await screen.findByRole("button", { name: "Deploy" }));
  await screen.findByRole("textbox", { name: t("ssh.tasks.editor.name") });
  fireEvent.click(screen.getByRole("radio", { name: t("ssh.tasks.tabs.history") }));
  expect(await screen.findByRole("alert")).toHaveTextContent(locale === "en" ? "Unable to load task history." : "无法加载运行历史。");
  expect(screen.queryByText(t("ssh.tasks.history.empty"))).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: t("ssh.tasks.actions.retry") }));
  expect(await screen.findByText("Connection refused")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(commands.listSshTaskRuns).toHaveBeenCalledTimes(2);
});

it.each(["en", "zh-CN"] as const)("creates the Docker example in the selected language (%s)", async (locale) => {
  vi.mocked(commands.listSshTasks).mockResolvedValue([]);
  mount(locale);
  const t = createTranslator(locale);
  fireEvent.click(await within(screen.getByRole("main")).findByRole("button", { name: t("ssh.tasks.actions.dockerExample") }));
  expect(await screen.findByRole("textbox", { name: t("ssh.tasks.editor.name") })).toHaveValue(locale === "en" ? "Docker Image Export" : "Docker 镜像导出");
});

it("settles an MCP-owned output panel after switching tasks and clearing its history", async () => {
  const other = { ...task, id: "other", name: "Build" };
  const running: commands.SshTaskRun = { ...run, status: "running", errorMessage: null };
  const interrupted = { ...run, finishedAt: "2026-10-22T00:01:00Z", errorMessage: "SSH_TASK_RUN_INTERRUPTED" };
  let external = running;
  vi.mocked(commands.listSshTasks).mockResolvedValue([task, other]);
  vi.mocked(commands.getSshTask).mockImplementation(async (_, id) => ({
    task: id === task.id ? task : other, steps: [], localBinding: null, detectedInputs: [],
  }));
  vi.mocked(commands.listSshTaskRuns).mockImplementation(async (_, id) => id === task.id ? [external] : []);
  const client = mount("en");
  const t = createTranslator("en");
  fireEvent.click(await screen.findByRole("button", { name: task.name }));
  fireEvent.click(await screen.findByRole("radio", { name: t("ssh.tasks.tabs.history") }));
  fireEvent.click(await screen.findByRole("button", { name: /run\.log/ }));
  expect(await screen.findByRole("button", { name: t("ssh.tasks.actions.cancelRun") })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: other.name }));
  expect(await screen.findByRole("textbox", { name: t("ssh.tasks.editor.name") })).toHaveValue(other.name);
  fireEvent.click(screen.getByRole("radio", { name: t("ssh.tasks.tabs.history") }));
  expect(await screen.findByText(t("ssh.tasks.history.empty"))).toBeInTheDocument();
  external = interrupted;
  await screen.findByText(t("ssh.tasks.run.interrupted"), {}, { timeout: 4_000 });
  act(() => client.setQueryData(["ssh-task-runs", task.workspaceId, task.id], []));
  expect(screen.queryByRole("button", { name: t("ssh.tasks.actions.cancelRun") })).not.toBeInTheDocument();
  expect(screen.getByText(t("ssh.tasks.run.interrupted"))).toBeInTheDocument();
  expect(screen.getByText(t("ssh.tasks.history.empty"))).toBeInTheDocument();
});

it("confirms a missing running row before closing its output", async () => {
  const running: commands.SshTaskRun = { ...run, status: "running", errorMessage: null };
  vi.mocked(commands.listSshTaskRuns).mockResolvedValue([running]);
  const client = mount("en");
  const t = createTranslator("en");
  fireEvent.click(await screen.findByRole("button", { name: task.name }));
  fireEvent.click(await screen.findByRole("radio", { name: t("ssh.tasks.tabs.history") }));
  fireEvent.click(await screen.findByRole("button", { name: /run\.log/ }));
  const cancel = await screen.findByRole("button", { name: t("ssh.tasks.actions.cancelRun") });
  const key = ["ssh-task-runs", task.workspaceId, task.id];
  act(() => client.setQueryData(key, []));
  await waitFor(() => expect(client.getQueryData(key)).toEqual([running]));
  expect(cancel).toBeInTheDocument();
  vi.mocked(commands.listSshTaskRuns).mockResolvedValue([]);
  await act(async () => { await client.invalidateQueries({ queryKey: key }); });
  await waitFor(() => expect(cancel).not.toBeInTheDocument());
});
