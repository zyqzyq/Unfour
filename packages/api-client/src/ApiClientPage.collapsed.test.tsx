// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { listApiHistoryPage, listSavedApiRequests, sendApiRequest, type ApiSavedRequest } from "@unfour/command-client";
import { FeedbackProvider, I18nProvider } from "@unfour/ui";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { ApiClientPage } from "./ApiClientPage";
import { resetApiRequestTabStore, useApiRequestTabStore } from "./model/api-request-tab-state";

vi.mock("@unfour/command-client", async (original) => ({
  ...await original<typeof import("@unfour/command-client")>(),
  listApiCollections: vi.fn().mockResolvedValue([]),
  listApiCollectionFolders: vi.fn().mockResolvedValue([]),
  listSavedApiRequests: vi.fn(),
  listApiHistoryPage: vi.fn(),
  listWorkspaceEnvironments: vi.fn().mockResolvedValue([]),
  getApiRoutes: vi.fn().mockResolvedValue({ request: { mode: "inherit" }, environment: { mode: "direct" }, effective: { mode: "direct" }, environmentId: null }),
  listSshConnections: vi.fn().mockResolvedValue([]),
  listTemporaryRoutes: vi.fn().mockResolvedValue([]),
  sendApiRequest: vi.fn(),
}));
vi.mock("./components/ApiRequestEditor", () => ({ ApiRequestEditor: () => null }));

afterEach(() => {
  cleanup();
  resetApiRequestTabStore();
  useWorkspaceStore.setState({ sidebarCollapsed: false });
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function saved(id: string, day: number): ApiSavedRequest {
  return {
    id, workspaceId: "ws", name: id, collectionId: "col", parentFolderId: null, sortOrder: 0,
    method: "POST", url: `https://example.test/private/${id}`, headersJson: "[]", queryJson: "[]",
    body: "private-body", bodyKind: "text", preRequestScript: null, postResponseScript: null,
    scriptSchemaVersion: 1, settingsJson: "{}", createdAt: "2026-10-01", updatedAt: `2026-10-0${day}`,
    deletedAt: null, revision: 1, syncStatus: "local", remoteId: null,
  };
}

function mount(restoreSavedRequestId: string | null = null) {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useWorkspaceStore.setState({ sidebarCollapsed: true });
  vi.mocked(listSavedApiRequests).mockResolvedValue([
    { ...saved("Newest", 6), workspaceId: "other", name: "Foreign" },
    { ...saved("Deleted", 5), deletedAt: "2026-10-06" },
    saved("Oldest", 1), saved("Third", 2), saved("Newest", 4), saved("Second", 3),
  ]);
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLocale="en">
        <FeedbackProvider>
          <ApiClientPage
            onActiveSavedRequestChange={onChange}
            onShellSidebarChange={vi.fn()}
            openIntent={null}
            restoreSavedRequestId={restoreSavedRequestId}
            workspaceId="ws"
          />
        </FeedbackProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  return onChange;
}

it("opens a recent workspace definition without loading history or sending", async () => {
  const onChange = mount("missing");
  const group = await screen.findByRole("group", { name: "Recently updated requests" });
  expect(within(group).getAllByRole("button").map((row) => row.textContent)).toEqual(["POSTNewest", "POSTSecond", "POSTThird"]);
  expect(group.outerHTML).not.toContain("private");
  expect(screen.getByRole("button", { name: "Send" })).toBeVisible();
  fireEvent.keyDown(window, { ctrlKey: true, key: "l" });
  expect(screen.getByLabelText("Request URL")).toHaveFocus();
  fireEvent.click(within(group).getByText("Newest"));
  expect(screen.getByRole("tab", { name: /Newest/ })).toHaveAttribute("aria-selected", "true");
  expect(onChange).toHaveBeenLastCalledWith("Newest");
  expect(screen.queryByText("Recently updated requests")).toBeNull();
  expect(listSavedApiRequests).toHaveBeenCalledOnce();
  expect(listApiHistoryPage).not.toHaveBeenCalled();
  expect(sendApiRequest).not.toHaveBeenCalled();
});

it("keeps the normal response pane while editing and while the sidebar is expanded", async () => {
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Show collections and history" }));
  expect(useWorkspaceStore.getState().sidebarCollapsed).toBe(false);
  expect(screen.getByText("No response yet")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Request URL"), { target: { value: "https://example.test/draft" } });
  act(() => useWorkspaceStore.getState().toggleSidebar());
  expect(screen.queryByText("Recently updated requests")).toBeNull();
  expect(screen.queryByText("Show collections and history")).toBeNull();
  expect(screen.getByLabelText("Request URL")).toHaveValue("https://example.test/draft");
  expect(screen.getByText("No response yet")).toBeVisible();
});

it("keeps recovery available after closing the only restored request", async () => {
  mount("Second");
  fireEvent.click(await screen.findByRole("button", { name: "Close Second" }));
  expect(screen.getByText("Recently updated requests")).toBeVisible();
  fireEvent.click(screen.getByText("Third"));
  expect(screen.getByRole("tab", { name: /Third/ })).toHaveAttribute("aria-selected", "true");
  expect(sendApiRequest).not.toHaveBeenCalled();
});

it("does not cover an in-flight request or its failure with recent requests", async () => {
  mount();
  await screen.findByText("Recently updated requests");
  const store = useApiRequestTabStore.getState();
  act(() => store.startTabSend("ws", "new:1", null, "execution"));
  expect(screen.queryByText("Recently updated requests")).toBeNull();
  act(() => store.failTabSend("ws", "new:1", "Request failed in fixture"));
  expect(screen.getByText("Request failed in fixture")).toBeVisible();
  expect(screen.queryByText("Recently updated requests")).toBeNull();
});
