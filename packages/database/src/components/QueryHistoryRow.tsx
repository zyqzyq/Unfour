import { ChevronDown, ChevronRight, Copy, SquareArrowOutUpRight } from "lucide-react";
import { useId, useState } from "react";
import { Button, StatusBadge, useI18n } from "@unfour/ui";
import type { SqlHistoryEntry } from "../model/types";

export function QueryHistoryRow({ entry, onOpen }: { entry: SqlHistoryEntry; onOpen: (entry: SqlHistoryEntry) => void }) {
  const { t, locale } = useI18n();
  const previewId = useId();
  const [expanded, setExpanded] = useState(false);
  const success = entry.status === "success";
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return <li className="border-b border-[var(--u-color-border)]">
    <div className="flex items-start gap-1 px-2 py-1">
      <Button aria-controls={expanded ? previewId : undefined} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)} size="sm" variant="ghost" type="button">
        <Chevron aria-hidden="true" size={14} />{t("database.history.preview")}
      </Button>
      <button className="grid min-w-0 flex-1 cursor-pointer gap-1 rounded-[var(--u-radius-sm)] px-2 py-1 text-left hover:bg-[var(--u-color-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--u-color-focus)]"
        onClick={() => onOpen(entry)} title={t("database.history.open")} type="button">
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-[8ch] flex-1 truncate font-mono" title={entry.sql}>{entry.sql}</span>
          <span className="inline-flex items-center gap-1 text-[var(--u-color-primary)]">
            <SquareArrowOutUpRight aria-hidden="true" size={12} />{t("database.history.open")}
          </span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[var(--u-color-text-muted)]">
          <StatusBadge tone={success ? "success" : "danger"}>
            {t(success ? "database.history.statusSuccess" : "database.history.statusFailed")}
          </StatusBadge>
          <span className="max-w-full truncate" title={entry.connectionName}>{entry.connectionName}</span>
          <time className="tabular-nums" dateTime={entry.executedAt}>{formatHistoryTime(entry.executedAt, locale)}</time>
          <span className="min-w-0 flex-1 truncate text-end" title={entry.error}>{success
            ? t("database.history.rows", { count: entry.rowCount ?? entry.affectedRows ?? 0 })
            : entry.error}</span>
        </span>
      </button>
    </div>
    {expanded && <HistoryPreview entry={entry} id={previewId} />}
  </li>;
}

function HistoryPreview({ entry, id }: { entry: SqlHistoryEntry; id: string }) {
  const { t } = useI18n();
  const [copyStatus, setCopyStatus] = useState<"copied" | "failed" | null>(null);
  async function copyError() {
    if (!entry.error) return;
    try {
      await navigator.clipboard.writeText(entry.error);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }
  const metadata = [
    [t("database.connection.selectAria"), entry.connectionName],
    [t("database.fields.database"), entry.catalog],
    [t("database.history.schema"), entry.schema],
    [t("database.history.duration"), entry.durationMs != null ? `${entry.durationMs} ms` : undefined],
  ];
  return <div id={id} className="select-text space-y-2 border-t border-[var(--u-color-border)] bg-[var(--u-color-surface-subtle)] px-4 py-2">
    <dl className="flex flex-wrap gap-x-4 gap-y-1">
      {metadata.map(([label, value]) => value && <div key={label} className="flex min-w-0 gap-1.5">
        <dt className="text-[var(--u-color-text-muted)]">{label}</dt><dd className="break-all font-medium">{value}</dd>
      </div>)}
    </dl>
    <pre aria-label={t("database.batch.sql")} className="whitespace-pre-wrap break-all rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] bg-[var(--u-color-canvas)] px-2 py-1.5 font-mono">{entry.sql}</pre>
    {entry.error && <div>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={copyError} size="sm" type="button" variant="ghost"><Copy size={13} />{t("database.history.copyError")}</Button>
        <span role="status">{copyStatus && t(copyStatus === "copied" ? "database.result.copied" : "feedback.database.clipboardFailed")}</span>
      </div>
      <pre className="whitespace-pre-wrap break-all font-mono text-[var(--u-color-danger-text)]">{entry.error}</pre>
    </div>}
  </div>;
}

function formatHistoryTime(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(locale, { timeStyle: "medium", ...(today ? {} : { dateStyle: "short" }) });
}
