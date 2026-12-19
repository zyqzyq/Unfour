// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setActiveWorkspace, type WorkspaceState } from "@unfour/command-client";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { useDesktopNavigation } from "./useDesktopNavigation";

const feedback = vi.hoisted(() => ({ handleError: vi.fn() }));
vi.mock("@unfour/ui", () => ({ useFeedbackErrorHandler: () => feedback.handleError }));
vi.mock("@unfour/command-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@unfour/command-client")>(), setActiveWorkspace: vi.fn(),
}));

const previousState: WorkspaceState = { activeWorkspaceId: "one", workspaces: [{
  id: "one", name: "One", isDefault: true, environmentType: "dev", mcpPolicy: "auto",
  createdAt: "", updatedAt: "", deletedAt: null, lastOpenedAt: null, revision: 1,
}] };
function mount() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  queryClient.setQueryData(["workspaces"], previousState);
  const setActiveTab = vi.fn();
  const preloadFeature = vi.fn().mockResolvedValue(undefined);
  const tabs = [{ id: "ssh-main", kind: "ssh" as const, title: "SSH" }];
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const hook = renderHook(() => useDesktopNavigation({
    activeWorkspace: previousState.workspaces[0], activeEnvironmentId: "dev",
    tabs, setActiveTab, preloadFeature,
  }), { wrapper });
  return { ...hook, queryClient, setActiveTab, preloadFeature };
}
beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaceStore.getState().setActiveWorkspace("one");
});
afterEach(cleanup);

it("keeps workspace activation stable when the shell receives feature slot updates", () => {
  const { result, rerender, queryClient } = mount();
  const activate = result.current.handleActivateWorkspace;
  // Database publishes its status bar back into shell state. That render must
  // not replace extensionContext.activateWorkspace and republish the same slot.
  rerender();
  expect(result.current.handleActivateWorkspace).toBe(activate);
  act(() => result.current.handleManageVariables());
  act(() => result.current.setVariableManagerDirty(true));
  const guardedActivate = result.current.handleActivateWorkspace;
  expect(guardedActivate).not.toBe(activate);
  rerender();
  expect(result.current.handleActivateWorkspace).toBe(guardedActivate);
  act(() => guardedActivate("two"));
  expect(result.current.pendingLeave).toEqual({ kind: "activate-workspace", workspaceId: "two" });
  expect(setActiveWorkspace).not.toHaveBeenCalled();
  queryClient.clear();
});

it("keeps dirty variables until workspace leave is confirmed, including after cancellation", async () => {
  vi.mocked(setActiveWorkspace).mockResolvedValue({ ...previousState, activeWorkspaceId: "two" });
  const { result, queryClient } = mount();
  act(() => result.current.handleManageVariables());
  const request = result.current.variableManagerRequest;
  act(() => result.current.setVariableManagerDirty(true));
  act(() => result.current.handleActivateWorkspace("two"));
  expect(result.current.variableManagerOpen).toBe(true);
  expect(setActiveWorkspace).not.toHaveBeenCalled();
  act(() => result.current.cancelLeave());
  act(() => result.current.handleManageVariables());
  expect(result.current.variableManagerRequest).toBe(request);
  act(() => result.current.handleActivateWorkspace("two"));
  act(() => result.current.confirmLeave());
  await waitFor(() => expect(queryClient.getQueryData<WorkspaceState>(["workspaces"])?.activeWorkspaceId).toBe("two"));
  expect(setActiveWorkspace).toHaveBeenCalledTimes(1);
  expect(result.current.variableManagerOpen).toBe(false);
  expect(result.current.pendingLeave).toBeNull();
  queryClient.clear();
});

it.each([false, true])("preserves optimistic workspace activation and rollback (failure=%s)", async (failure) => {
  let resolve!: (value: WorkspaceState) => void;
  let reject!: (reason: Error) => void;
  vi.mocked(setActiveWorkspace).mockReturnValue(new Promise((done, fail) => { resolve = done; reject = fail; }));
  const { result, queryClient } = mount();
  act(() => result.current.handleActivateWorkspace("one"));
  expect(setActiveWorkspace).not.toHaveBeenCalled();
  act(() => result.current.handleActivateWorkspace("two"));
  await waitFor(() => expect(useWorkspaceStore.getState().activeWorkspaceId).toBe("two"));
  expect(queryClient.getQueryData<WorkspaceState>(["workspaces"])?.activeWorkspaceId).toBe("two");
  act(() => result.current.handleActivateWorkspace("three"));
  expect(setActiveWorkspace).toHaveBeenCalledTimes(1);
  await act(async () => {
    if (failure) reject(new Error("activation failed"));
    else resolve({ ...previousState, activeWorkspaceId: "two" });
  });
  await waitFor(() => expect(useWorkspaceStore.getState().activeWorkspaceId).toBe(failure ? "one" : "two"));
  expect(queryClient.getQueryData<WorkspaceState>(["workspaces"])?.activeWorkspaceId).toBe(failure ? "one" : "two");
  expect(feedback.handleError).toHaveBeenCalledTimes(failure ? 1 : 0);
  queryClient.clear();
});

