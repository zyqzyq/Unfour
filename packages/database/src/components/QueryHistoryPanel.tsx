import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, ConfirmDialog, EmptyState, ErrorState, Input, LoadingState, Toolbar, useI18n } from "@unfour/ui";
import { MAX_HISTORY_ENTRIES, useClearQueryHistory, useQueryHistoryEntries } from "../hooks/useQueryHistory";
import type { SqlHistoryEntry } from "../model/types";
import { formatDatabaseError } from "../result-utils";
import { QueryHistoryRow } from "./QueryHistoryRow";

export function QueryHistoryPanel({ active, hasHistory, onSearch, onSelect, search, workspaceId, workspaceName }: {
  active: boolean;
  hasHistory: boolean;
  onSearch: (value: string) => void;
  onSelect: (entry: SqlHistoryEntry) => void;
  search: string;
  workspaceId: string;
  workspaceName: string;
}) {
  const { t } = useI18n();
  const term = search.trim();
  const [debounced, setDebounced] = useState(term);
  const [confirmOpen, setConfirmOpen] = useState(false);
  useEffect(() => {
    if (term === debounced) return;
    const timer = window.setTimeout(() => setDebounced(term), 180);
    return () => window.clearTimeout(timer);
  }, [debounced, term]);
  const waiting = Boolean(term && term !== debounced);
  const history = useQueryHistoryEntries(workspaceId, MAX_HISTORY_ENTRIES, term ? debounced : "", active && !waiting);
  const clear = useClearQueryHistory();
  const entries = history.data ?? [];

  return (
    <>
      <Toolbar className="h-auto min-h-10 flex-wrap gap-2 px-3 py-1.5">
        <Input
          aria-label={t("database.history.search")}
          className="h-7 w-60 max-w-full"
          onChange={(event) => onSearch(event.target.value)}
          placeholder={t("database.history.search")}
          type="search"
          value={search}
        />
        <Button disabled={!hasHistory && entries.length === 0} onClick={() => { clear.reset(); setConfirmOpen(true); }} size="sm" variant="outline">
          <Trash2 size={13} />
          {t("database.actions.clearHistory")}
        </Button>
      </Toolbar>
      {waiting || history.isPending ? (
        <LoadingState>{t("common.state.loading")}</LoadingState>
      ) : history.isError ? (
        <ErrorState>{formatDatabaseError(history.error, t)}{" "}
          <Button size="sm" variant="outline" onClick={() => void history.refetch()}>{t("common.actions.retry")}</Button>
        </ErrorState>
      ) : entries.length === 0 ? (
        <EmptyState className="m-2 min-h-0 flex-1">{t(term ? "database.history.noMatches" : "database.history.empty")}</EmptyState>
      ) : (
        <ul className="min-h-0 flex-1 overflow-auto text-[12px]">
          {entries.map((entry) => (
            <QueryHistoryRow key={entry.id} entry={entry} onOpen={onSelect} />
          ))}
        </ul>
      )}
      <ConfirmDialog
        confirmLabel={t(clear.isError ? "common.actions.retry" : "database.actions.clearHistory")}
        description={<>
          {t("database.history.clearDescription", { workspace: workspaceName })}
          {clear.isError && <span className="mt-2 block break-words text-[var(--u-color-danger)]" role="alert">
            {formatDatabaseError(clear.error, t)}
          </span>}
        </>}
        onConfirm={() => clear.mutate(workspaceId, { onSuccess: () => setConfirmOpen(false) })}
        onOpenChange={setConfirmOpen}
        open={active && confirmOpen}
        pending={clear.isPending}
        title={t("database.history.clearTitle")}
      />
    </>
  );
}
