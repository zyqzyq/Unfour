import { Button, EmptyState, ErrorState, LoadingState, useI18n } from "@unfour/ui";
import type { useApiHistoryPages } from "../hooks/useApiHistoryPages";
import type { ApiOpenIntent } from "../model/types";
import { ApiHistoryTree } from "./ApiHistoryTree";
import { SidebarEmpty } from "./ApiTreeLabels";

export function ApiHistoryResults({ compact = false, filtering, history, onOpenIntent }: {
  compact?: boolean;
  filtering: boolean;
  history: ReturnType<typeof useApiHistoryPages>;
  onOpenIntent: (intent: ApiOpenIntent) => void;
}) {
  const { t } = useI18n();
  const items = history.data ?? [];
  const Empty = compact ? SidebarEmpty : EmptyState;
  const loadMore = () => void history.fetchNextPage({ cancelRefetch: false });
  const error = history.isError && (
    <ErrorState className="min-h-0 p-2">
      <span className="flex flex-wrap items-center justify-center gap-1" role="alert">
        {t("api.sidebar.historyError")}
        <Button
          disabled={history.isFetching}
          onClick={history.isFetchNextPageError ? loadMore : () => void history.refetch()}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("common.actions.retry")}
        </Button>
      </span>
    </ErrorState>
  );

  return (
    <>
      <div className="px-2 py-1 text-[length:var(--u-font-size-caption)] text-[var(--u-color-text-muted)]">
        {t("api.history.scope")}
      </div>
      {history.isPending && <LoadingState className="min-h-0" />}
      {history.isRefetching && <SidebarEmpty>{t("common.state.loading")}</SidebarEmpty>}
      {!history.isFetchNextPageError && error}
      {history.isSuccess && !history.isRefetching && items.length === 0 && (
        <Empty>{t(filtering ? "api.sidebar.historyNoMatches" : compact ? "api.sidebar.historyEmptyCompact" : "api.sidebar.historyEmpty")}</Empty>
      )}
      {history.hasNextPage && (
        <SidebarEmpty>{t("api.history.moreAvailable", { count: items.length })}</SidebarEmpty>
      )}
      {items.length > 0 && <ApiHistoryTree expandAll={filtering} items={items} onOpenIntent={onOpenIntent} />}
      {history.isFetchNextPageError && error}
      {history.hasNextPage && !history.isError && (
        <Button
          className="mt-1 w-full"
          disabled={history.isFetching}
          onClick={loadMore}
          size="sm"
          type="button"
          variant="outline"
        >
          {t(history.isFetchingNextPage ? "common.state.loading" : "api.history.loadMore")}
        </Button>
      )}
    </>
  );
}