it("preloads a module while keeping the dirty manager until its leave is confirmed", () => {
  const { result, queryClient, setActiveTab, preloadFeature } = mount();
  act(() => result.current.handleManageVariables());
  act(() => result.current.setVariableManagerDirty(true));
  act(() => result.current.handleSelectModule("ssh-main"));
  expect(preloadFeature).toHaveBeenCalledWith("ssh");
  expect(setActiveTab).not.toHaveBeenCalled();
  act(() => result.current.confirmLeave());
  expect(setActiveTab).toHaveBeenCalledWith("ssh-main");
  expect(result.current.variableManagerOpen).toBe(false);
  queryClient.clear();
});

it("protects a hidden Flow and composes with variable protection without blocking module changes", async () => {
  vi.mocked(setActiveWorkspace).mockResolvedValue({ ...previousState, activeWorkspaceId: "two" });
  const { result, setActiveTab, queryClient } = mount();
  act(() => result.current.setFlowDirty(true));
  act(() => result.current.handleSelectModule("ssh-main"));
  expect(setActiveTab).toHaveBeenCalledWith("ssh-main");
  act(() => result.current.handleManageVariables());
  act(() => result.current.setVariableManagerDirty(true));
  act(() => result.current.handleActivateWorkspace("two"));
  expect(setActiveWorkspace).not.toHaveBeenCalled();
  act(() => result.current.cancelLeave());
  expect(result.current.flowDirty).toBe(true);
  expect(result.current.variableManagerOpen).toBe(true);
  act(() => result.current.handleActivateWorkspace("two"));
  act(() => result.current.confirmLeave());
  await waitFor(() => expect(setActiveWorkspace).toHaveBeenCalledWith("two", expect.anything()));
  queryClient.clear();
});

it("gates lifecycle commands before they can create/delete and switch the backend workspace", () => {
  const { result, queryClient } = mount();
  const lifecycle = vi.fn();
  act(() => result.current.setFlowDirty(true));
  act(() => result.current.requestWorkspaceLeave(lifecycle));
  expect(lifecycle).not.toHaveBeenCalled();
  act(() => result.current.cancelLeave());
  expect(lifecycle).not.toHaveBeenCalled();
  act(() => result.current.requestWorkspaceLeave(lifecycle));
  act(() => result.current.confirmLeave());
  expect(lifecycle).toHaveBeenCalledTimes(1);
  queryClient.clear();
});

it("keeps a close decision scoped to the requested action, rechecks saves and cleans up guards", () => {
  const { result, queryClient } = mount();
  const close = vi.fn();
  const next = vi.fn();
  let busy = false;
  const unregister = result.current.guards.api((reason) => reason === "window"
    ? [{ workspaceId: "one", label: "Request", busy }] : []);
  act(() => result.current.requestWorkspaceLeave(next));
  expect(next).toHaveBeenCalledOnce();
  act(() => result.current.requestWindowClose(close));
  act(() => result.current.requestWindowClose(next));
  expect(close).not.toHaveBeenCalled();
  busy = true;
  act(() => result.current.confirmLeave());
  expect(result.current.leaveItems[0].busy).toBe(true);
  expect(close).not.toHaveBeenCalled();
  busy = false;
  act(() => result.current.cancelLeave());
  act(() => result.current.requestWindowClose(close));
  act(() => result.current.confirmLeave());
  expect(next).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  unregister();
  act(() => result.current.requestWindowClose(close));
  expect(close).toHaveBeenCalledTimes(2);
  queryClient.clear();
});

it("protects variables and Flow when reviewing an item would unmount the current editor", () => {
  const { result, queryClient } = mount();
  const close = vi.fn();
  const review = vi.fn();
  result.current.guards.api((reason) => reason === "window" ? [{ workspaceId: "two", label: "Request", review }] : []);
  act(() => result.current.handleManageVariables());
  act(() => { result.current.setVariableManagerDirty(true); result.current.setFlowDirty(true); });
  act(() => result.current.requestWindowClose(close));
  const items = result.current.leaveItems;
  expect(items.map((item) => item.module)).toEqual(["variables", "flow", "api"]);
  expect(items.map(result.current.canReview)).toEqual([true, false, false]);
  act(() => result.current.reviewItem(items[2]));
  expect(review).not.toHaveBeenCalled();
  act(() => result.current.reviewItem(items[0]));
  expect(result.current.variableManagerOpen).toBe(true);
  expect(result.current.flowDirty).toBe(true);
  expect(close).not.toHaveBeenCalled();
  expect(setActiveWorkspace).not.toHaveBeenCalled();
  queryClient.clear();
});

