// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { ApiCollection, ApiCollectionFolder, ApiSavedRequest } from "@unfour/command-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@unfour/ui";
import { ApiCollectionTree } from "./ApiCollectionTree";
import { resetApiRequestTabStore, useApiRequestTabStore } from "../model/api-request-tab-state";
import { requestTabNeedsCloseConfirmation } from "../model/request-tabs";
import { savedRequestToInput } from "../request-utils";

vi.mock("@unfour/command-client", () => ({
  createApiCollection: vi.fn(),
  createApiCollectionFolder: vi.fn(),
  deleteApiCollection: vi.fn(),
  deleteApiCollectionFolder: vi.fn(),
  deleteApiRequest: vi.fn(),
  duplicateApiRequest: vi.fn(),
  exportApiCollection: vi.fn(),
  importApiCollection: vi.fn(),
  previewApiCollectionImport: vi.fn(),
  listApiCollections: vi.fn(),
  listApiCollectionFolders: vi.fn(),
  listApiHistoryPage: vi.fn(),
  listSavedApiRequests: vi.fn(),
  moveApiCollectionFolder: vi.fn(),
  moveApiRequest: vi.fn(),
  renameApiCollection: vi.fn(),
  renameApiCollectionFolder: vi.fn(),
  reorderApiCollectionFolders: vi.fn(),
  reorderApiCollections: vi.fn(),
  reorderApiRequests: vi.fn(),
  updateApiRequest: vi.fn(),
}));

import {
  createApiCollection,
  createApiCollectionFolder,
  deleteApiCollection,
  deleteApiCollectionFolder,
  deleteApiRequest,
  duplicateApiRequest,
  exportApiCollection,
  importApiCollection,
  previewApiCollectionImport,
  listApiCollections,
  listApiCollectionFolders,
  listApiHistoryPage,
  listSavedApiRequests,
  moveApiCollectionFolder,
  moveApiRequest,
  renameApiCollection,
  renameApiCollectionFolder,
  reorderApiCollectionFolders,
  reorderApiCollections,
  reorderApiRequests,
  updateApiRequest,
} from "@unfour/command-client";

const listCollectionsMock = vi.mocked(listApiCollections);
const listFoldersMock = vi.mocked(listApiCollectionFolders);
const listSavedMock = vi.mocked(listSavedApiRequests);
const listHistoryMock = vi.mocked(listApiHistoryPage);
const duplicateMock = vi.mocked(duplicateApiRequest);
const exportMock = vi.mocked(exportApiCollection);
const importMock = vi.mocked(importApiCollection);
const moveFolderMock = vi.mocked(moveApiCollectionFolder);
const moveMock = vi.mocked(moveApiRequest);
const reorderFoldersMock = vi.mocked(reorderApiCollectionFolders);
const reorderCollectionsMock = vi.mocked(reorderApiCollections);
const reorderRequestsMock = vi.mocked(reorderApiRequests);
const updateMock = vi.mocked(updateApiRequest);

