// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@unfour/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiHistoryTree } from "./ApiHistoryTree";
import { ApiClientSidebar } from "./ApiClientSidebar";

vi.mock("@unfour/command-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@unfour/command-client")>()),
  createApiCollection: vi.fn(),
  createApiCollectionFolder: vi.fn(),
  deleteApiCollection: vi.fn(),
  deleteApiCollectionFolder: vi.fn(),
  deleteApiRequest: vi.fn(),
  duplicateApiRequest: vi.fn(),
  listApiCollections: vi.fn(),
  listApiCollectionFolders: vi.fn(),
  listApiHistoryPage: vi.fn(),
  listSavedApiRequests: vi.fn(),
  moveApiCollectionFolder: vi.fn(),
  moveApiRequest: vi.fn(),
  renameApiCollection: vi.fn(),
  renameApiCollectionFolder: vi.fn(),
  reorderApiCollectionFolders: vi.fn(),
  reorderApiRequests: vi.fn(),
  updateApiRequest: vi.fn(),
}));

import {
  listApiCollections,
  listApiCollectionFolders,
  listApiHistoryPage,
  listSavedApiRequests,
  type ApiHistoryPage,
  type ApiHistorySummary,
} from "@unfour/command-client";

const listCollectionsMock = vi.mocked(listApiCollections);
const listFoldersMock = vi.mocked(listApiCollectionFolders);
const listSavedMock = vi.mocked(listSavedApiRequests);
const listHistoryMock = vi.mocked(listApiHistoryPage);

function summary(id: string, name: string, workspaceId = "ws-1"): ApiHistorySummary {
  return {
    id, name, workspaceId, method: "GET", status: 200, durationMs: 12,
    url: `https://example.test/${id}`,
    createdAt: "2026-06-15T00:00:00Z", updatedAt: "2026-06-15T00:00:00Z",
  };
}

const firstPage = Array.from({ length: 50 }, (_, index) => summary(String(99 - index), `Entry ${index + 1}`));
const nextCursor = { id: firstPage[49].id, createdAt: firstPage[49].createdAt };
const olderEntry = summary("49", "Older entry");

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nProvider initialLocale="en">
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </I18nProvider>
    );
  }
  return { client, Wrapper };
}

