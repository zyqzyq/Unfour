import { useState, type ReactNode } from "react";
import { Clock, FolderOpen } from "lucide-react";
import { cn, SidebarSearch, useI18n } from "@unfour/ui";
import { useApiHistoryPages } from "../hooks/useApiHistoryPages";
import type { ApiOpenIntent } from "../model/types";
import { ApiCollectionTree } from "./ApiCollectionTree";
import { ApiHistoryResults } from "./ApiHistoryResults";

type SidebarTab = "collections" | "history";

const sidebarTabs: Array<{ id: SidebarTab; icon: ReactNode; labelKey: string }> = [
  { id: "collections", icon: <FolderOpen size={14} />, labelKey: "api.sidebar.collections" },
  { id: "history", icon: <Clock size={14} />, labelKey: "api.sidebar.history" },
];

type ApiClientSidebarProps = {
  onNewRequest: () => void;
  onOpenIntent: (intent: ApiOpenIntent) => void;
  selectedId: string | null;
  shellSlot?: boolean;
  workspaceId: string;
};

export function ApiClientSidebar(props: ApiClientSidebarProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<SidebarTab>("collections");

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col",
        !props.shellSlot && "w-[248px] shrink-0 border-r border-[var(--u-color-border)] bg-[var(--u-color-surface)]",
      )}
    >
      <div className="flex h-[var(--u-size-tabbar)] shrink-0 items-center gap-1 border-b border-[var(--u-color-border)] px-3">
        {sidebarTabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              aria-label={t(tab.labelKey)}
              aria-pressed={active}
              className={cn(
                "flex h-[28px] w-[36px] cursor-pointer items-center justify-center rounded-[var(--u-radius-md)] border border-transparent text-[var(--u-color-text-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--u-color-focus)]",
                active
                  ? "border-[color:color-mix(in_srgb,var(--u-color-primary)_22%,transparent)] bg-[var(--u-color-primary-soft)] text-[var(--u-color-primary)]"
                  : "hover:bg-[var(--u-color-surface-hover)] hover:text-[var(--u-color-text)]",
              )}
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              title={t(tab.labelKey)}
              type="button"
            >
              {tab.icon}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        <SidebarContent key={props.workspaceId} activeTab={activeTab} {...props} />
      </div>
    </div>
  );
}

function SidebarContent({
  activeTab, onNewRequest, onOpenIntent, selectedId, workspaceId,
}: ApiClientSidebarProps & { activeTab: SidebarTab }) {
  const { t } = useI18n();
  const [collectionSearch, setCollectionSearch] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const history = useApiHistoryPages(workspaceId, historySearch, activeTab === "history");

  if (activeTab === "collections") {
    return (
      <ApiCollectionTree
        active
        collapsed={false}
        filter={{ value: collectionSearch, onChange: setCollectionSearch }}
        onOpenClient={onNewRequest}
        onOpenIntent={onOpenIntent}
        selectedId={selectedId}
        workspaceId={workspaceId}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col px-1 pt-1">
      <SidebarSearch
        label={t("api.history.search")}
        onChange={setHistorySearch}
        placeholder={t("api.history.search")}
        value={historySearch}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
        <ApiHistoryResults filtering={Boolean(historySearch.trim())} history={history} onOpenIntent={onOpenIntent} />
      </div>
    </div>
  );
}
