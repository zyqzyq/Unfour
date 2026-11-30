import { useState } from "react";
import { Upload } from "lucide-react";
import { Button, useI18n } from "@unfour/ui";
import type { SshZmodemTransfer } from "@unfour/command-client";
import { formatFileSize } from "../model/sftp-format";
import { formatZmodemError } from "../model/errors";

export function TerminalDropHint({ hint, readOnly }: { hint: "ready" | "unavailable"; readOnly?: boolean }) {
  const { t } = useI18n();
  const key = readOnly ? "readOnlyDrop" : hint === "ready" ? "dropHere" : "returnToShell";
  return <div role="status" className="pointer-events-none absolute inset-x-4 bottom-3 z-10 rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-3 py-2 text-xs text-[var(--u-color-text)]">{t(`ssh.zmodem.${key}`)}</div>;
}

export function TerminalZmodemStatus({ transfer, pending, canPick, onPick, onCancel }: {
  transfer: SshZmodemTransfer | null;
  pending: boolean;
  canPick: boolean;
  onPick: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!transfer || transfer.status === "idle" || dismissed === transfer.transferId) return null;
  const { status, fileName, fileIndex, fileCount, skippedFiles, transferredBytes, totalBytes } = transfer;
  const cancellable = ["offered", "starting", "transferring"].includes(status);
  const dismissedOffer = transfer.errorCode === "SSH_ZMODEM_OFFER_DISMISSED";
  const label = dismissedOffer ? formatZmodemError(transfer.errorCode, t) : t(`ssh.zmodem.status.${status}`);
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-3 py-1.5 text-xs">
      <Upload size={14} aria-hidden="true" className="shrink-0 text-[var(--u-color-text-muted)]" />
      <div className="min-w-0 flex-1" role="status">
        <div className="truncate" title={fileName ?? undefined}>
          {label}{status === "transferring" && fileName ? ` · ${fileIndex}/${fileCount} · ${fileName}` : ""}
          {status === "completed" && skippedFiles > 0 ? ` · ${t("ssh.zmodem.skipped", { count: skippedFiles })}` : ""}
          {transfer.errorCode && !dismissedOffer ? ` · ${formatZmodemError(transfer.errorCode, t)}` : ""}
        </div>
        {status === "transferring" && (
          <div className="flex items-center gap-2 text-[var(--u-color-text-muted)]">
            <progress aria-label={label} className="h-1 flex-1" max={totalBytes || 1} value={transferredBytes} />
            <span>{formatFileSize(transferredBytes)} / {formatFileSize(totalBytes)}</span>
          </div>
        )}
      </div>
      {status === "offered" && <Button size="sm" disabled={!canPick} onClick={onPick}>{t("ssh.zmodem.pick")}</Button>}
      {cancellable && <Button size="sm" variant="secondary" disabled={pending} onClick={onCancel}>{t(status === "offered" ? "ssh.zmodem.dismissOffer" : "ssh.sftp.cancelTransfer")}</Button>}
      {!cancellable && status !== "recovery_required" && <Button size="sm" variant="ghost" onClick={() => setDismissed(transfer.transferId)}>{t("ssh.temporary.dismiss")}</Button>}
    </div>
  );
}