function collection(overrides: Partial<ApiCollection> = {}): ApiCollection {
  return {
    id: "col-1",
    workspaceId: "ws-1",
    name: "Users",
    description: null,
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function savedRequest(overrides: Partial<ApiSavedRequest> = {}): ApiSavedRequest {
  return {
    id: "req-1",
    workspaceId: "ws-1",
    name: "Get Users",
    collectionId: "col-1",
    parentFolderId: null,
    sortOrder: 0,
    method: "GET",
    url: "https://api.example.com/users",
    headersJson: "[]",
    queryJson: "[]",
    body: null,
    bodyKind: "none",
    settingsJson: JSON.stringify({ timeoutMs: null }),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    revision: 1,
    syncStatus: "local",
    remoteId: null,
    ...overrides,
  };
}

function folder(overrides: Partial<ApiCollectionFolder> = {}): ApiCollectionFolder {
  return {
    id: "folder-1",
    workspaceId: "ws-1",
    collectionId: "col-1",
    parentFolderId: null,
    name: "Auth",
    sortOrder: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
}

function dataTransfer(): DataTransfer {
  const data = new Map<string, string>();
  return {
    clearData: vi.fn((format?: string) => {
      if (format) {
        data.delete(format);
      } else {
        data.clear();
      }
    }),
    dropEffect: "move",
    effectAllowed: "all",
    files: [] as unknown as FileList,
    getData: vi.fn((format: string) => data.get(format) ?? ""),
    items: [] as unknown as DataTransferItemList,
    setData: vi.fn((format: string, value: string) => data.set(format, value)),
    types: [],
    setDragImage: vi.fn(),
  };
}

function menuItemLabels() {
  return screen
    .getAllByRole("menuitem")
    .map((item) => item.textContent?.trim() ?? "");
}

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
  };
  return { client, Wrapper };
}

function renderTree(overrides: Partial<Parameters<typeof ApiCollectionTree>[0]> = {}) {
  const props = {
    active: true,
    collapsed: false,
    onOpenClient: vi.fn(),
    onOpenIntent: vi.fn(),
    selectedId: null,
    workspaceId: "ws-1",
    ...overrides,
  };
  const { client, Wrapper } = createWrapper();
  return { ...render(<ApiCollectionTree {...props} />, { wrapper: Wrapper }), props, client };
}

async function treeRow(label: string) {
  const row = (await screen.findByText(label)).closest<HTMLElement>("[role='treeitem']");
  if (!row) throw new Error(`Missing tree row: ${label}`);
  return row;
}

async function contextAction(label: string, action: string) {
  fireEvent.contextMenu(await treeRow(label), { clientX: 24, clientY: 24 });
  fireEvent.click(await screen.findByRole("menuitem", { name: action, exact: true }));
}

async function dragOnto(source: string, target: string) {
  const sourceRow = await treeRow(source);
  const targetRow = await treeRow(target);
  const transfer = dataTransfer();
  fireEvent.dragStart(sourceRow, { dataTransfer: transfer });
  fireEvent.dragOver(targetRow, { dataTransfer: transfer });
  fireEvent.drop(targetRow, { dataTransfer: transfer });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetApiRequestTabStore();
  listCollectionsMock.mockResolvedValue([collection()]);
  listFoldersMock.mockResolvedValue([]);
  listSavedMock.mockResolvedValue([savedRequest()]);
  listHistoryMock.mockResolvedValue({ items: [], nextCursor: null });
  duplicateMock.mockResolvedValue(savedRequest({ id: "req-2", name: "Get Users Copy" }));
  exportMock.mockResolvedValue({ saved: true });
  importMock.mockResolvedValue({
    imported: true,
    collection: collection({ id: "col-imported", name: "Imported Users" }),
    folderCount: 2,
    requestCount: 3,
  });
  moveFolderMock.mockResolvedValue(folder({ parentFolderId: "folder-2" }));
  moveMock.mockResolvedValue(savedRequest({ parentFolderId: "folder-1" }));
  reorderFoldersMock.mockResolvedValue([folder()]);
  reorderRequestsMock.mockResolvedValue([savedRequest()]);
  updateMock.mockResolvedValue(savedRequest({ name: "List Users" }));
  vi.mocked(createApiCollection).mockResolvedValue(collection());
  vi.mocked(createApiCollectionFolder).mockResolvedValue(folder());
  vi.mocked(renameApiCollection).mockResolvedValue(collection({ name: "Accounts" }));
  vi.mocked(renameApiCollectionFolder).mockResolvedValue(folder({ name: "Tokens" }));
  vi.mocked(deleteApiCollection).mockResolvedValue(undefined);
  vi.mocked(deleteApiCollectionFolder).mockResolvedValue(undefined);
  vi.mocked(deleteApiRequest).mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  resetApiRequestTabStore();
  vi.resetAllMocks();
});

