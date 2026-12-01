// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { ApiCollection } from "@unfour/command-client";
import { LOCAL_DATA_LIST_STALE_TIME_MS } from "@unfour/command-client/local-data-policy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";

vi.mock("@unfour/command-client", () => ({
  createApiCollection: vi.fn(),
  deleteApiCollection: vi.fn(),
  listApiCollections: vi.fn(),
  renameApiCollection: vi.fn(),
  reorderApiCollections: vi.fn(),
}));

import {
  createApiCollection,
  deleteApiCollection,
  listApiCollections,
  renameApiCollection,
  reorderApiCollections,
} from "@unfour/command-client";
import { useApiCollections } from "./useApiCollections";

const listMock = vi.mocked(listApiCollections);
const createMock = vi.mocked(createApiCollection);
const renameMock = vi.mocked(renameApiCollection);
const deleteMock = vi.mocked(deleteApiCollection);

function collection(overrides: Partial<ApiCollection> = {}): ApiCollection {
  return { id: "col-1", name: "Default", ...overrides } as ApiCollection;
}

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.resetAllMocks());

describe("useApiCollections", () => {
  it("loads collections for the workspace", async () => {
    listMock.mockResolvedValue([collection({ id: "col-1" })]);

    const { result } = renderHook(() => useApiCollections("ws-1"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.collections).toHaveLength(1);
    expect(listMock).toHaveBeenCalledWith("ws-1");
  });

  it("does not query while the workspace id is empty", () => {
    renderHook(() => useApiCollections(""), { wrapper: createWrapper() });
    expect(listMock).not.toHaveBeenCalled();
  });

  it("reuses a hot remount, refetches on rename, and reads again after the freshness window", async () => {
    const started = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(started);
    try {
      let stored = collection();
      listMock.mockImplementation(async () => [stored]);
      renameMock.mockImplementation(async (_workspaceId, _id, name) => {
        stored = { ...stored, name };
        return stored;
      });
      const wrapper = createWrapper();
      const mount = () => renderHook(() => useApiCollections("ws-1"), { wrapper });
      const first = mount();
      await waitFor(() => expect(first.result.current.collections).toEqual([stored]));
      first.unmount();

      const returnedAt = started + LOCAL_DATA_LIST_STALE_TIME_MS - 1;
      clock.mockReturnValue(returnedAt);
      const reopened = mount();
      expect(reopened.result.current.collections).toEqual([stored]);
      expect(listMock).toHaveBeenCalledTimes(1);
      await act(async () => {
        await reopened.result.current.renameMut.mutateAsync({ id: stored.id, name: "Updated" });
      });
      await waitFor(() => expect(reopened.result.current.collections[0].name).toBe("Updated"));
      expect(listMock).toHaveBeenCalledTimes(2);
      reopened.unmount();

      stored = { ...stored, name: "Changed elsewhere" };
      clock.mockReturnValue(returnedAt + LOCAL_DATA_LIST_STALE_TIME_MS + 1);
      const later = mount();
      await waitFor(() => expect(later.result.current.collections[0].name).toBe("Changed elsewhere"));
      expect(listMock).toHaveBeenCalledTimes(3);
      later.unmount();
    } finally {
      clock.mockRestore();
    }
  });

  it("shares pending order across consumers and workspace switches, and submits only once", async () => {
    const first = collection({ id: "first", sortOrder: 0 });
    const second = collection({ id: "second", sortOrder: 1 });
    const other = collection({ id: "other", sortOrder: 0 });
    let stored = [first, second];
    listMock.mockImplementation(async (id) => id === "ws-1" ? stored : [other]);
    let finish!: () => void;
    vi.mocked(reorderApiCollections).mockImplementation(() => new Promise((resolve) => {
      finish = () => {
        stored = [{ ...second, sortOrder: 0 }, { ...first, sortOrder: 1 }];
        resolve(stored);
      };
    }));
    const wrapper = createWrapper();
    const sidebar = renderHook(() => useApiCollections("ws-1"), { wrapper });
    const dialog = renderHook((id: string) => useApiCollections(id), { initialProps: "ws-1", wrapper });
    await waitFor(() => expect(dialog.result.current.collections).toEqual([first, second]));
    act(() => {
      sidebar.result.current.reorderCollections(["second", "first"]);
      dialog.result.current.reorderCollections(["first", "second"]);
    });
    await waitFor(() => expect(dialog.result.current.collections.map((item) => item.id)).toEqual(["second", "first"]));
    expect(dialog.result.current.reorderPending).toBe(true);
    sidebar.unmount();
    dialog.rerender("ws-2");
    await waitFor(() => expect(dialog.result.current.collections).toEqual([other]));
    expect(dialog.result.current.reorderPending).toBe(false);
    dialog.rerender("ws-1");
    expect(dialog.result.current.reorderPending).toBe(true);
    const reopened = renderHook(() => useApiCollections("ws-1"), { wrapper });
    expect(reopened.result.current.reorderPending).toBe(true);
    act(() => reopened.result.current.reorderCollections(["first", "second"]));
    expect(reorderApiCollections).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await waitFor(() => expect(reopened.result.current.reorderPending).toBe(false));
    expect(reopened.result.current.collections).toEqual(stored);
    expect(dialog.result.current.collections).toEqual(stored);
  });

  it("wires create and rename mutations to their commands", async () => {
    listMock.mockResolvedValue([]);
    createMock.mockResolvedValue(collection({ id: "c2" }));
    renameMock.mockResolvedValue(collection({ id: "c1", name: "Renamed" }));

    const { result } = renderHook(() => useApiCollections("ws-1"), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    result.current.createMut.mutate("New");
    result.current.renameMut.mutate({ id: "c1", name: "Renamed", expectedUpdatedAt: "original-version" });

    await waitFor(() => expect(createMock).toHaveBeenCalledWith("ws-1", "New"));
    await waitFor(() =>
      expect(renameMock).toHaveBeenCalledWith("ws-1", "c1", "Renamed", "original-version"),
    );
  });

  it("refetches collections after deleting one", async () => {
    listMock.mockResolvedValue([collection({ id: "c1" })]);
    deleteMock.mockResolvedValue([]);

    const { result } = renderHook(() => useApiCollections("ws-1"), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(listMock).toHaveBeenCalledTimes(1);

    result.current.deleteMut.mutate("c1");

    await waitFor(() => expect(deleteMock).toHaveBeenCalledWith("ws-1", "c1"));
    // delete invalidates the collections query, triggering a refetch.
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
  });
});
