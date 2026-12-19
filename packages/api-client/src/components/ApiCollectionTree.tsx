import { useState } from "react";
import { Send } from "lucide-react";
import { SidebarRow, SidebarSearch, TreeView, useI18n } from "@unfour/ui";
import { buildApiCollectionTree } from "../request-utils";
import type { ApiOpenIntent } from "../model/types";
import { useApiCollectionFolders } from "../hooks/useApiCollectionFolders";
import { useApiCollections } from "../hooks/useApiCollections";
import { useApiCollectionRequestActions } from "../hooks/useApiCollectionRequestActions";
import { useApiCollectionTreeData } from "../hooks/useApiCollectionTreeData";
import { useApiCollectionTreeDialogs } from "../hooks/useApiCollectionTreeDialogs";
import { useApiCollectionTreeDrop } from "../hooks/useApiCollectionTreeDrop";
import { ApiCollectionToolbarActions } from "./ApiCollectionToolbarActions";
import { ApiCollectionTreeDialogs } from "./ApiCollectionTreeDialogs";
import { ApiCollectionHistorySection } from "./ApiCollectionHistorySection";
import { SidebarEmpty } from "./ApiTreeLabels";
import { collectExpandableIds, collectionTreeItems } from "./api-collection-tree-helpers";

export function ApiCollectionTree({
  active,
  collapsed,
  filter,
  onOpenClient,
  onOpenIntent,
  selectedId,
  workspaceId,
}: {
  active: boolean;
  collapsed: boolean;
  filter?: { value: string; onChange: (value: string) => void };
  onOpenClient: () => void;
  onOpenIntent: (intent: ApiOpenIntent) => void;
  selectedId: string | null;
  workspaceId: string;
}) {
  const { t } = useI18n();
  const [localSearch, setLocalSearch] = useState("");
  const { value: search, onChange: setSearch } = filter ?? { value: localSearch, onChange: setLocalSearch };
  const [importedId, setImportedId] = useState<string | null>(null);
  const collections = useApiCollections(workspaceId);
  const folderActions = useApiCollectionFolders(workspaceId);
  const requestActions = useApiCollectionRequestActions(workspaceId);
  const { requests, visibleRequests } = useApiCollectionTreeData(
    workspaceId, search, folderActions.folders,
  );
  const dialogs = useApiCollectionTreeDialogs({
    collections, folders: folderActions, requestActions, requests,
  });
  const collectionGroups = buildApiCollectionTree(
    collections.collections, folderActions.folders, visibleRequests,
  );
  const drop = useApiCollectionTreeDrop({
    collectionGroups, folderActions, requests, visibleRequests, onError: dialogs.showError,
    reorderCollections: collections.reorderCollections,
  });
  const items = collectionTreeItems(collectionGroups, {
    duplicate: requestActions.duplicateMutation.mutate,
    onOpenIntent,
    remove: requestActions.deleteMutation.mutate,
    rename: dialogs.renameRequestItem,
    t,
  }, {
    addFolder: dialogs.openFolder,
    renameCollection: dialogs.renameCollection,
    deleteCollection: dialogs.deleteCollectionItem,
    exportCollection: dialogs.exportCollectionItem,
    renameFolder: dialogs.renameFolderItem,
    deleteFolder: dialogs.deleteFolderItem,
    reorderCollections: collections.reorderCollections,
    reorderPending: collections.reorderPending,
    t,
  });
  const expandableIds = collectExpandableIds(items);
  // Existing imports and searches reset expansion when the set of branches changes.
  // Reordering those same branches keeps the tree mounted.
  const treeKey = JSON.stringify([workspaceId, [...expandableIds].sort()]);

  if (collapsed) {
    return (
      <SidebarRow active={active} onClick={onOpenClient} title={t("api.sidebar.restClient")}>
        <Send size={14} />
      </SidebarRow>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 p-1">
        <SidebarSearch
          label={t("api.sidebar.searchAria")}
          onChange={setSearch}
          placeholder={t("api.sidebar.searchPlaceholder")}
          value={search}
        />
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--u-color-text-muted)]">
          {t("api.sidebar.collections")}
        </span>
        <ApiCollectionToolbarActions
          key={workspaceId}
          onImported={(id) => { setSearch(""); setImportedId(`collection:${id}`); }}
          createPending={collections.createMut.isPending}
          onCreate={dialogs.openCollection}
          workspaceId={workspaceId}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {items.length ? (
          <TreeView
            canDrag={(item) => !item.id.startsWith("collection:") || !collections.reorderPending}
            canDrop={(source, target, position) =>
              !(source.id.startsWith("collection:") && collections.reorderPending) &&
              drop.canDrop(source, target, position)}
            defaultExpandedIds={expandableIds}
            items={items}
            key={treeKey}
            onDrop={drop.onDrop}
            onSelect={(item) => {
              setImportedId(null);
              if (item.id.startsWith("request:")) {
                onOpenIntent({
                  kind: "saved",
                  nonce: Date.now(),
                  requestId: item.id.slice("request:".length),
                });
              }
            }}
            selectedId={importedId ?? (selectedId ? `request:${selectedId}` : null)}
          />
        ) : (
          <SidebarEmpty>{t("api.collection.none")}</SidebarEmpty>
        )}
      </div>
      <ApiCollectionHistorySection
        onOpenIntent={onOpenIntent}
        search={search}
        workspaceId={workspaceId}
      />
      <ApiCollectionTreeDialogs dialogs={dialogs} workspaceId={workspaceId} />
    </div>
  );
}