describe("ApiCollectionTree", () => {
  it.each([
    ["Unfour Collection", "unfour"],
    ["Postman Collection 2.1", "postman"],
    ["OpenAPI 3.1 JSON", "json"],
    ["OpenAPI 3.1 YAML", "yaml"],
  ])("exports %s directly from a format button", async (label, format) => {
    renderTree();
    fireEvent.pointerDown(await screen.findByRole("button", {name:"Collection actions for Users"}));
    fireEvent.click(await screen.findByRole("menuitem", {name:"Export", exact:true}));
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(exportMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: label, exact: true }));
    await waitFor(() => expect(exportMock).toHaveBeenCalledWith("ws-1", "col-1", format));
  });

  it("imports an Unfour collection export from the collections toolbar", async () => {
    vi.mocked(previewApiCollectionImport).mockResolvedValue({content:"collection-content", preview:{format:"unfour",name:"Imported",conflict:true,targetName:"Imported (Copy 2)",folderCount:1,requestCount:2,scriptCount:1,variables:[],warnings:[]}});
    renderTree();

    fireEvent.click(await screen.findByRole("button", { name: "Import collection" }));

    await screen.findByRole("dialog");
    expect(previewApiCollectionImport).toHaveBeenCalledWith("ws-1");
    expect(screen.getByText("A collection with this name already exists. Import as: Imported (Copy 2)")).toBeInTheDocument();
    expect(importMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", {name:"Import", exact:true}));
    await waitFor(() => expect(importMock).toHaveBeenCalledWith("ws-1", "collection-content"));
  });

  it("shows the backend-selected OpenAPI destinations and missing parameters before writing", async () => {
    vi.mocked(previewApiCollectionImport).mockResolvedValue({
      content: "private-document-content",
      preview: {
        format: "openapi", name: "Orders", targetName: "Orders", conflict: false,
        folderCount: 0, requestCount: 3, scriptCount: 0, variables: [], warnings: [],
        targets: [
          { method: "GET", path: "/v2/orders/{items[0]}", source: "path", origin: "https://test.example.test", serverCount: 2, pathParameters: ["items[0]"], reviewScripts: false, reviewAuth: true },
          { method: "PUT", path: "/orders", source: "operation", origin: null, serverCount: 1, pathParameters: [], reviewScripts: false, reviewAuth: false },
          { method: "POST", path: "/other/42", source: "original", origin: "https://original.example.test", serverCount: 1, pathParameters: [], reviewScripts: true, reviewAuth: false },
        ],
      },
    });
    renderTree();
    fireEvent.click(await screen.findByRole("button", { name: "Import collection" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("GET /v2/orders/{items[0]}");
    expect(dialog).toHaveTextContent("Path server · https://test.example.test");
    expect(dialog).toHaveTextContent("Using the first of 2 servers");
    expect(dialog).toHaveTextContent("Fill in items[0] in the URL");
    expect(dialog).toHaveTextContent("Check the authentication method");
    expect(dialog).toHaveTextContent("Operation server · Check the server URL");
    expect(dialog).toHaveTextContent("POST /other/42");
    expect(dialog).toHaveTextContent("Unfour original URL · https://original.example.test");
    expect(dialog).toHaveTextContent("The original URL takes precedence");
    expect(dialog).toHaveTextContent("Review this request’s scripts");
    expect(dialog).not.toHaveTextContent("private-document-content");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(importMock).not.toHaveBeenCalled();
  });

  it("exports a collection as OpenAPI YAML from the collection context menu", async () => {
    renderTree();

    const collectionRow = (await screen.findByText("Users")).closest("[role='treeitem']");
    expect(collectionRow).not.toBeNull();
    fireEvent.contextMenu(collectionRow as HTMLElement, { clientX: 24, clientY: 24 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Export" }));
    fireEvent.click(await screen.findByRole("button", { name: "OpenAPI 3.1 YAML" }));

    await waitFor(() =>
      expect(exportMock).toHaveBeenCalledWith("ws-1", "col-1", "yaml"),
    );
  });

  it("shows request row actions without an export action", async () => {
    renderTree();

    const actions = await screen.findByRole("button", {
      name: "Request actions for Get Users",
    });
    fireEvent.pointerDown(actions);

    await screen.findByRole("menuitem", { name: "Open in tab" });
    expect(screen.queryByRole("menuitem", { name: "Export" })).not.toBeInTheDocument();
  });

  it("renames a saved request from the row action menu", async () => {
    renderTree();

    fireEvent.pointerDown(
      await screen.findByRole("button", { name: "Request actions for Get Users" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename request" }));
    fireEvent.change(screen.getByDisplayValue("Get Users"), {
      target: { value: "List Users" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(updateMock).toHaveBeenCalledWith(
        "ws-1",
        "req-1",
        expect.objectContaining({
          name: "List Users",
          method: "GET",
          url: "https://api.example.com/users",
        }),
        1,
      ),
    );
  });

  it("duplicates a saved request from the row action menu", async () => {
    renderTree();

    fireEvent.pointerDown(
      await screen.findByRole("button", { name: "Request actions for Get Users" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(duplicateMock).toHaveBeenCalledWith("ws-1", "req-1"));
  });

  it("uses the same request actions in row and context menus without move targets", async () => {
    listFoldersMock.mockResolvedValue([folder()]);
    const first = renderTree();

    fireEvent.pointerDown(
      await screen.findByRole("button", { name: "Request actions for Get Users" }),
    );
    await screen.findByRole("menuitem", { name: "Open in tab" });
    const rowLabels = menuItemLabels();
    expect(rowLabels).not.toContain("Move to");

    first.unmount();
    cleanup();

    renderTree();
    const requestRow = (await screen.findByText("Get Users")).closest("[role='treeitem']");
    expect(requestRow).not.toBeNull();
    fireEvent.contextMenu(requestRow as HTMLElement, { clientX: 24, clientY: 24 });

    await screen.findByRole("menuitem", { name: "Open in tab" });
    const contextLabels = menuItemLabels();
    expect(contextLabels).toEqual(rowLabels);
    expect(contextLabels).not.toContain("Export");
    expect(contextLabels).not.toContain("Move to");
  });

  it("does not show export in a folder context menu", async () => {
    listFoldersMock.mockResolvedValue([folder()]);
    renderTree();

    const folderRow = (await screen.findByText("Auth")).closest("[role='treeitem']");
    expect(folderRow).not.toBeNull();
    fireEvent.contextMenu(folderRow as HTMLElement, { clientX: 24, clientY: 24 });

    await screen.findByRole("menuitem", { name: "Add folder" });
    expect(screen.queryByRole("menuitem", { name: "Export" })).not.toBeInTheDocument();
  });

});

describe("ApiCollectionTree drag and drop", () => {
  function rootOrder() {
    return screen.getAllByRole("treeitem").map((row) => row.dataset.treeId)
      .filter((id) => id?.startsWith("collection:"));
  }

  it("moves a whole collection after an expanded subtree and preserves collapse and selection", async () => {
    const first = collection();
    const second = collection({ id: "col-2", name: "Accounts", sortOrder: 1 });
    const empty = collection({ id: "col-3", name: "Empty", sortOrder: 2 });
    listCollectionsMock.mockResolvedValue([first, second, empty]);
    listSavedMock.mockResolvedValue([savedRequest(), savedRequest({ id: "selected", collectionId: second.id, name: "Details" })]);
    reorderCollectionsMock.mockImplementation(async () => {
      const reordered = [{ ...second, sortOrder: 0 }, { ...first, sortOrder: 1 }, empty];
      listCollectionsMock.mockResolvedValue(reordered);
      return reordered;
    });
    renderTree({ selectedId: "selected" });
    const sourceRow = await treeRow("Users");
    await treeRow("Details");
    fireEvent.click(within(sourceRow).getByRole("button", { name: "Collapse" }));
    const targetRow = await treeRow("Accounts");
    const transfer = dataTransfer();
    fireEvent.dragStart(sourceRow, { dataTransfer: transfer });
    fireEvent.dragOver(targetRow, { dataTransfer: transfer });
    expect(targetRow.dataset.dropPosition).toBe("after");
    expect(targetRow.nextElementSibling?.getAttribute("role")).toBe("group");
    expect(targetRow.nextElementSibling?.lastElementChild?.classList.contains("bottom-0")).toBe(true);
    fireEvent.drop(targetRow, { dataTransfer: transfer });
    await waitFor(() => expect(reorderCollectionsMock).toHaveBeenCalledWith("ws-1", [second.id, first.id, empty.id]));
    await waitFor(() => expect(rootOrder()).toEqual(["collection:col-2", "collection:col-1", "collection:col-3"]));
    expect((await treeRow("Users")).getAttribute("aria-expanded")).toBe("false");
    expect((await treeRow("Details")).getAttribute("aria-selected")).toBe("true");
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("supports keyboard menu reordering and restores the previous order on failure", async () => {
    const empty = collection({ id: "col-2", name: "Empty", sortOrder: 1 });
    listCollectionsMock.mockResolvedValue([collection(), empty]);
    let rejectOrder!: (error: Error) => void;
    reorderCollectionsMock.mockImplementation(() => new Promise((_resolve, reject) => { rejectOrder = reject; }));
    renderTree();
    const row = await treeRow("Empty");
    act(() => row.focus());
    fireEvent.keyDown(row, { shiftKey: true, key: "F10" });
    const up = await screen.findByRole("menuitem", { name: "Move up" });
    expect(screen.getByRole("menuitem", { name: "Move down" }).getAttribute("aria-disabled")).toBe("true");
    act(() => up.focus());
    fireEvent.keyDown(up, { key: "Enter" });
    await waitFor(() => expect(reorderCollectionsMock).toHaveBeenCalledWith("ws-1", ["col-2", "col-1"]));
    await waitFor(() => expect(rootOrder()).toEqual(["collection:col-2", "collection:col-1"]));
    await act(async () => rejectOrder(new Error("Order changed")));
    await waitFor(() => expect(rootOrder()).toEqual(["collection:col-1", "collection:col-2"]));
  });

  it("moves a saved request by dragging it onto a folder", async () => {
    listFoldersMock.mockResolvedValue([folder()]);
    renderTree();

    const requestRow = (await screen.findByText("Get Users")).closest("[role='treeitem']");
    const folderRow = (await screen.findByText("Auth")).closest("[role='treeitem']");
    expect(requestRow).not.toBeNull();
    expect(folderRow).not.toBeNull();

    const transfer = dataTransfer();
    fireEvent.dragStart(requestRow as HTMLElement, { dataTransfer: transfer });
    fireEvent.dragOver(folderRow as HTMLElement, { dataTransfer: transfer });
    fireEvent.drop(folderRow as HTMLElement, { dataTransfer: transfer });

    await waitFor(() =>
      expect(moveMock).toHaveBeenCalledWith("ws-1", "req-1", "col-1", "folder-1"),
    );
  });

  it("reorders sibling saved requests by dragging before another request", async () => {
    listSavedMock.mockResolvedValue([
      savedRequest({ id: "req-1", name: "Get Users", sortOrder: 0 }),
      savedRequest({ id: "req-2", name: "List Teams", sortOrder: 1 }),
    ]);
    renderTree();

    const sourceRow = (await screen.findByText("List Teams")).closest("[role='treeitem']");
    const targetRow = (await screen.findByText("Get Users")).closest("[role='treeitem']");
    expect(sourceRow).not.toBeNull();
    expect(targetRow).not.toBeNull();
    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({
        bottom: 24,
        height: 24,
        left: 0,
        right: 180,
        top: 0,
        width: 180,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    try {
      const transfer = dataTransfer();
      fireEvent.dragStart(sourceRow as HTMLElement, { dataTransfer: transfer });
      fireEvent.dragOver(targetRow as HTMLElement, {
        clientY: 1,
        dataTransfer: transfer,
      });
      expect(targetRow).toHaveAttribute("data-drop-position", "before");
      fireEvent.drop(targetRow as HTMLElement, {
        clientY: 1,
        dataTransfer: transfer,
      });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    }

    await waitFor(() =>
      expect(reorderRequestsMock).toHaveBeenCalledWith(
        "ws-1",
        "col-1",
        null,
        ["req-2", "req-1"],
      ),
    );
    expect(moveMock).not.toHaveBeenCalled();
  });

  it("reorders sibling folders by dragging before another folder", async () => {
    listFoldersMock.mockResolvedValue([
      folder({ id: "folder-1", name: "Auth", sortOrder: 0 }),
      folder({ id: "folder-2", name: "Billing", sortOrder: 1 }),
    ]);
    listSavedMock.mockResolvedValue([]);
    renderTree();

    const sourceLabel = (await screen.findByText("Billing")).closest("button");
    const targetRow = (await screen.findByText("Auth")).closest("[role='treeitem']");
    expect(sourceLabel).not.toBeNull();
    expect(targetRow).not.toBeNull();
    expect(targetRow).toHaveAttribute("data-tree-id", "folder:folder-1");

    const originalElementFromPoint = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => targetRow as Element),
    });
    try {
      fireEvent.pointerDown(sourceLabel as HTMLElement, {
        button: 0,
        clientX: 12,
        clientY: 12,
        pointerId: 1,
      });
      fireEvent.pointerMove(sourceLabel as HTMLElement, {
        clientX: 28,
        clientY: 1,
        pointerId: 1,
      });
      expect(targetRow).toHaveAttribute("data-drop-position", "before");
      fireEvent.pointerUp(sourceLabel as HTMLElement, {
        clientX: 28,
        clientY: 1,
        pointerId: 1,
      });
    } finally {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: originalElementFromPoint,
      });
    }

    await waitFor(() =>
      expect(reorderFoldersMock).toHaveBeenCalledWith(
        "ws-1",
        "col-1",
        null,
        ["folder-2", "folder-1"],
      ),
    );
    expect(moveFolderMock).not.toHaveBeenCalled();
  });

  it("moves a folder into another folder by dragging onto it", async () => {
    listFoldersMock.mockResolvedValue([
      folder({ id: "folder-1", name: "Auth", sortOrder: 0 }),
      folder({ id: "folder-2", name: "Billing", sortOrder: 1 }),
    ]);
    listSavedMock.mockResolvedValue([]);
    renderTree();

    const sourceRow = (await screen.findByText("Auth")).closest("[role='treeitem']");
    const targetRow = (await screen.findByText("Billing")).closest("[role='treeitem']");
    expect(sourceRow).not.toBeNull();
    expect(targetRow).not.toBeNull();

    const transfer = dataTransfer();
    fireEvent.dragStart(sourceRow as HTMLElement, { dataTransfer: transfer });
    fireEvent.dragOver(targetRow as HTMLElement, { dataTransfer: transfer });
    fireEvent.drop(targetRow as HTMLElement, { dataTransfer: transfer });

    await waitFor(() =>
      expect(moveFolderMock).toHaveBeenCalledWith("ws-1", "folder-1", "folder-2"),
    );
    expect(reorderFoldersMock).not.toHaveBeenCalled();
  });

  it("does not move a folder into its own child folder", async () => {
    listFoldersMock.mockResolvedValue([
      folder({ id: "folder-1", name: "Auth", parentFolderId: null, sortOrder: 0 }),
      folder({
        id: "folder-2",
        name: "Tokens",
        parentFolderId: "folder-1",
        sortOrder: 0,
      }),
    ]);
    listSavedMock.mockResolvedValue([]);
    renderTree();

    const sourceRow = (await screen.findByText("Auth")).closest("[role='treeitem']");
    const targetRow = (await screen.findByText("Tokens")).closest("[role='treeitem']");
    expect(sourceRow).not.toBeNull();
    expect(targetRow).not.toBeNull();

    const transfer = dataTransfer();
    fireEvent.dragStart(sourceRow as HTMLElement, { dataTransfer: transfer });
    fireEvent.dragOver(targetRow as HTMLElement, { dataTransfer: transfer });
    fireEvent.drop(targetRow as HTMLElement, { dataTransfer: transfer });

    expect(moveFolderMock).not.toHaveBeenCalled();
    expect(reorderFoldersMock).not.toHaveBeenCalled();
  });

  it("moves a saved request by pointer dragging the request label onto a folder", async () => {
    listFoldersMock.mockResolvedValue([folder()]);
    renderTree();

    const requestLabel = (await screen.findByText("Get Users")).closest("button");
    const folderRow = (await screen.findByText("Auth")).closest("[role='treeitem']");
    expect(requestLabel).not.toBeNull();
    expect(folderRow).not.toBeNull();

    const originalElementFromPoint = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: vi.fn(() => folderRow as Element),
    });

    try {
      fireEvent.pointerDown(requestLabel as HTMLElement, {
        button: 0,
        clientX: 12,
        clientY: 12,
        pointerId: 1,
      });
      fireEvent.pointerMove(requestLabel as HTMLElement, {
        clientX: 28,
        clientY: 28,
        pointerId: 1,
      });
      fireEvent.pointerUp(requestLabel as HTMLElement, {
        clientX: 28,
        clientY: 28,
        pointerId: 1,
      });

      await waitFor(() =>
        expect(moveMock).toHaveBeenCalledWith("ws-1", "req-1", "col-1", "folder-1"),
      );
    } finally {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: originalElementFromPoint,
      });
    }
  });
});

describe("ApiCollectionTree state and action regressions", () => {
  it("creates a collection and a nested folder with trimmed names", async () => {
    listFoldersMock.mockResolvedValue([folder()]);
    const { props } = renderTree({ selectedId: "req-1" });
    await treeRow("Get Users");
    fireEvent.click(screen.getByRole("button", { name: "New collection", exact: true }));
    fireEvent.change(screen.getByPlaceholderText("Name"), { target: { value: "  Accounts  " } });
    fireEvent.keyDown(screen.getByPlaceholderText("Name"), { key: "Enter" });
    await waitFor(() => expect(createApiCollection).toHaveBeenCalledWith("ws-1", "Accounts"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await contextAction("Auth", "Add folder");
    const input = within(screen.getByRole("dialog")).getByRole("textbox");
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "  Tokens  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
    await waitFor(() => expect(createApiCollectionFolder).toHaveBeenCalledWith("ws-1", "col-1", "folder-1", "Tokens"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await treeRow("Get Users")).toHaveAttribute("aria-selected", "true");
    expect(props.onOpenIntent).not.toHaveBeenCalled();
  });

  it.each([
    ["collection", "Users", "Rename collection", "Accounts"],
    ["folder", "Auth", "Rename folder", "Tokens"],
  ])("renames a %s without resetting manual collapse or selected request", async (kind, label, action, nextName) => {
    listFoldersMock.mockResolvedValue([folder()]);
    const { client, props } = renderTree({ selectedId: "req-1" });
    const collectionRow = await treeRow("Users");
    await treeRow("Get Users");
    fireEvent.click(within(collectionRow).getByRole("button", { name: "Collapse", exact: true }));
    expect(collectionRow).toHaveAttribute("aria-expanded", "false");
    if (kind === "folder") {
      fireEvent.click(within(collectionRow).getByRole("button", { name: "Expand", exact: true }));
    }
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await contextAction(label, action);
    const input = screen.getByDisplayValue(label);
    fireEvent.change(input, { target: { value: `  ${nextName}  ` } });
    if (kind === "collection") listCollectionsMock.mockResolvedValue([collection({ name: nextName })]);
    else listFoldersMock.mockResolvedValue([folder({ name: nextName })]);
    fireEvent.keyDown(input, { key: "Enter" });
    const mutation = kind === "collection" ? renameApiCollection : renameApiCollectionFolder;
    await waitFor(() => expect(mutation).toHaveBeenCalledWith("ws-1", kind === "collection" ? "col-1" : "folder-1", nextName, kind === "collection" ? collection().updatedAt : folder().updatedAt));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [kind === "collection" ? "api-collections" : "api-collection-folders", "ws-1"] });
    expect(await treeRow(nextName)).toHaveAttribute("data-tree-id", kind === "collection" ? "collection:col-1" : "folder:folder-1");
    if (kind === "collection") {
      expect(await treeRow(nextName)).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(within(await treeRow(nextName)).getByRole("button", { name: "Expand", exact: true }));
    }
    expect(await treeRow("Get Users")).toHaveAttribute("aria-selected", "true");
    expect(props.onOpenIntent).not.toHaveBeenCalled();
  });

  it.each([
    ["collection", "Users", "Delete collection", ["api-collections", "api-collection-folders", "api-saved"]],
    ["folder", "Auth", "Delete folder", ["api-collection-folders", "api-saved"]],
  ])("confirms %s deletion and invalidates the existing cascade queries", async (kind, label, action, keys) => {
    listFoldersMock.mockResolvedValue([folder()]);
    const { client, props } = renderTree();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await contextAction(label, action);
    const mutation = kind === "collection" ? deleteApiCollection : deleteApiCollectionFolder;
    expect(mutation).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(mutation).not.toHaveBeenCalled();
    await contextAction(label, action);
    if (kind === "collection") listCollectionsMock.mockResolvedValue([]);
    else listFoldersMock.mockResolvedValue([]);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: action, exact: true }));
    await waitFor(() => expect(mutation).toHaveBeenCalledWith("ws-1", kind === "collection" ? "col-1" : "folder-1"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText(label)).not.toBeInTheDocument());
    for (const key of keys) expect(invalidate).toHaveBeenCalledWith({ queryKey: [key, "ws-1"] });
    expect(props.onOpenIntent).not.toHaveBeenCalled();
  });

  it("validates request rename against hidden requests and keeps the rename form on conflict", async () => {
    listSavedMock.mockResolvedValue([savedRequest(), savedRequest({ id: "req-2", name: "List Users" })]);
    const { props } = renderTree({ selectedId: "req-1" });
    await treeRow("Get Users");
    fireEvent.change(screen.getByRole("textbox", { name: "Search API requests" }), { target: { value: "Get Users" } });
    expect(screen.queryByText("List Users")).not.toBeInTheDocument();
    await contextAction("Get Users", "Rename request");
    const input = within(screen.getByRole("dialog")).getByRole("textbox");
    expect(input).toHaveAttribute("maxlength", "120");
    fireEvent.change(input, { target: { value: "  LIST USERS  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
    expect(await screen.findByText('A request named "LIST USERS" already exists in this location.')).toBeInTheDocument();
    expect(updateMock).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog", { name: "Save request" })).getByRole("button", { name: "Cancel" }));
    expect(input).toHaveValue("  LIST USERS  ");
    fireEvent.change(input, { target: { value: "  Get Users  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(updateMock).toHaveBeenCalledWith("ws-1", "req-1", savedRequestToInput(savedRequest(), "ws-1"), 1));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await treeRow("Get Users")).toHaveAttribute("aria-selected", "true");
    expect(props.onOpenIntent).not.toHaveBeenCalled();
  });

  it("allows the same request name in a different folder and preserves its saved definition", async () => {
    const original = savedRequest({
      method: "POST", body: '{"persisted":true}', bodyKind: "json",
      headersJson: '[{"enabled":true,"key":"X-Test","value":"value"}]',
      queryJson: '[{"enabled":true,"key":"page","value":"2"}]',
      settingsJson: '{"timeoutMs":1000}', authJson: '{"type":"none"}',
      preRequestScript: "console.log('before')", postResponseScript: "console.log('after')", scriptSchemaVersion: 1,
    });
    listFoldersMock.mockResolvedValue([folder()]);
    listSavedMock.mockResolvedValue([original, savedRequest({ id: "req-2", name: "List Users", parentFolderId: "folder-1" })]);
    const { client } = renderTree();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await contextAction("Get Users", "Rename request");
    fireEvent.change(screen.getByDisplayValue("Get Users"), { target: { value: "  List Users  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledWith("ws-1", "req-1", {
      ...savedRequestToInput(original, "ws-1"), name: "List Users",
    }, original.revision));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["api-saved", "ws-1"] });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it.each(["collection", "folder", "request"])("preserves a %s rename draft after an external update and requires reload", async (kind) => {
    listFoldersMock.mockResolvedValue([folder()]);
    const { client } = renderTree();
    const label = kind === "collection" ? "Users" : kind === "folder" ? "Auth" : "Get Users";
    const action = kind === "collection" ? "Rename collection" : kind === "folder" ? "Rename folder" : "Rename request";
    await contextAction(label, action);
    const input = within(screen.getByRole("dialog")).getByRole("textbox");
    fireEvent.change(input, { target: { value: "Unsaved rename" } });
    const key = kind === "collection" ? "api-collections" : kind === "folder" ? "api-collection-folders" : "api-saved";
    const changed = kind === "collection" ? collection({ name: "External", updatedAt: "2" })
      : kind === "folder" ? folder({ name: "External", updatedAt: "2" }) : savedRequest({ name: "External", revision: 2 });
    act(() => client.setQueryData([key, "ws-1"], [changed]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save", exact: true })).toBeDisabled());
    expect(input).toHaveValue("Unsaved rename");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(updateMock).not.toHaveBeenCalled();
    expect(renameApiCollection).not.toHaveBeenCalled();
    expect(renameApiCollectionFolder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reload and discard draft" }));
    expect(input).toHaveValue("External");
    expect(screen.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    act(() => client.setQueryData([key, "ws-1"], []));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save", exact: true })).toBeDisabled());
    expect(input).toHaveValue("External");
    expect(screen.queryByRole("button", { name: "Reload and discard draft" })).not.toBeInTheDocument();
  });

  it("keeps a rename dialog and value when its mutation fails", async () => {
    updateMock.mockRejectedValueOnce(new Error("offline"));
    renderTree();
    await contextAction("Get Users", "Rename request");
    fireEvent.change(screen.getByDisplayValue("Get Users"), { target: { value: "List Users" } });
    fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save", exact: true })).not.toBeDisabled());
    expect(screen.getByDisplayValue("List Users")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("clears search, expands and selects an imported collection until the next tree selection", async () => {
    const imported = collection({ id: "col-imported", name: "Imported Users" });
    const importedRequest = savedRequest({ id: "req-imported", collectionId: imported.id, name: "Imported request" });
    vi.mocked(previewApiCollectionImport).mockResolvedValue({
      content: "collection-content",
      preview: { format: "unfour", name: imported.name, conflict: false, targetName: imported.name, folderCount: 0, requestCount: 1, scriptCount: 0, variables: [], warnings: [] },
    });
    const view = renderTree({ selectedId: "req-1" });
    const originalCollection = await treeRow("Users");
    await treeRow("Get Users");
    fireEvent.click(within(originalCollection).getByRole("button", { name: "Collapse", exact: true }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search API requests" }), { target: { value: "no matches" } });
    fireEvent.click(screen.getByRole("button", { name: "Import collection" }));
    await screen.findByRole("dialog");
    listCollectionsMock.mockResolvedValue([collection(), imported]);
    listSavedMock.mockResolvedValue([savedRequest(), importedRequest]);
    fireEvent.click(screen.getByRole("button", { name: "Import", exact: true }));
    expect(await treeRow("Imported Users")).toHaveAttribute("aria-selected", "true");
    expect(await treeRow("Imported Users")).toHaveAttribute("aria-expanded", "true");
    expect(await treeRow("Imported request")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search API requests" })).toHaveValue("");
    expect(view.props.onOpenIntent).not.toHaveBeenCalled();
    view.rerender(<ApiCollectionTree {...view.props} />);
    expect(await treeRow("Imported Users")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByText("Get Users").closest("button")!);
    expect(view.props.onOpenIntent).toHaveBeenCalledWith({ kind: "saved", nonce: expect.any(Number), requestId: "req-1" });
    expect(await treeRow("Get Users")).toHaveAttribute("aria-selected", "true");
    expect(await treeRow("Imported Users")).not.toHaveAttribute("aria-selected");
  });

  it("filters history by status and keeps the existing history open intent", async () => {
    listHistoryMock.mockResolvedValueOnce({ items: [{
      id: "history-1", workspaceId: "ws-1", name: "Past request", method: "POST", url: "https://history.test",
      status: 201, durationMs: 12, createdAt: "2026-09-30T00:00:00Z", updatedAt: "2026-09-30T00:00:00Z",
    }], nextCursor: null });
    const { props } = renderTree();
    const toggle = screen.getByRole("button", { name: "Expand request history" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.change(screen.getByRole("textbox", { name: "Search API requests" }), { target: { value: " 201 " } });
    expect(await screen.findByText("Matches: 1")).toBeVisible();
    expect(listHistoryMock).toHaveBeenCalledWith("ws-1", { search: "201", cursor: null, limit: 50 });
    expect(screen.queryByText("Past request")).toBeNull();
    fireEvent.click(toggle);
    expect(await treeRow("Past request")).toBeVisible();
    expect(screen.queryByText("Get Users")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Past request").closest("button")!);
    expect(props.onOpenIntent).toHaveBeenCalledWith({ historyId: "history-1", kind: "history", nonce: expect.any(Number) });
    fireEvent.change(screen.getByRole("textbox", { name: "Search API requests" }), { target: { value: "absent" } });
    expect(await screen.findByText("No matching requests in history")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Collapse request history" }));
    expect(screen.queryByText("No matching requests in history")).toBeNull();
  });

  it.each(["rename", "delete", "move"])("preserves dirty draft, tab panels and active selection after request %s", async (action) => {
    const original = savedRequest();
    let records = [original];
    listSavedMock.mockImplementation(async () => records);
    listFoldersMock.mockResolvedValue([folder()]);
    const store = useApiRequestTabStore.getState();
    store.openSaved("ws-1", original);
    store.updateTabDraft("ws-1", "saved:req-1", { url: "https://unsaved.test", body: "unsaved body" });
    store.setRequestPanel("ws-1", "saved:req-1", "body");
    store.setResponsePanel("ws-1", "saved:req-1", "headers");
    store.setApiSplitDirection("ws-1", "horizontal");
    const before = useApiRequestTabStore.getState().byWorkspace["ws-1"];
    expect(requestTabNeedsCloseConfirmation(before.tabs.find((tab) => tab.id === "saved:req-1")!)).toBe(true);
    const onOpenIntent = vi.fn();
    function Harness() {
      const state = useApiRequestTabStore((s) => s.byWorkspace["ws-1"]);
      const selectedId = state.tabs.find((tab) => tab.id === state.activeTabId)?.savedRequestId ?? null;
      return <ApiCollectionTree active collapsed={false} onOpenClient={vi.fn()} onOpenIntent={onOpenIntent} selectedId={selectedId} workspaceId="ws-1" />;
    }
    const { client, Wrapper } = createWrapper();
    render(<Harness />, { wrapper: Wrapper });
    expect(await treeRow("Get Users")).toHaveAttribute("aria-selected", "true");
    if (action === "rename") {
      records = [savedRequest({ name: "List Users" })];
      await contextAction("Get Users", "Rename request");
      fireEvent.change(screen.getByDisplayValue("Get Users"), { target: { value: "List Users" } });
      fireEvent.click(screen.getByRole("button", { name: "Save", exact: true }));
      expect(await treeRow("List Users")).toHaveAttribute("aria-selected", "true");
    } else if (action === "delete") {
      records = [];
      await contextAction("Get Users", "Delete request");
      await waitFor(() => expect(deleteApiRequest).toHaveBeenCalledWith("ws-1", "req-1"));
      await waitFor(() => expect(screen.queryByText("Get Users")).not.toBeInTheDocument());
    } else {
      records = [savedRequest({ parentFolderId: "folder-1" })];
      await dragOnto("Get Users", "Auth");
      await waitFor(() => expect(moveMock).toHaveBeenCalledWith("ws-1", "req-1", "col-1", "folder-1"));
      await waitFor(() => expect(screen.getByText("Auth").closest("[role='treeitem']")).toHaveAttribute("aria-expanded", "true"));
      expect(await treeRow("Get Users")).toHaveAttribute("aria-selected", "true");
    }
    await waitFor(() => expect(client.getQueryData(["api-saved", "ws-1"])).toEqual(records));
    expect(useApiRequestTabStore.getState().byWorkspace["ws-1"]).toBe(before);
    expect(onOpenIntent).not.toHaveBeenCalled();
    if (action === "rename") {
      // Reopening the refreshed request still uses the existing dirty tab.
      act(() => store.openSaved("ws-1", records[0]));
      const reopened = useApiRequestTabStore.getState().byWorkspace["ws-1"];
      expect(reopened.activeTabId).toBe("saved:req-1");
      expect(reopened.tabs.map((tab) => tab.draft)).toEqual(before.tabs.map((tab) => tab.draft));
      expect(reopened.tabs.find((tab) => tab.id === "saved:req-1")?.externalChange).toBe("updated");
    }
  });

  it("rejects moving onto a same-name request hidden by search", async () => {
    listFoldersMock.mockResolvedValue([folder()]);
    listSavedMock.mockResolvedValue([
      savedRequest({ url: "https://api.test/visible-source" }),
      savedRequest({ id: "req-2", name: " get users ", parentFolderId: "folder-1", url: "https://api.test/hidden-target" }),
    ]);
    const { props } = renderTree({ selectedId: "req-1" });
    await treeRow("Get Users");
    fireEvent.change(screen.getByRole("textbox", { name: "Search API requests" }), { target: { value: "visible-source" } });
    expect(screen.queryByText("get users")).not.toBeInTheDocument();
    await dragOnto("Get Users", "Auth");
    expect(await screen.findByText('A request named "Get Users" already exists in the target folder.')).toBeInTheDocument();
    expect(moveMock).not.toHaveBeenCalled();
    expect(reorderRequestsMock).not.toHaveBeenCalled();
    expect(await treeRow("Get Users")).toHaveAttribute("aria-selected", "true");
    expect(props.onOpenIntent).not.toHaveBeenCalled();
  });

  it("moves a request across collections but keeps folder moves within their collection", async () => {
    listCollectionsMock.mockResolvedValue([collection(), collection({ id: "col-2", name: "Accounts" })]);
    listFoldersMock.mockResolvedValue([folder()]);
    renderTree();
    await dragOnto("Auth", "Accounts");
    expect(moveFolderMock).not.toHaveBeenCalled();
    await dragOnto("Get Users", "Accounts");
    await waitFor(() => expect(moveMock).toHaveBeenCalledWith("ws-1", "req-1", "col-2", null));
  });
});
