// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { useLayoutPersistence } from "./useLayoutPersistence";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn().mockResolvedValue(undefined),
  error: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@unfour/ui", () => ({ useFeedbackErrorHandler: () => mocks.error }));

afterEach(() => {
  cleanup();
  useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true);
  delete window.__TAURI_INTERNALS__;
  vi.useRealTimers();
});

function mountLayout(workspaceId: string) {
  vi.useFakeTimers();
  mocks.invoke.mockClear();
  window.__TAURI_INTERNALS__ = {};
  const store = useWorkspaceStore.getState();
  store.hydrateLayout(store.snapshotLayout(workspaceId));
  const client = new QueryClient();
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  const view = renderHook((id: string) => useLayoutPersistence(id), { initialProps: workspaceId, wrapper: Wrapper });
  return { store, client, ...view };
}

it("sends integer dimensions through command-client after fractional panel resizes", async () => {
  const { store, client, unmount } = mountLayout("ws-resized");

  act(() => {
    store.setModuleSidebarWidth("api", 350.75);
    store.setModuleSidebarWidth("ssh", 260.25);
    store.setModuleSidebarWidth("database", 400.5);
    store.setModuleSidebarWidth("flow", 290.5);
    store.setBottomPanelHeight(240.75);
    store.setRightInspectorWidth(310.25);
  });
  await act(() => vi.advanceTimersByTimeAsync(350));

  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith("workspace_layout_update", {
    workspaceId: "ws-resized",
    layout: expect.objectContaining({
      workspaceId: "ws-resized",
      sidebarWidths: { api: 351, ssh: 260, database: 401, flow: 291 },
      bottomPanelHeight: 241,
      rightInspectorWidth: 310,
    }),
  });
  expect(mocks.error).not.toHaveBeenCalled();
  unmount();
  client.clear();
});

it("records a saved request and explicit close without waiting for the panel resize debounce", async () => {
  const { store, client, unmount } = mountLayout("orders");
  act(() => store.setSelectedApiRequest("request"));
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => store.setSelectedApiRequest(null));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(mocks.invoke.mock.calls.map((args) => args[1].layout.selectedApiRequestId)).toEqual(["request", null]);
  unmount();
  client.clear();
});

it("saves a quick SSH selection independently of an earlier workspace's queued request writes", async () => {
  const { store, client, rerender, unmount } = mountLayout("orders");
  const other = store.snapshotLayout("other");
  let finish!: () => void;
  mocks.invoke.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  act(() => store.setSelectedApiRequest("request"));
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => store.setSelectedApiRequest(null));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(mocks.invoke).toHaveBeenCalledOnce();

  act(() => store.hydrateLayout(other));
  rerender("other");
  act(() => store.setSelectedSshConnection("server"));
  await act(() => vi.advanceTimersByTimeAsync(0));
  const writes = () => mocks.invoke.mock.calls.map(([, { layout }]) => [
    layout.workspaceId, layout.selectedApiRequestId, layout.selectedSshConnectionId,
  ]);
  expect(writes()).toEqual([["orders", "request", null], ["other", null, "server"]]);
  finish();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(writes()).toEqual([["orders", "request", null], ["other", null, "server"], ["orders", null, null]]);
  unmount();
  client.clear();
});
