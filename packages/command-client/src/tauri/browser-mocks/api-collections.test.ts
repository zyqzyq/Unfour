import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiCollection, ApiCollectionFolder, ApiSavedRequest } from "../../types";
import { reorderApiCollections } from "../api";
import { handleApiCollectionMock } from "./api-collections";
import { mockInvoke } from "./index";
import { mockState, mockStore } from "./state";
import { UNHANDLED } from "./types";

const initial = structuredClone({
  active: mockState.activeWorkspaceId, collections: mockStore.collections,
  folders: mockStore.collectionFolders, requests: mockStore.savedRequests,
});
const createdAt = "2026-01-01T00:00:00.000Z";
const updatedAt = "2026-01-02T00:00:00.000Z";

beforeEach(() => {
  mockState.activeWorkspaceId = "w1";
  mockStore.collections = [];
  mockStore.collectionFolders = [];
  mockStore.savedRequests = [];
  vi.useFakeTimers();
  vi.setSystemTime(new Date(createdAt));
});

afterEach(() => {
  const restored = structuredClone(initial);
  mockState.activeWorkspaceId = restored.active;
  mockStore.collections = restored.collections;
  mockStore.collectionFolders = restored.folders;
  mockStore.savedRequests = restored.requests;
  vi.useRealTimers();
});

function collection(name = "Collection", workspaceId = "w1") {
  return mockInvoke<ApiCollection>("api_collection_create", { name, workspaceId });
}

function folder(owner: ApiCollection, parentFolderId: string | null = null, name = "Folder") {
  return mockInvoke<ApiCollectionFolder>("api_collection_folder_create", {
    workspaceId: owner.workspaceId, collectionId: owner.id, parentFolderId, name,
  });
}

function request(owner: ApiCollection, parentFolderId: string | null = null) {
  return mockInvoke<ApiSavedRequest>("api_request_save", { input: {
    workspaceId: owner.workspaceId, collectionId: owner.id, parentFolderId,
    method: "GET", url: "https://example.invalid", headers: [], query: [], bodyKind: "none",
  } });
}

describe("collection mock routing and lifecycle", () => {
  it("rejects stale collection, folder and request editor writes", async () => {
    const owner = await collection();
    const child = await folder(owner);
    const saved = await request(owner);
    await expect(mockInvoke("api_collection_rename", { workspaceId: "w1", collectionId: owner.id, name: "Stale", expectedUpdatedAt: "old" })).rejects.toMatchObject({ code: "ROW_CONFLICT" });
    await expect(mockInvoke("api_collection_folder_rename", { workspaceId: "w1", folderId: child.id, name: "Stale", expectedUpdatedAt: "old" })).rejects.toMatchObject({ code: "ROW_CONFLICT" });
    await expect(mockInvoke("api_request_update", { workspaceId: "w1", requestId: saved.id, expectedRevision: 0, input: {
      workspaceId: "w1", collectionId: owner.id, method: "GET", url: "https://stale.invalid", headers: [], query: [], bodyKind: "none",
    } })).rejects.toMatchObject({ code: "ROW_CONFLICT" });
    expect(mockStore.collections[0].name).toBe("Collection");
    expect(mockStore.collectionFolders[0].name).toBe("Folder");
    expect(mockStore.savedRequests[0].url).toBe("https://example.invalid");
  });
  it("preserves browser cancellation results and unknown-command fallthrough", async () => {
    await expect(mockInvoke("api_collection_import_preview")).resolves.toBeNull();
    await expect(mockInvoke("api_collection_import")).resolves.toEqual({
      imported: false, collection: null, folderCount: 0, requestCount: 0,
    });
    await expect(mockInvoke("api_collection_export")).resolves.toEqual({ saved: false });
    await expect(mockInvoke("api_collection_export", { collectionId: "missing" })).rejects.toThrow("api collection not found");
    expect(handleApiCollectionMock("unknown")).toBe(UNHANDLED);
    expect(handleApiCollectionMock("toString")).toBe(UNHANDLED);
  });

  it("appends new collections in their workspace and keeps their position on rename", async () => {
    const a = await mockInvoke<ApiCollection>("api_collection_create");
    const b = await collection("  Alpha  ");
    await collection("Foreign", "w2");
    expect(a).toMatchObject({ workspaceId: "w1", name: "New Collection", description: null, createdAt, updatedAt: createdAt });
    expect(b.name).toBe("Alpha");
    await expect(mockInvoke("api_collection_list")).resolves.toEqual([a, b]);
    vi.setSystemTime(new Date(updatedAt));
    await expect(mockInvoke("api_collection_rename", { collectionId: a.id, name: " " }))
      .resolves.toEqual({ ...a, updatedAt });
    await expect(mockInvoke("api_collection_rename", { collectionId: a.id, name: "  Renamed  " }))
      .resolves.toEqual({ ...a, name: "Renamed", updatedAt });
    await expect(mockInvoke("api_collection_list")).resolves.toEqual([{ ...a, name: "Renamed", updatedAt }, b]);
    await expect(mockInvoke("api_collection_rename", { workspaceId: "w2", collectionId: a.id })).rejects.toThrow("api collection not found");
  });

  it("persists a complete workspace order and rejects stale or foreign ID lists atomically", async () => {
    const a = await collection("A");
    const b = await collection("B");
    const c = await collection("C");
    const foreign = await collection("Foreign", "w2");
    vi.setSystemTime(new Date(updatedAt));
    const changed = await reorderApiCollections("w1", [b.id, a.id, c.id]);
    expect(changed.map(({ name, sortOrder, updatedAt }) => [name, sortOrder, updatedAt])).toEqual([
      ["B", 0, updatedAt], ["A", 1, updatedAt], ["C", 2, createdAt],
    ]);
    const expected = structuredClone(changed);
    for (const ids of [[c.id, a.id], [c.id, a.id, a.id], [c.id, a.id, foreign.id]]) {
      await expect(mockInvoke("api_collections_reorder", { workspaceId: "w1", collectionIds: ids })).rejects.toThrow();
      await expect(mockInvoke("api_collection_list")).resolves.toEqual(expected);
    }
    expect(await mockInvoke("api_collection_list", { workspaceId: "w2" })).toEqual([foreign]);
  });

  it("cascades collection deletion only within the workspace and collection", async () => {
    const a = await collection();
    const keep = await collection("Keep");
    const f = await folder(a);
    await request(a, f.id);
    const keepRequest = await request(keep);
    const foreign = { ...a, workspaceId: "w2" };
    mockStore.collections.push(foreign);
    const foreignFolder = { ...f, workspaceId: "w2" };
    mockStore.collectionFolders.push(foreignFolder);
    const foreignRequest = { ...mockStore.savedRequests[1], workspaceId: "w2" };
    mockStore.savedRequests.push(foreignRequest);
    await expect(mockInvoke("api_collection_delete", { collectionId: a.id })).resolves.toEqual([keep]);
    expect(mockStore.collections).toEqual([keep, foreign]);
    expect(mockStore.collectionFolders).toEqual([foreignFolder]);
    expect(mockStore.savedRequests).toEqual([keepRequest, foreignRequest]);
    await expect(mockInvoke("api_collection_delete", { collectionId: a.id })).rejects.toThrow("api collection not found");
  });
});

