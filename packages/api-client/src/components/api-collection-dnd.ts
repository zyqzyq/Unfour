import type { ApiCollectionFolder, ApiSavedRequest } from "@unfour/command-client";
import type { TreeViewDropPosition, TreeViewItem } from "@unfour/ui";
import type { ApiCollectionGroup, FolderNode } from "../request-utils";

type DropLocation = {
  collectionId: string;
  parentFolderId: string | null;
};

type DropIndex = {
  collectionIds: Set<string>;
  folderById: Map<string, ApiCollectionFolder>;
  folderLocationById: Map<string, DropLocation>;
  folderSiblingIdsByLocation: Map<string, string[]>;
  requestById: Map<string, ApiSavedRequest>;
  requestLocationById: Map<string, DropLocation>;
  requestSiblingIdsByLocation: Map<string, string[]>;
};

export type ApiCollectionDropAction =
  | { kind: "reorder-collections"; collectionIds: string[] }
  | {
      kind: "move-folder";
      folderId: string;
      targetParentFolderId: string | null;
    }
  | {
      kind: "reorder-folders";
      collectionId: string;
      folderIds: string[];
      parentFolderId: string | null;
    }
  | {
      kind: "move-request";
      collectionId: string;
      parentFolderId: string | null;
      requestId: string;
    }
  | {
      kind: "reorder-requests";
      collectionId: string;
      parentFolderId: string | null;
      requestIds: string[];
    };

export function createApiCollectionDropController(
  collectionGroups: ApiCollectionGroup[],
  folders: ApiCollectionFolder[],
  requests: ApiSavedRequest[],
) {
  const index = buildDropIndex(collectionGroups, folders, requests);

  return {
    canDrop: (
      source: TreeViewItem,
      target: TreeViewItem,
      position: TreeViewDropPosition,
    ) => source.id.startsWith("collection:")
      ? isCollectionDropTarget(index, source, target, position)
      : Boolean(dropActionFor(index, source, target, position)),
    dropAction: (
      source: TreeViewItem,
      target: TreeViewItem,
      position: TreeViewDropPosition,
    ) => dropActionFor(index, source, target, position),
  };
}

function buildDropIndex(
  collectionGroups: ApiCollectionGroup[],
  folders: ApiCollectionFolder[],
  requests: ApiSavedRequest[],
): DropIndex {
  const index: DropIndex = {
    collectionIds: new Set(collectionGroups.map((group) => group.id)),
    folderById: new Map(folders.map((folder) => [folder.id, folder])),
    folderLocationById: new Map(),
    folderSiblingIdsByLocation: new Map(),
    requestById: new Map(requests.map((request) => [request.id, request])),
    requestLocationById: new Map(),
    requestSiblingIdsByLocation: new Map(),
  };

  for (const group of collectionGroups) {
    const rootLocation = {
      collectionId: group.id,
      parentFolderId: null,
    };
    index.folderSiblingIdsByLocation.set(
      locationKey(rootLocation),
      group.tree.folders.map((folder) => folder.id),
    );
    index.requestSiblingIdsByLocation.set(
      locationKey(rootLocation),
      group.tree.rootRequests.map((request) => request.id),
    );
    for (const request of group.tree.rootRequests) {
      index.requestLocationById.set(request.id, rootLocation);
    }
    for (const folder of group.tree.folders) {
      indexFolder(index, folder, rootLocation);
    }
  }

  return index;
}

function indexFolder(index: DropIndex, folder: FolderNode, location: DropLocation) {
  index.folderLocationById.set(folder.id, location);
  for (const request of folder.requests) {
    index.requestLocationById.set(request.id, {
      collectionId: folder.collectionId,
      parentFolderId: folder.id,
    });
  }

  const childLocation = {
    collectionId: folder.collectionId,
    parentFolderId: folder.id,
  };
  index.folderSiblingIdsByLocation.set(
    locationKey(childLocation),
    folder.folders.map((child) => child.id),
  );
  index.requestSiblingIdsByLocation.set(
    locationKey(childLocation),
    folder.requests.map((request) => request.id),
  );
  for (const child of folder.folders) {
    indexFolder(index, child, childLocation);
  }
}

function dropActionFor(
  index: DropIndex,
  source: TreeViewItem,
  target: TreeViewItem,
  position: TreeViewDropPosition,
): ApiCollectionDropAction | null {
  if (source.id.startsWith("collection:")) {
    if (!isCollectionDropTarget(index, source, target, position)) return null;
    const collectionIds = reorderSiblingIds(
      [...index.collectionIds],
      source.id.slice("collection:".length),
      target.id.slice("collection:".length),
      position,
    );
    return collectionIds ? { kind: "reorder-collections", collectionIds } : null;
  }
  if (source.id.startsWith("request:")) {
    return requestDropAction(index, source.id.slice("request:".length), target, position);
  }
  if (source.id.startsWith("folder:")) {
    return folderDropAction(index, source.id.slice("folder:".length), target, position);
  }
  return null;
}

function isCollectionDropTarget(
  index: DropIndex, source: TreeViewItem, target: TreeViewItem, position: TreeViewDropPosition,
): position is "before" | "after" {
  // Accept a valid but unchanged edge so the tree never falls back to the opposite edge.
  return position !== "inside" && source.id !== target.id && target.id.startsWith("collection:") &&
    index.collectionIds.has(source.id.slice("collection:".length)) &&
    index.collectionIds.has(target.id.slice("collection:".length));
}

