import { type FormEvent, useState } from "react";
import { Folder, FolderOpen } from "lucide-react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  ErrorState,
  Input,
  TreeView,
  useI18n,
  type TreeViewItem,
} from "@unfour/ui";
import type {
  ApiCollection,
  ApiCollectionFolder,
  ApiSavedRequest,
} from "@unfour/command-client";
import { buildApiCollectionTree, findDuplicateRequestName, type FolderNode } from "../request-utils";
import type { ApiRequestTab, SaveIdentity } from "../model/request-tab-types";
export type { SaveIdentity } from "../model/request-tab-types";

type Target = { collectionId: string; parentFolderId: string | null };

function targetId(collectionId: string, parentFolderId: string | null) {
  return `pick:${collectionId}:${parentFolderId ?? "root"}`;
}

export function ApiSaveDialog({
  collections,
  defaultCollectionId,
  defaultParentFolderId,
  pendingLocation,
  defaultName,
  error: submittedError,
  notice,
  folders,
  onCancel,
  onSave,
  open,
  savedRequests,
  saving,
}: {
  collections: ApiCollection[];
  defaultCollectionId: string | null;
  defaultParentFolderId: string | null;
  pendingLocation?: ApiRequestTab["pendingLocation"];
  defaultName: string;
  error?: string | null;
  notice?: string;
  folders: ApiCollectionFolder[];
  onCancel: () => void;
  onSave: (identity: SaveIdentity) => void;
  open: boolean;
  savedRequests: ApiSavedRequest[];
  saving: boolean;
}) {
  const { t } = useI18n();

  const targets = new Map<string, Target>();
  const registerTarget = (collectionId: string, parentFolderId: string | null) => {
    const id = targetId(collectionId, parentFolderId);
    targets.set(id, { collectionId, parentFolderId });
    return id;
  };

  function folderItem(node: FolderNode, collectionId: string): TreeViewItem {
    return {
      id: registerTarget(collectionId, node.id),
      icon: <Folder size={13} />,
      label: node.name,
      children: node.folders.map((child) => folderItem(child, collectionId)),
    };
  }

  const groups = buildApiCollectionTree(collections, folders, savedRequests);
  const items: TreeViewItem[] = groups.length
    ? groups.map<TreeViewItem>((group) => ({
        id: registerTarget(group.id, null),
        icon: <FolderOpen size={13} />,
        label: group.name,
        children: group.tree.folders.map((folder) =>
          folderItem(folder, group.id),
        ),
      }))
    : [
        {
          id: registerTarget("__default__", null),
          icon: <FolderOpen size={13} />,
          label: t("api.collection.defaultCollection"),
          children: [],
        },
      ];

  const defaultId = defaultCollectionId
    ? targetId(defaultCollectionId, defaultParentFolderId)
    : "";
  const [name, setName] = useState(defaultName);
  const [selectedId, setSelectedId] = useState(defaultId || (groups.length ? items[0]?.id : undefined));
  const [subfolder, setSubfolder] = useState(pendingLocation?.newFolderName ?? "");
  const [creatingNew, setCreatingNew] = useState(Boolean(pendingLocation?.createCollectionName));
  const [newCollectionName, setNewCollectionName] = useState(pendingLocation?.createCollectionName ?? "");
  const [error, setError] = useState<string | null>(null);
  const effectiveSelectedId = selectedId ?? items[0]?.id;
  // The first real list may arrive after mount. Keep its initial selection
  // stable across refetches, even when that destination disappears.
  if (!selectedId && groups.length) setSelectedId(effectiveSelectedId);
  const targetMissing = !creatingNew && !targets.has(effectiveSelectedId);

  const canSave =
    Boolean(name.trim()) &&
    !saving &&
    !targetMissing &&
    (!creatingNew || Boolean(newCollectionName.trim()));

  function handleSave() {
    if (saving) {
      return;
    }
    const sub = subfolder.trim();
    const trimmedName = name.trim();

    if (creatingNew) {
      setError(null);
      onSave({
        collectionId: null,
        createCollectionName: newCollectionName.trim(),
        name: trimmedName,
        newFolderName: sub || undefined,
        parentFolderId: null,
      });
      return;
    }

    const target = targets.get(effectiveSelectedId);
    if (!target) return;
    // __default__ means let backend create default collection
    const collectionId = target.collectionId === "__default__" ? null : target.collectionId;
    const parentFolderId = target.parentFolderId;

    // Only check duplicates when saving to an existing location without a new subfolder
    if (!sub) {
      const duplicate = findDuplicateRequestName(
        savedRequests,
        trimmedName,
        collectionId,
        parentFolderId,
      );
      if (duplicate) {
        setError(t("api.save.duplicateName", { name: trimmedName }));
        return;
      }
    }

    setError(null);
    onSave({
      collectionId,
      name: trimmedName,
      newFolderName: sub || undefined,
      parentFolderId,
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) {
      return;
    }
    handleSave();
  }

  const visibleError = targetMissing ? t("api.save.locationMissing") : error ?? submittedError;

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !saving) {
          onCancel();
        }
      }}
      open={open}
    >
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (saving) {
            event.preventDefault();
          }
        }}
        onInteractOutside={(event) => {
          if (saving) {
            event.preventDefault();
          }
        }}
        onPointerDownOutside={(event) => {
          if (saving) {
            event.preventDefault();
          }
        }}
        title={t("api.save.title")}
      >
        <DialogHeader>
          <DialogTitle>{t("api.save.title")}</DialogTitle>
        </DialogHeader>
        <form className="flex min-h-0 flex-col" onSubmit={handleSubmit}>
        <DialogBody className="space-y-4">
          {notice && <p className="text-[12px] text-[var(--u-color-text-muted)]">{notice}</p>}
          <label className="block space-y-1">
            <span className="text-[12px] font-medium">{t("api.save.name")}</span>
            <Input
              autoFocus
              disabled={saving}
              maxLength={120}
              onChange={(event) => {
                setName(event.target.value);
                if (error) setError(null);
              }}
              value={name}
            />
          </label>

          <div className="space-y-1">
            <span className="text-[12px] font-medium">{t("api.save.location")}</span>
            <div
              className="max-h-[200px] overflow-y-auto rounded-[var(--u-radius-lg)] border border-[var(--u-color-border)] bg-[var(--u-color-canvas)] p-2"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                }
              }}
            >
              <TreeView
                defaultExpandedIds={collectExpandableIds(items)}
                items={items}
                onSelect={(item) => {
                  if (!saving && targets.has(item.id)) {
                    setCreatingNew(false);
                    setSelectedId(item.id);
                  }
                }}
                selectedId={creatingNew ? null : effectiveSelectedId}
              />
            </div>
            <button
              className={`text-[12px] ${
                creatingNew
                  ? "font-semibold text-[var(--u-color-primary)]"
                  : "text-[var(--u-color-text-muted)] hover:text-[var(--u-color-text)]"
              }`}
              onClick={() => setCreatingNew((value) => !value)}
              disabled={saving}
              type="button"
            >
              {t("api.save.newCollection")}
            </button>
          </div>

          {creatingNew && (
            <label className="block space-y-1">
              <span className="text-[12px] font-medium">
                {t("api.save.newCollectionLabel")}
              </span>
              <Input
                onChange={(event) => setNewCollectionName(event.target.value)}
                disabled={saving}
                placeholder={t("api.save.newCollectionPlaceholder")}
                value={newCollectionName}
              />
            </label>
          )}
          <label className="block space-y-1">
            <span className="text-[12px] font-medium">{t("api.save.subfolder")}</span>
            <Input
              onChange={(event) => setSubfolder(event.target.value)}
              disabled={saving}
              placeholder={t("api.save.subfolderPlaceholder")}
              value={subfolder}
            />
          </label>
          {visibleError ? (
            <ErrorState className="min-h-[48px]">{visibleError}</ErrorState>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button disabled={saving} onClick={onCancel} type="button" variant="ghost">
            {t("api.save.cancel")}
          </Button>
          <Button disabled={!canSave} type="submit">
            {saving ? t("api.save.saving") : t("api.save.save")}
          </Button>
        </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function collectExpandableIds(items: TreeViewItem[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (item.children?.length) {
      ids.push(item.id);
      ids.push(...collectExpandableIds(item.children));
    }
  }
  return ids;
}
