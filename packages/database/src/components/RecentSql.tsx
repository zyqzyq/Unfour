import { History, Star } from "lucide-react";
import type { SavedSql } from "@unfour/command-client";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useI18n } from "@unfour/ui";
import type { SqlHistoryEntry } from "../model/types";

export function RecentSql({ entries, saved, onHistory, onSaved, onShowHistory }: {
  entries: SqlHistoryEntry[];
  saved: SavedSql[];
  onHistory: (entry: SqlHistoryEntry) => void;
  onSaved: (sql: SavedSql) => void;
  onShowHistory: () => void;
}) {
  const { t, locale } = useI18n();
  if (!entries.length && !saved.length) return null;
  // Both lists are already newest first.
  const history = entries.slice(0, 3);
  const snippets = saved.slice(0, 3 - history.length);
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button type="button" size="sm" variant="ghost"><History aria-hidden="true" size={14} />{t("database.recent.title")}</Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-80 max-w-[90vw]">
      <p className="px-2 py-1 text-xs text-[var(--u-color-text-muted)]">{t("database.recent.hint")}</p>
      {history.map((entry) => (
        <DropdownMenuItem key={`history:${entry.id}`} onSelect={() => onHistory(entry)}>
          <div className="min-w-0 space-y-1">
            <div className="truncate font-mono">{entry.sql}</div>
            <div className="truncate text-xs text-[var(--u-color-text-muted)]">
              {entry.connectionName} · <time dateTime={entry.executedAt}>{new Date(entry.executedAt).toLocaleString(locale)}</time>
            </div>
          </div>
        </DropdownMenuItem>
      ))}
      {snippets.map((sql) => (
        <DropdownMenuItem key={`saved:${sql.id}`} onSelect={() => onSaved(sql)}>
          <Star aria-hidden="true" size={13} /><span className="truncate">{t("database.recent.saved", { name: sql.name })}</span>
        </DropdownMenuItem>
      ))}
      {!!history.length && <DropdownMenuItem onSelect={onShowHistory}>{t("database.recent.all")}</DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>;
}