function renderSidebar(overrides: Partial<Parameters<typeof ApiClientSidebar>[0]> = {}) {
  const props = {
    onNewRequest: vi.fn(),
    onOpenIntent: vi.fn(),
    selectedId: null,
    workspaceId: "ws-1",
    ...overrides,
  };
  const { client, Wrapper } = createWrapper();
  const { rerender } = render(<ApiClientSidebar {...props} />, { wrapper: Wrapper });
  return {
    ...props, queryClient: client,
    switchWorkspace: (id: string) => rerender(<ApiClientSidebar {...props} workspaceId={id} />),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  listCollectionsMock.mockResolvedValue([]);
  listFoldersMock.mockResolvedValue([]);
  listSavedMock.mockResolvedValue([]);
  listHistoryMock.mockResolvedValue({ items: [], nextCursor: null });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

describe("ApiClientSidebar", () => {
  it("localizes relative history groups", () => {
    const today = { ...olderEntry, createdAt: new Date().toISOString() };
    render(
      <I18nProvider initialLocale="zh-CN">
        <ApiHistoryTree items={[today]} onOpenIntent={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByText("今天")).toBeVisible();
  });

  it.each(["collections", "history"])("finds the 51st row directly from %s and clears the filter", async (tab) => {
    listHistoryMock.mockImplementation(async (_, query) => query?.search === "Older entry"
      ? { items: [olderEntry], nextCursor: null }
      : { items: firstPage, nextCursor });
    const { onOpenIntent } = renderSidebar();
    expect(listHistoryMock).not.toHaveBeenCalled();
    const open = tab === "history" ? "History" : "Expand request history";
    fireEvent.click(screen.getByRole("button", { name: open }));
    expect(await screen.findByText("Loaded 50 · More available")).toBeVisible();
    expect(screen.queryByText("Older entry")).toBeNull();
    expect(screen.getByText(/All workspace history/)).toBeVisible();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "  Older entry " } });
    expect(screen.queryByText("Entry 1")).toBeNull();
    fireEvent.click(await screen.findByText("Older entry"));
    expect(onOpenIntent).toHaveBeenCalledWith(expect.objectContaining({ historyId: olderEntry.id, kind: "history" }));
    expect(listHistoryMock).toHaveBeenLastCalledWith("ws-1", { search: "Older entry", cursor: null, limit: 50 });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
    expect(await screen.findByText("Entry 1")).toBeVisible();
  });

  it.each(["collections", "history"])("retries the same cursor in %s without losing rows or input", async (tab) => {
    const { queryClient } = renderSidebar();
    const open = tab === "history" ? "History" : "Expand request history";
    fireEvent.click(screen.getByRole("button", { name: open }));
    await screen.findByText(/Send a request to build history/);
    listHistoryMock
      .mockResolvedValueOnce({ items: firstPage, nextCursor })
      .mockRejectedValueOnce(new Error("private data"))
      .mockResolvedValueOnce({ items: [olderEntry], nextCursor: null });
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "entry" } });
    const loadMore = await screen.findByRole("button", { name: "Load more" });
    if (tab === "collections") expect(screen.getByText("Matches: 50+")).toBeVisible();
    fireEvent.click(loadMore);
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load request history.");
    expect(screen.queryByText("private data")).toBeNull();
    expect(screen.getByText("Entry 1")).toBeVisible();
    expect(input).toHaveValue("entry");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Older entry")).toBeVisible();
    expect(screen.getAllByText("Entry 1")).toHaveLength(1);
    if (tab === "collections") expect(screen.getByText("Matches: 51")).toBeVisible();
    expect(screen.queryByText("Load more")).toBeNull();
    const pageCall = ["ws-1", { search: "entry", cursor: nextCursor, limit: 50 }];
    expect(listHistoryMock.mock.calls.slice(-2)).toEqual([pageCall, pageCall]);

    listHistoryMock.mockResolvedValue({ items: [summary("100", "New entry")], nextCursor: null });
    await queryClient.invalidateQueries({ queryKey: ["api-history", "ws-1"] });
    expect(await screen.findByText("New entry")).toBeVisible();
    expect(screen.queryByText("Older entry")).toBeNull();
    expect(input).toHaveValue("entry");
  });

  it("keeps each tab's filter and ignores late pages when switching workspaces", async () => {
    let resolveOld!: (value: ApiHistoryPage) => void;
    listHistoryMock.mockImplementation(async (workspace, query) => {
      if (query?.search === "slow") return new Promise((resolve) => { resolveOld = resolve; });
      return { items: [summary("h", `Row for ${workspace}`, workspace)], nextCursor: null };
    });
    const { switchWorkspace } = renderSidebar();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "collection" } });
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const historyInput = screen.getByRole("textbox", { name: "Search request history" });
    expect(historyInput).toHaveValue("");
    fireEvent.change(historyInput, { target: { value: "slow" } });
    await waitFor(() => expect(resolveOld).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Collections" }));
    expect(screen.getByRole("textbox")).toHaveValue("collection");
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByRole("textbox")).toHaveValue("slow");
    switchWorkspace("ws-2");
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(await screen.findByText("Row for ws-2")).toBeVisible();
    await act(async () => resolveOld({ items: [olderEntry], nextCursor: null }));
    expect(screen.queryByText("Older entry")).toBeNull();
    expect(screen.getByText("Row for ws-2")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Collections" }));
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("rejects a page whose summaries belong to another workspace", async () => {
    listHistoryMock.mockResolvedValue({ items: [summary("h1", "Hidden", "ws-2")], nextCursor: null });
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load request history.");
    expect(screen.queryByText("Hidden")).toBeNull();
  });

  it("only reports zero history matches after a successful load", async () => {
    let failLoad!: (error: Error) => void;
    listHistoryMock.mockImplementationOnce(() => new Promise((_, reject) => { failLoad = reject; }));
    renderSidebar();
    fireEvent.change(screen.getByRole("textbox", { name: "Search API requests" }), { target: { value: "orders" } });
    fireEvent.click(screen.getByRole("button", { name: "Expand request history" }));
    expect(screen.getByText("Loading...")).toBeVisible();
    expect(screen.queryByText("Matches: 0")).toBeNull();

    await waitFor(() => expect(listHistoryMock).toHaveBeenCalledOnce());
    failLoad(new Error("offline"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load request history.");
    expect(screen.getByRole("textbox", { name: "Search API requests" })).toHaveValue("orders");
    expect(screen.queryByText("No matching requests in history")).toBeNull();
    expect(screen.queryByText("Matches: 0")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No matching requests in history")).toBeVisible();
    expect(screen.getByText("Matches: 0")).toBeVisible();
  });

  it("does not report a cached empty search while it refreshes, even when collapsed", async () => {
    renderSidebar();
    const search = screen.getByRole("textbox", { name: "Search API requests" });
    fireEvent.change(search, { target: { value: "orders" } });
    expect(await screen.findByText("Matches: 0")).toBeVisible();
    fireEvent.change(search, { target: { value: "" } });
    let refresh!: (value: ApiHistoryPage) => void;
    listHistoryMock.mockImplementationOnce(() => new Promise((resolve) => { refresh = resolve; }));
    fireEvent.change(search, { target: { value: "orders" } });
    expect(screen.queryByText("Matches: 0")).toBeNull();
    await waitFor(() => expect(refresh).toBeDefined());
    expect(screen.queryByText("Matches: 0")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand request history" }));
    expect(screen.queryByText("No matching requests in history")).toBeNull();
    await act(async () => refresh({ items: [summary("new", "Orders")], nextCursor: null }));
    expect(await screen.findByText("Orders")).toBeVisible();
  });

  it("keeps API navigation limited to collections and history", () => {
    renderSidebar();

    expect(screen.getByRole("button", { name: "Collections" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Environments" })).toBeNull();
  });

  it("switches to API history without opening workspace variable management", async () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText("Send a request to build history.")).toBeInTheDocument();
  });

  it("shows a loading state while history is fetching", () => {
    listHistoryMock.mockReturnValue(new Promise(() => undefined));
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText("Loading...")).toBeInTheDocument();
    expect(screen.queryByText("Send a request to build history.")).not.toBeInTheDocument();
  });

  it("shows a history error with retry when the first load fails", async () => {
    listHistoryMock.mockRejectedValue(new Error("offline"));
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "History" }));

    expect(await screen.findByText("Failed to load request history.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText("Send a request to build history.")).not.toBeInTheDocument();
  });

  it("retries a failed history load", async () => {
    listHistoryMock
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ items: [], nextCursor: null });
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Send a request to build history.")).toBeInTheDocument();
    expect(listHistoryMock).toHaveBeenCalledTimes(2);
  });

  it("keeps previously loaded history when a later refresh fails", async () => {
    listHistoryMock.mockResolvedValueOnce({ items: [summary("h1", "Health check")], nextCursor: null });
    const { queryClient } = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText("Health check")).toBeInTheDocument();

    listHistoryMock.mockRejectedValueOnce(new Error("offline"));
    await queryClient.refetchQueries({ queryKey: ["api-history", "ws-1"] });

    expect(await screen.findByText("Failed to load request history.")).toBeInTheDocument();
    expect(screen.getByText("Health check")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