it("requires a fresh confirmation when another draft has reused the displayed label", () => {
  const { result, queryClient } = mount();
  const close = vi.fn();
  let ids = ["A"];
  result.current.guards.ssh(() => ids.map((id) => ({ id, workspaceId: "one", label: "Deploy" })));
  act(() => result.current.requestWindowClose(close));
  ids = ["B"];
  act(() => result.current.confirmLeave());
  expect(close).not.toHaveBeenCalled();
  expect(result.current.leaveItems[0].id).toBe("B");
  ids = ["B", "C"];
  act(() => result.current.confirmLeave());
  expect(close).not.toHaveBeenCalled();
  expect(result.current.leaveItems).toHaveLength(2);
  act(() => result.current.confirmLeave());
  expect(close).toHaveBeenCalledOnce();
  queryClient.clear();
});

it("does not invoke a stale review callback for a tab that has started saving", () => {
  const { result, queryClient } = mount();
  const review = vi.fn();
  let busy = false;
  result.current.guards.api(() => [{ id: "A", workspaceId: "one", label: "Request", review, busy }]);
  act(() => result.current.requestWindowClose(vi.fn()));
  busy = true;
  act(() => result.current.reviewItem(result.current.leaveItems[0]));
  expect(review).not.toHaveBeenCalled();
  expect(result.current.leaveItems[0].busy).toBe(true);
  queryClient.clear();
});

it("returns to an active naming dialog before reviewing any other tab", () => {
  const { result, queryClient } = mount();
  const name = vi.fn();
  const other = vi.fn();
  result.current.guards.api(() => [
    { id: "A", workspaceId: "one", label: "Request", review: name, exclusive: true },
    { id: "B", workspaceId: "one", label: "Other", review: other },
  ]);
  act(() => result.current.requestWindowClose(vi.fn()));
  const items = result.current.leaveItems;
  expect(items.map(result.current.canReview)).toEqual([true, false]);
  act(() => result.current.reviewItem(items[1]));
  expect(other).not.toHaveBeenCalled();
  act(() => result.current.reviewItem(items[0]));
  expect(name).toHaveBeenCalledOnce();
  expect(result.current.pendingLeave).toBeNull();
  queryClient.clear();
});

it("preserves the variable editor when a workspace lifecycle action does not switch workspaces", () => {
  const { result, queryClient } = mount();
  const action = vi.fn();
  act(() => result.current.handleManageVariables());
  act(() => result.current.setVariableManagerDirty(true));
  act(() => result.current.requestWorkspaceLeave(action));
  act(() => result.current.confirmLeave());
  expect(action).toHaveBeenCalledOnce();
  expect(result.current.variableManagerOpen).toBe(true);
  act(() => result.current.requestWindowClose(vi.fn()));
  expect(result.current.leaveItems).toMatchObject([{ module: "variables" }]);
  queryClient.clear();
});

it("blocks deletion on the affected workspace only and dismisses the underlying dialog on review", () => {
  const { result, queryClient, setActiveTab } = mount();
  const remove = vi.fn();
  const review = vi.fn();
  const dismiss = vi.fn();
  result.current.guards.ssh((reason) => reason === "delete" ? [{ workspaceId: "one", label: "SSH task", review }] : []);
  act(() => result.current.requestWorkspaceLeave(remove, { deleting: true, onReview: dismiss }));
  expect(remove).not.toHaveBeenCalled();
  act(() => result.current.reviewItem(result.current.leaveItems[0]));
  expect(dismiss).toHaveBeenCalledOnce();
  expect(review).toHaveBeenCalledOnce();
  expect(setActiveTab).toHaveBeenCalledWith("ssh-main");
  expect(remove).not.toHaveBeenCalled();
  queryClient.clear();
});

it("keeps the window open during variable and Flow saves and allows a clean retry", () => {
  const { result, queryClient } = mount();
  const close = vi.fn();
  act(() => result.current.handleManageVariables());
  act(() => { result.current.setFlowSaving(true); result.current.setVariableManagerSaving(true); });
  act(() => result.current.requestWindowClose(close));
  expect(result.current.leaveItems).toMatchObject([{ module: "variables", busy: true }, { module: "flow", busy: true }]);
  act(() => result.current.confirmLeave());
  expect(close).not.toHaveBeenCalled();
  act(() => { result.current.cancelLeave(); result.current.setFlowSaving(false); result.current.setVariableManagerSaving(false); });
  act(() => result.current.requestWindowClose(close));
  expect(close).toHaveBeenCalledOnce();
  queryClient.clear();
});
