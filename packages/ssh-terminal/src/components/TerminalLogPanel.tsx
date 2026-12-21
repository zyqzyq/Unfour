import { Activity, Check, Copy, Download, LoaderCircle, Minus } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useMutation } from "@tanstack/react-query";
import { exportSshLog, type SshLogExportInput } from "@unfour/command-client";
import {
  BottomPanel,
  EmptyState,
  IconButton,
  StatusBadge,
  Toolbar,
  ToolbarGroup,
  useI18n,
} from "@unfour/ui";
import { useTerminalStore } from "../model/terminal-state";
import { redactTerminalLog } from "../model/errors";

const EMPTY_EVENTS: never[] = [];

export function TerminalLogPanel({
  collapsed,
  height,
  onCollapse,
  onHeightChange,
  workspaceId,
}: {
  collapsed?: boolean;
  height?: number;
  onCollapse: () => void;
  onHeightChange: (height: number) => void;
  workspaceId: string;
}) {
  const { t } = useI18n();
  // The shell can switch workspaces before the terminal activates its new slice.
  const activeSessionId = useTerminalStore((state) =>
    state.workspaceId === workspaceId ? state.activeSessionId : null,
  );
  // Collapsed by default in the shell. Skip rebuilding the full log string on
  // every PTY chunk while the panel is hidden (critical when Tasks keeps SSH
  // mounted with live sessions underneath).
  const terminalEvents = useTerminalStore((state) =>
    collapsed || state.workspaceId !== workspaceId ? EMPTY_EVENTS : state.terminalEvents,
  );
  const events = useMemo(() => terminalEvents.filter(
    (event) => event.sessionId === activeSessionId && event.kind !== "input",
  ), [activeSessionId, terminalEvents]);
  const exportedLog = useTerminalStore((state) =>
    state.workspaceId === workspaceId ? state.exportedLog : null,
  );
  const setExportedLog = useTerminalStore((state) => state.setExportedLog);
  const visibleLog = useMemo(() => {
    if (collapsed) {
      return "";
    }
    if (exportedLog !== null) return redactTerminalLog(exportedLog);
    // IPC chunks can split both a sensitive field name and its value. Insert
    // metadata only between complete lines, then redact the assembled stream.
    const fragments: string[] = [];
    const deferred: string[] = [];
    let continued = false;
    for (const event of events) {
      const prefix = `[${event.createdAt}] ${event.kind} `;
      if (event.kind !== "output") {
        // Close and resize notifications are independent of the PTY stream.
        // They can arrive even between two halves of the same field name.
        (continued ? deferred : fragments).push(prefix, event.data.trimEnd(), "\n");
        continue;
      }
      if (!continued) fragments.push(prefix);
      if (event.startsMidLine) fragments.push("<redacted>");
      const end = event.data.indexOf("\n");
      if (deferred.length && end >= 0) {
        fragments.push(event.data.slice(0, end + 1), ...deferred, event.data.slice(end + 1));
        deferred.length = 0;
      } else fragments.push(event.data);
      continued = !event.data.endsWith("\n");
    }
    if (deferred.length) fragments.push("\n", ...deferred);
    return redactTerminalLog(fragments.join("").trimEnd());
  }, [collapsed, events, exportedLog]);

  const exportMutation = useMutation({
    mutationKey: ["ssh-log-export", workspaceId, activeSessionId],
    gcTime: 0,
    mutationFn: async (owner: SshLogExportInput) => {
      const log = await exportSshLog(owner);
      if (log.sessionId !== owner.sessionId) throw new Error("Unexpected SSH log session");
      return redactTerminalLog(log.content);
    },
  });
  function exportLog() {
    if (!activeSessionId) return;
    // Per-call callbacks detach when the panel unmounts or changes session.
    exportMutation.mutate({ workspaceId, sessionId: activeSessionId }, {
      onSuccess: (content, owner) => setExportedLog(owner, content),
    });
  }
  const copyMutation = useMutation({
    mutationKey: ["ssh-log-copy", workspaceId, activeSessionId],
    gcTime: 0,
    mutationFn: async (content: string) => {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(content);
    },
  });
  const { isSuccess: copied, reset: resetCopy } = copyMutation;
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(resetCopy, 1800);
    return () => window.clearTimeout(timer);
  }, [copied, resetCopy]);

  return (
    <BottomPanel
      className="flex flex-col"
      collapsed={collapsed}
      height={height}
      onHeightChange={onHeightChange}
      resizable
    >
      <Toolbar>
        <ToolbarGroup>
          <Activity size={14} />
          <span className="text-[12px] font-semibold text-[var(--u-color-text)]">
            {t("ssh.logs.title")}
          </span>
          <StatusBadge>{events.length}</StatusBadge>
        </ToolbarGroup>
        <ToolbarGroup>
          <IconButton
            disabled={!visibleLog || copyMutation.isPending}
            label={t("ssh.logs.copy")}
            onClick={() => copyMutation.mutate(visibleLog)}
          >
            {copyMutation.isPending ? <LoaderCircle className="animate-spin" size={14} /> : copied ? <Check size={14} /> : <Copy size={14} />}
          </IconButton>
          <IconButton
            disabled={!activeSessionId || exportMutation.isPending}
            label={t(exportMutation.isPending ? "ssh.logs.exporting" : "ssh.logs.export")}
            onClick={exportLog}
          >
            {exportMutation.isPending ? <LoaderCircle className="animate-spin" size={14} /> : <Download size={14} />}
          </IconButton>
          <IconButton label={t("ssh.logs.collapse")} onClick={onCollapse}>
            <Minus size={14} />
          </IconButton>
        </ToolbarGroup>
      </Toolbar>
      {copyMutation.isError ? (
        <p role="alert" className="px-2 py-1 text-xs text-[var(--u-color-danger)]">{t("ssh.logs.copyFailed")}</p>
      ) : copied && (
        <p role="status" className="px-2 py-1 text-xs text-[var(--u-color-success)]">{t("ssh.logs.copied")}</p>
      )}
      {exportMutation.isError && <p role="alert" className="px-2 py-1 text-xs text-[var(--u-color-danger)]">{t("ssh.logs.exportFailed")}</p>}
      <div className="min-h-0 flex-1 overflow-auto p-2">
        {visibleLog ? (
          <pre className="min-h-full whitespace-pre-wrap break-words font-mono text-[12px] leading-5 text-[var(--u-color-text-muted)]">
            {visibleLog}
          </pre>
        ) : (
          <EmptyState className="h-full min-h-0">
            <div className="space-y-1">
              <p>{t("ssh.logs.empty")}</p>
              <p>{t("ssh.logs.emptyHelp")}</p>
            </div>
          </EmptyState>
        )}
      </div>
    </BottomPanel>
  );
}
