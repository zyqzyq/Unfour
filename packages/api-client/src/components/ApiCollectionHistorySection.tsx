import { useId, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { SidebarRow, useI18n } from "@unfour/ui";
import { useApiHistoryPages } from "../hooks/useApiHistoryPages";
import type { ApiOpenIntent } from "../model/types";
import { ApiHistoryResults } from "./ApiHistoryResults";

const expandedKey = "unfour.api.collection-history-expanded";

export function ApiCollectionHistorySection({ search, workspaceId, onOpenIntent }: {
  search: string;
  workspaceId: string;
  onOpenIntent: (intent: ApiOpenIntent) => void;
}) {
  const { t } = useI18n();
  const contentId = useId();
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem(expandedKey) === "true";
    } catch {
      return false;
    }
  });
  const toggleLabel = t(expanded ? "api.sidebar.collapseHistory" : "api.sidebar.expandHistory");
  const Chevron = expanded ? ChevronDown : ChevronUp;
  const filtering = Boolean(search.trim());
  const history = useApiHistoryPages(workspaceId, search, expanded || filtering);
  const count = history.data?.length ?? 0;
  const matchStatus = history.isSuccess && !history.isRefetching
    ? t("api.sidebar.historyMatches", { count: history.hasNextPage ? `${count}+` : count })
    : !expanded && t(history.isError ? "api.history.searchFailed" : "common.state.loading");

  function toggleHistory() {
    setExpanded(!expanded);
    try {
      localStorage.setItem(expandedKey, String(!expanded));
    } catch {
      // The disclosure still works when preferences cannot be saved.
    }
  }

  return (
    <section className="flex max-h-[min(220px,45%)] shrink-0 flex-col border-t border-[var(--u-color-border)]">
      <SidebarRow
        aria-controls={contentId}
        aria-expanded={expanded}
        aria-label={toggleLabel}
        aria-describedby={filtering && matchStatus ? `${contentId}-count` : undefined}
        className="shrink-0 cursor-pointer rounded-none px-3 focus-visible:ring-inset"
        onClick={toggleHistory}
        title={toggleLabel}
      >
        <span className="flex-1 font-semibold">{t("api.sidebar.history")}</span>
        {filtering && matchStatus && (
          <span className="text-[length:var(--u-font-size-caption)] tabular-nums" id={`${contentId}-count`}>
            {matchStatus}
          </span>
        )}
        <Chevron aria-hidden="true" size={14} />
      </SidebarRow>
      <div className="min-h-0 overflow-y-auto px-2 pb-2" hidden={!expanded} id={contentId}>
        {expanded && <ApiHistoryResults compact filtering={filtering} history={history} onOpenIntent={onOpenIntent} />}
      </div>
    </section>
  );
}