function requestDropAction(
  index: DropIndex,
  requestId: string,
  target: TreeViewItem,
  position: TreeViewDropPosition,
): ApiCollectionDropAction | null {
  const request = index.requestById.get(requestId);
  if (!request) {
    return null;
  }

  if (position === "inside") {
    const targetLocation = dropTargetLocation(index, target.id);
    if (!targetLocation || sameLocation(request, targetLocation)) {
      return null;
    }
    return {
      kind: "move-request",
      collectionId: targetLocation.collectionId,
      parentFolderId: targetLocation.parentFolderId,
      requestId,
    };
  }

  const targetRequestId = target.id.startsWith("request:")
    ? target.id.slice("request:".length)
    : null;
  const targetLocation = targetRequestId
    ? index.requestLocationById.get(targetRequestId)
    : null;
  const sourceLocation = index.requestLocationById.get(requestId);
  if (!targetRequestId || !targetLocation || !sourceLocation) {
    return null;
  }
  if (!sameLocation(sourceLocation, targetLocation)) {
    return null;
  }
  return reorderRequestAction(
    index.requestSiblingIdsByLocation.get(locationKey(targetLocation)) ?? [],
    requestId,
    targetRequestId,
    position,
    targetLocation,
  );
}

function folderDropAction(
  index: DropIndex,
  folderId: string,
  target: TreeViewItem,
  position: TreeViewDropPosition,
): ApiCollectionDropAction | null {
  const folder = index.folderById.get(folderId);
  if (!folder) {
    return null;
  }

  if (position === "inside") {
    const targetLocation = dropTargetLocation(index, target.id);
    if (!targetLocation || targetLocation.collectionId !== folder.collectionId) {
      return null;
    }
    if (
      targetLocation.parentFolderId === folder.parentFolderId ||
      targetLocation.parentFolderId === folderId ||
      isDescendantFolder(index, targetLocation.parentFolderId, folderId)
    ) {
      return null;
    }
    return {
      kind: "move-folder",
      folderId,
      targetParentFolderId: targetLocation.parentFolderId,
    };
  }

  const targetFolderId = target.id.startsWith("folder:")
    ? target.id.slice("folder:".length)
    : null;
  const targetLocation = targetFolderId
    ? index.folderLocationById.get(targetFolderId)
    : null;
  const sourceLocation = index.folderLocationById.get(folderId);
  if (!targetFolderId || !targetLocation || !sourceLocation) {
    return null;
  }
  if (!sameLocation(sourceLocation, targetLocation)) {
    return null;
  }
  return reorderFolderAction(
    index.folderSiblingIdsByLocation.get(locationKey(targetLocation)) ?? [],
    folderId,
    targetFolderId,
    position,
    targetLocation,
  );
}

function reorderFolderAction(
  siblingIds: string[],
  sourceId: string,
  targetId: string,
  position: "before" | "after",
  location: DropLocation,
): ApiCollectionDropAction | null {
  const nextIds = reorderSiblingIds(siblingIds, sourceId, targetId, position);
  if (!nextIds) {
    return null;
  }
  return {
    kind: "reorder-folders",
    collectionId: location.collectionId,
    folderIds: nextIds,
    parentFolderId: location.parentFolderId,
  };
}

function reorderRequestAction(
  siblingIds: string[],
  sourceId: string,
  targetId: string,
  position: "before" | "after",
  location: DropLocation,
): ApiCollectionDropAction | null {
  const nextIds = reorderSiblingIds(siblingIds, sourceId, targetId, position);
  if (!nextIds) {
    return null;
  }
  return {
    kind: "reorder-requests",
    collectionId: location.collectionId,
    parentFolderId: location.parentFolderId,
    requestIds: nextIds,
  };
}

export function reorderSiblingIds(
  siblingIds: string[],
  sourceId: string,
  targetId: string,
  position: "before" | "after",
) {
  const nextIds = siblingIds.filter((id) => id !== sourceId);
  const targetIndex = nextIds.indexOf(targetId);
  if (targetIndex < 0) {
    return null;
  }
  nextIds.splice(position === "before" ? targetIndex : targetIndex + 1, 0, sourceId);
  if (sameOrder(siblingIds, nextIds)) {
    return null;
  }
  return nextIds;
}

function dropTargetLocation(index: DropIndex, itemId: string): DropLocation | null {
  if (itemId.startsWith("collection:")) {
    return {
      collectionId: itemId.slice("collection:".length),
      parentFolderId: null,
    };
  }
  if (itemId.startsWith("folder:")) {
    const folder = index.folderById.get(itemId.slice("folder:".length));
    return folder
      ? {
          collectionId: folder.collectionId,
          parentFolderId: folder.id,
        }
      : null;
  }
  return null;
}

function sameLocation(
  left: DropLocation | ApiSavedRequest,
  right: DropLocation,
) {
  return (
    left.collectionId === right.collectionId &&
    left.parentFolderId === right.parentFolderId
  );
}

function isDescendantFolder(
  index: DropIndex,
  maybeDescendantId: string | null,
  ancestorId: string,
) {
  let currentId = maybeDescendantId;
  while (currentId) {
    if (currentId === ancestorId) {
      return true;
    }
    currentId = index.folderById.get(currentId)?.parentFolderId ?? null;
  }
  return false;
}

function sameOrder(left: string[], right: string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function locationKey(location: DropLocation) {
  return `${location.collectionId}:${location.parentFolderId ?? ""}`;
}
