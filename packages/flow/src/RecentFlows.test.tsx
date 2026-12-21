// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { flow, flowPageView, mount, run, summary } from "./FlowPage.test.fixture";
import type { RegisterLeaveGuard } from "@unfour/workspace-core";
import * as commands from "@unfour/command-client";

const recent: commands.RecentFlowRun = {
  ...summary(run), status: "succeeded", definitionRevision: 2, conditions: [false], otherChecks: false,
};

it("observes an external run after an initially idle recent list, without owning it", async () => {
  let guard!: Parameters<RegisterLeaveGuard>[0];
  const registerLeaveGuard: RegisterLeaveGuard = (read) => { guard = read; return () => {}; };
  const client = new QueryClient();
  vi.mocked(commands.listRecentFlowRuns).mockResolvedValueOnce([]).mockResolvedValue([recent]);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  try {
    render(flowPageView(client, { registerLeaveGuard }));
    await screen.findByRole("list", { name: "Recent Flows" });
    await act(() => vi.advanceTimersByTimeAsync(5100));
    expect(await screen.findByText("Condition not met")).toBeVisible();
    expect(guard("window")).toEqual([]);
    expect(commands.getFlowRun).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("follows only this window's launches through workspace changes and failed status reads", async () => {
  let guard!: Parameters<RegisterLeaveGuard>[0];
  const registerLeaveGuard: RegisterLeaveGuard = (read) => { guard = read; return () => {}; };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let finish!: (run: commands.FlowRun) => void;
  vi.mocked(commands.runFlow).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const view = render(flowPageView(client, { registerLeaveGuard }));
  fireEvent.click(await screen.findByText("Release"));
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  fireEvent.change(screen.getByLabelText("version", { exact: true }), { target: { value: "42" } });
  fireEvent.click(screen.getByRole("button", { name: "Run" }));
  await waitFor(() => expect(guard("window")).toMatchObject([{ workspaceId: "ws", id: expect.any(String), running: true }]));
  view.rerender(flowPageView(client, { workspaceId: "other", active: false, registerLeaveGuard }));
  await act(async () => finish(run));
  const owned = [{ workspaceId: "ws", id: run.id }];
  await waitFor(() => expect(guard("window")).toMatchObject(owned));
  expect(guard("delete")).toEqual([]);
  expect(guard("workspace")).toEqual([]);
  const queryKey = ["flow-run", "ws", run.id];
  vi.mocked(commands.getFlowRun).mockRejectedValueOnce(new Error("unavailable"));
  await act(async () => { await client.refetchQueries({ queryKey }); });
  expect(guard("window")).toMatchObject(owned);
  vi.mocked(commands.getFlowRun).mockResolvedValue({ ...run, status: "succeeded" });
  await act(async () => { await client.refetchQueries({ queryKey }); });
  await waitFor(() => expect(guard("window")).toEqual([]));
});

it("shows execution, condition and revision separately, fetching only the chosen snapshot on demand", async () => {
  vi.mocked(commands.listRecentFlowRuns).mockResolvedValue([recent]);
  vi.mocked(commands.getFlowRun).mockResolvedValue({ ...run, status: "succeeded", definition: { ...flow, revision: 2 } });
  const expand = vi.fn();
  render(flowPageView(new QueryClient(), { onExpandSidebar: expand }));
  const list = within(await screen.findByRole("list", { name: "Recent Flows" }));
  expect(list.getByText("Succeeded")).toBeVisible();
  expect(list.getByText("Condition not met")).toBeVisible();
  expect(list.getByText(/Last run used r2.*r3/)).toBeVisible();
  expect(commands.listFlowRuns).not.toHaveBeenCalled();
  expect(commands.getFlowRun).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
  expect(expand).toHaveBeenCalledOnce();
  fireEvent.click(list.getByRole("button", { name: "View last run · Release" }));
  expect(await screen.findByText("Viewing run")).toBeVisible();
  expect(commands.getFlowRun).toHaveBeenCalledWith("ws", run.id);
  expect(commands.runFlow).not.toHaveBeenCalled();
  expect(commands.saveFlow).not.toHaveBeenCalled();
});

it("offers at most three current definitions and drops missing or foreign targets even with identical names", async () => {
  const definitions = [1, 2, 3, 4].map((i) => ({ ...flow, id: String(i), name: "Orders", revision: i }));
  vi.mocked(commands.listFlows).mockResolvedValue([{ ...flow, workspaceId: "other" }, ...definitions]);
  vi.mocked(commands.listRecentFlowRuns).mockResolvedValue([
    recent, { ...recent, flowId: "missing" }, { ...recent, flowId: "4", definitionRevision: 4, conditions: [] },
  ]);
  mount();
  const list = within(await screen.findByRole("list", { name: "Recent Flows" }));
  expect(list.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.queryByText(flow.name)).not.toBeInTheDocument();
  expect(list.getAllByText(/Orders · r/).map((node) => node.textContent)).toEqual(["Orders · r4", "Orders · r1", "Orders · r2"]);
  expect(list.getAllByText("No check condition set")).toHaveLength(1);
  fireEvent.click(list.getAllByRole("button", { name: "Edit definition · Orders" })[0]);
  expect(screen.getByLabelText("Flow name")).toHaveValue("Orders");
  expect(commands.getFlowRun).not.toHaveBeenCalled();
  expect(commands.runFlow).not.toHaveBeenCalled();
});

it("skips hidden lookups and keeps definitions accessible when recent history fails", async () => {
  vi.mocked(commands.listRecentFlowRuns).mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue([recent]);
  const client = new QueryClient();
  const view = render(flowPageView(client, { active: false }));
  await screen.findByText("Release");
  expect(commands.listRecentFlowRuns).not.toHaveBeenCalled();
  view.rerender(flowPageView(client, { active: true }));
  const error = await screen.findByText(/Could not load recent runs/);
  expect(screen.getByRole("button", { name: "Edit definition · Release" })).toBeEnabled();
  fireEvent.click(within(error).getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Condition not met")).toBeVisible();
  expect(commands.getFlowRun).not.toHaveBeenCalled();
});