describe("collection folder hierarchy", () => {
  it("creates scoped siblings, updates collection time and preserves the renamed folder ID", async () => {
    const a = await collection();
    const root = await folder(a, null, " ");
    const second = await folder(a);
    vi.setSystemTime(new Date(updatedAt));
    const child = await folder(a, ` ${root.id} `, "  Child  ");
    expect(root).toMatchObject({ name: "New Folder", sortOrder: 0, deletedAt: null });
    expect(second.sortOrder).toBe(1);
    expect(child).toMatchObject({ name: "Child", parentFolderId: root.id, sortOrder: 0, createdAt: updatedAt });
    expect(mockStore.collections[0].updatedAt).toBe(updatedAt);
    await expect(mockInvoke("api_collection_folder_rename", { folderId: root.id, name: " " }))
      .resolves.toEqual({ ...root, updatedAt });
    const renamed = { ...root, name: "Parent", updatedAt };
    await expect(mockInvoke("api_collection_folder_rename", { folderId: root.id, name: "  Parent  " })).resolves.toEqual(renamed);
    await expect(mockInvoke("api_collection_folders_list", { collectionId: ` ${a.id} ` })).resolves.toEqual([renamed, second, child]);
    await expect(mockInvoke("api_collection_folder_create", { collectionId: "missing" })).rejects.toThrow("api collection not found");
    await expect(folder(a, "missing")).rejects.toThrow("api collection folder not found");
  });

  it("deletes descendants and their requests, preserving siblings and returning handled undefined", async () => {
    const a = await collection();
    const root = await folder(a);
    const child = await folder(a, root.id);
    const grandchild = await folder(a, child.id);
    const keep = await folder(a);
    await request(a, grandchild.id);
    const keepRequest = await request(a, keep.id);
    const foreign = { ...child, workspaceId: "w2" };
    mockStore.collectionFolders.push(foreign);
    await expect(mockInvoke("api_collection_folder_delete", { folderId: root.id })).resolves.toBeUndefined();
    expect(mockStore.collectionFolders).toEqual([keep, foreign]);
    expect(mockStore.savedRequests).toEqual([keepRequest]);
    await expect(mockInvoke("api_collection_folder_delete", { folderId: root.id })).rejects.toThrow("api collection folder not found");
  });

  it("rejects self/descendant/cross-collection moves before mutation", async () => {
    const a = await collection();
    const root = await folder(a);
    const child = await folder(a, root.id);
    const foreign = await folder(await collection("Other"));
    const before = structuredClone(mockStore.collectionFolders);
    for (const [targetParentFolderId, message] of [
      [root.id, "folder cannot be its own parent"],
      [child.id, "folder cannot be moved into its descendant"],
      [foreign.id, "api collection folder not found"],
    ]) {
      await expect(mockInvoke("api_collection_folder_move", { folderId: root.id, targetParentFolderId })).rejects.toThrow(message);
    }
    expect(mockStore.collectionFolders).toEqual(before);
    await expect(mockInvoke("api_collection_folder_move", { workspaceId: "w2", folderId: root.id })).rejects.toThrow("api collection folder not found");
  });

  it("preserves move ordering, including the moved row in the next-order calculation", async () => {
    const a = await collection();
    const root = await folder(a);
    const moving = await folder(a);
    mockStore.collectionFolders.find((row) => row.id === moving.id)!.sortOrder = 9;
    vi.setSystemTime(new Date(updatedAt));
    await expect(mockInvoke("api_collection_folder_move", { folderId: moving.id, targetParentFolderId: ` ${root.id} ` }))
      .resolves.toEqual({ ...moving, parentFolderId: root.id, sortOrder: 10, updatedAt });
    await expect(mockInvoke("api_collection_folder_move", { folderId: moving.id, targetParentFolderId: " " }))
      .resolves.toEqual({ ...moving, parentFolderId: null, sortOrder: 11, updatedAt });
  });
});

describe("request organization and sibling ordering", () => {
  it("moves a request after validation, preserving its identity and body metadata", async () => {
    const a = await collection();
    const b = await collection("Other");
    const parent = await folder(b);
    const moving = await request(a);
    const stored = mockStore.savedRequests.find((row) => row.id === moving.id)!;
    stored.sortOrder = 9;
    const before = { ...moving, sortOrder: 9 };
    await expect(mockInvoke("api_request_move", { requestId: moving.id, collectionId: a.id, parentFolderId: parent.id })).rejects.toThrow("api collection folder not found");
    await expect(mockInvoke("api_request_move", { workspaceId: "w2", requestId: moving.id, collectionId: b.id })).rejects.toThrow("api request not found");
    expect(stored).toEqual(before);
    vi.setSystemTime(new Date(updatedAt));
    await expect(mockInvoke("api_request_move", { requestId: moving.id, collectionId: b.id, parentFolderId: ` ${parent.id} ` }))
      .resolves.toEqual({ ...before, collectionId: b.id, parentFolderId: parent.id, sortOrder: 10, updatedAt });
  });

  it.each(["folder", "request"] as const)("preserves partial/duplicate %s reorder and partial updates on a later invalid id", async (kind) => {
    const a = await collection();
    const create = kind === "folder" ? folder : request;
    const first = await create(a);
    const second = await create(a);
    const parent = await folder(a);
    const child = await create(a, parent.id);
    const other = await create(await collection("Other"));
    const foreign = await create(await collection("Foreign", "w2"));
    const command = kind === "folder" ? "api_collection_folders_reorder" : "api_requests_reorder";
    const idsKey = kind === "folder" ? "folderIds" : "requestIds";
    const reorder = (ids: unknown) => mockInvoke(command, { collectionId: a.id, [idsKey]: ids });
    const stored = kind === "folder" ? mockStore.collectionFolders : mockStore.savedRequests;
    const firstRow = stored.find((row) => row.id === first.id)!;
    const secondRow = stored.find((row) => row.id === second.id)!;
    vi.setSystemTime(new Date(updatedAt));
    await reorder([second.id, second.id, first.id]);
    expect([firstRow.sortOrder, secondRow.sortOrder]).toEqual([2, 1]);
    expect(firstRow.updatedAt).toBe(updatedAt);
    expect(stored.find((row) => row.id === child.id)?.updatedAt).toBe(createdAt);
    const rows = structuredClone(stored);
    await reorder(null);
    expect(kind === "folder" ? mockStore.collectionFolders : mockStore.savedRequests).toEqual(rows);
    const message = kind === "folder" ? "api collection folder not found" : "api request not found";
    for (const invalid of [child.id, other.id, foreign.id, "missing"]) {
      firstRow.sortOrder = 9;
      await expect(reorder([first.id, invalid])).rejects.toThrow(message);
      expect(firstRow.sortOrder).toBe(0);
    }
    const result = await reorder([second.id]);
    if (kind === "folder") {
      expect(result).toEqual([firstRow, secondRow, parent, child]);
    } else {
      // Request reorder returns all workspace requests in storage order.
      expect(result).toEqual([other, child, secondRow, firstRow]);
    }
  });
});
