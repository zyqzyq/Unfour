import { useState } from "react";
import {
  ChevronsLeft,
  ChevronsRight,
  CircleX,
  Copy,
  CopyPlus,
  Eraser,
  FilePlus2,
  Loader2,
  PanelRightClose,
  Pencil,
  Plug,
  RefreshCw,
  TerminalSquare,
  Unplug,
  X,
} from "lucide-react";
import type {
  SshConnection,
  SshSessionEvent,
  SshSessionSummary,
} from "@unfour/command-client";
import {
  Button,
  ContextMenuItem,
  ContextMenuSeparator,
  EmptyState,
  ErrorState,
  LoadingState,
  Tabs,
  useI18n,
} from "@unfour/ui";
import type { TerminalSplitMode, TerminalSessionTabState } from "../model/types";
import { formatTerminalError } from "../model/errors";
import { sshEndpointLabel } from "../model/ssh-connection-state";
import { TerminalSessionTabMeta } from "./TerminalSessionTab";
import { TerminalSplitView, type TerminalPaneModel } from "./TerminalSplitView";
import { useTerminalSplit } from "../hooks/useTerminalSplit";
import { useSshClipboardWrite } from "../hooks/useSshClipboardWrite";
import { SftpWorkspace } from "./SftpWorkspace";
import { SshSidebarButton } from "./SshSidebarButton";

export function TerminalWorkspace({
  activeSession,
  activeSessionId,
  actionError,
  connecting,
  emptyMessage,
  error,
  events,
  loading,
  onClear,
  onCloseAll,
  onCloseLeft,
  onCloseOthers,
  onCloseRight,
  onCloseSession,
  onDuplicate,
  onNewConnection,
  onNewSession,
  onOpenPreferences,
  onReconnect,
  onRetry,
  onSelectSession,
  selectedConnection,
  sessions,
  splitMode,
  surfaceActive = true,
}: {
  activeSession: SshSessionSummary | null;
  activeSessionId: string | null;
  actionError?: unknown;
  connecting?: boolean;
  emptyMessage: string;
  error?: unknown;
  events: SshSessionEvent[];
  loading?: boolean;
  onClear: (sessionId: string) => void;
  onCloseAll: () => void;
  onCloseLeft: (sessionId: string) => void;
  onCloseOthers: (sessionId: string) => void;
  onCloseRight: (sessionId: string) => void;
  onCloseSession: (sessionId: string) => void;
  onDuplicate: (connectionId: string, sourceSessionId: string) => void;
  onNewConnection: () => void;
  onNewSession: () => void;
  onOpenPreferences: (connection?: SshConnection | null) => void;
  onReconnect: (sessionId: string) => void;
  onRetry: (connectionId: string, sessionId: string) => void;
  onSelectSession: (sessionId: string) => void;
  selectedConnection: SshConnection | null;
  sessions: TerminalSessionTabState[];
  splitMode: TerminalSplitMode;
  /** False while Connections stays mounted but hidden under Tasks. */
  surfaceActive?: boolean;
}) {
  const { t } = useI18n();
  const { setMode } = useTerminalSplit();
  const [focusRequest, setFocusRequest] = useState(0);
  const hasSessions = sessions.length > 0;
  const secondaryTab =
    sessions.find(
      (item) =>
        item.session.sessionId !== activeSessionId && item.session.status === "connected",
    ) ??
    sessions.find((item) => item.session.sessionId !== activeSessionId) ??
    null;
  const activeTab =
    sessions.find((item) => item.session.sessionId === activeSession?.sessionId) ?? null;

  const primaryModel: TerminalPaneModel | null = activeSession
    ? {
        connection: activeTab?.connection ?? selectedConnection,
        events: events.filter((event) => event.sessionId === activeSession.sessionId),
        session: activeSession,
      }
    : null;
  const secondaryModel: TerminalPaneModel | null = secondaryTab
    ? {
        connection: secondaryTab.connection,
        events: events.filter(
          (event) => event.sessionId === secondaryTab.session.sessionId,
        ),
        session: secondaryTab.session,
      }
    : null;

  function tabContextMenu(item: TerminalSessionTabState) {
    const { connectionId, sessionId } = item.session;
    const index = sessions.findIndex((s) => s.session.sessionId === sessionId);
    const hasOthers = sessions.length > 1;
    const isFirst = index <= 0;
    const isLast = index === sessions.length - 1;
    return (
      <>
        <ContextMenuItem onSelect={() => onCloseSession(sessionId)}>
          <Unplug size={13} />
          {t("ssh.actions.closeConnection")}
        </ContextMenuItem>
        <ContextMenuItem
          onSelect={() => onReconnect(sessionId)}
          title={t("ssh.actions.reconnectHint")}
        >
          <RefreshCw size={13} />
          {t("ssh.actions.reconnectSession")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem disabled={!hasOthers} onSelect={() => onCloseOthers(sessionId)}>
          <X size={13} />
          {t("ssh.actions.closeOtherSessions")}
        </ContextMenuItem>
        <ContextMenuItem disabled={isFirst} onSelect={() => onCloseLeft(sessionId)}>
          <ChevronsLeft size={13} />
          {t("ssh.actions.closeSessionsToLeft")}
        </ContextMenuItem>
        <ContextMenuItem disabled={isLast} onSelect={() => onCloseRight(sessionId)}>
          <ChevronsRight size={13} />
          {t("ssh.actions.closeSessionsToRight")}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => onCloseAll()} tone="danger">
          <CircleX size={13} />
          {t("ssh.actions.closeAllSessions")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onDuplicate(connectionId, sessionId)}>
          <CopyPlus size={13} />
          {t("ssh.actions.duplicateSession")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onClear(sessionId)} shortcut="Ctrl+L">
          <Eraser size={13} />
          {t("ssh.actions.clearTerminal")}
        </ContextMenuItem>
      </>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--u-color-canvas)]">
      {hasSessions ? (
        <Tabs
          activeBackground="terminal"
          activeId={activeSessionId ?? sessions[0]?.session.sessionId ?? ""}
          onClose={onCloseSession}
          onSelect={(sessionId) => {
            onSelectSession(sessionId);
            if (sessionId !== activeSessionId) setFocusRequest((request) => request + 1);
          }}
          tabs={sessions.map((item) => ({
            contextMenu: tabContextMenu(item),
            id: item.session.sessionId,
            meta: <TerminalSessionTabMeta session={item.session} />,
            modified: item.modified,
            title: `${item.session.username}@${item.session.host}`,
          }))}
        />
      ) : null}
      {actionError ? <TerminalActionError error={actionError} /> : null}
      {splitMode !== "single" && (
        <div className="flex shrink-0 items-center justify-end border-b border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-3 py-1.5">
          <Button onClick={() => setMode("single")} size="sm" type="button" variant="outline">
            <PanelRightClose size={14} />
            {t("ssh.actions.singlePane")}
          </Button>
        </div>
      )}
      <SftpWorkspace session={activeSession}>
        <div className="relative flex min-h-0 min-w-0 flex-1">
          {loading ? (
            <LoadingState className="h-full min-h-0 flex-1 rounded-none border-0">
              {t("ssh.state.loadingWorkspace")}
            </LoadingState>
          ) : error ? (
            <ErrorState className="h-full min-h-0 flex-1 rounded-none border-0">
              {formatTerminalError(error, t)}
              <SshSidebarButton />
            </ErrorState>
          ) : primaryModel ? (
            <TerminalSplitView
              focusRequest={focusRequest}
              onRetry={onRetry}
              primary={primaryModel}
              secondary={secondaryModel}
              splitMode={splitMode}
              surfaceActive={surfaceActive}
            />
          ) : selectedConnection ? (
            <ReadyToConnectState
              connecting={connecting}
              connection={selectedConnection}
              onEditConnection={() => onOpenPreferences()}
              onNewSession={onNewSession}
            />
          ) : (
            <EmptyState className="h-full min-h-0 flex-1 rounded-none border-0">
              <div className="flex max-w-[520px] flex-col items-center gap-3">
                <div className="space-y-1">
                  <div className="text-[13px] font-semibold text-[var(--u-color-text)]">
                    {t("ssh.empty.noSessionOpen")}
                  </div>
                  <div>{emptyMessage}</div>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <SshSidebarButton />
                  <Button onClick={onNewConnection} size="sm" type="button" variant="outline">
                    <FilePlus2 size={14} />
                    {t("ssh.actions.newConnection")}
                  </Button>
                </div>
              </div>
            </EmptyState>
          )}
        </div>
      </SftpWorkspace>
    </div>
  );
}

function TerminalActionError({ error }: { error: unknown }) {
  const { t } = useI18n();
  const copyText = useSshClipboardWrite();
  const message = formatTerminalError(error, t);
  const [copied, setCopied] = useState(false);

  async function copyError() {
    const success = await copyText(message);
    setCopied(success);
    if (success) {
      window.setTimeout(() => setCopied(false), 1500);
    }
  }

  return (
    <div
      className="flex shrink-0 items-start gap-2 border-b border-[var(--u-color-border)] bg-[var(--u-color-danger-soft)] px-3 py-1.5 text-[12px] text-[var(--u-color-danger)]"
      role="alert"
    >
      <p
        className="min-w-0 max-h-24 flex-1 overflow-y-auto whitespace-pre-wrap break-words"
        title={message}
      >
        {message}
      </p>
      <Button onClick={() => void copyError()} size="sm" type="button" variant="ghost">
        <Copy size={13} />
        {copied ? t("ssh.errors.copied") : t("ssh.errors.copy")}
      </Button>
    </div>
  );
}

function ReadyToConnectState({
  connecting,
  connection,
  onEditConnection,
  onNewSession,
}: {
  connecting?: boolean;
  connection: SshConnection;
  onEditConnection: () => void;
  onNewSession: () => void;
}) {
  const { t } = useI18n();
  return (
    <EmptyState className="h-full min-h-0 flex-1 rounded-none border-0">
      <div className="flex max-w-[520px] flex-col items-center gap-3">
        <div className="grid h-[52px] w-[52px] place-items-center rounded-[var(--u-radius-lg)] bg-[var(--u-color-primary-soft)] text-[var(--u-color-primary)]">
          {connecting ? (
            <Loader2 className="animate-spin" size={24} />
          ) : (
            <Plug size={24} />
          )}
        </div>
        <div className="space-y-1">
          <div className="text-[14px] font-semibold text-[var(--u-color-text)]">
            {connecting ? t("ssh.pane.connecting") : t("ssh.pane.readyTitle")}
          </div>
          <div>
            {connecting
              ? t("ssh.pane.connectingDetail", {
                  host: connection.host,
                  port: connection.port ?? 22,
                })
              : t("ssh.pane.readyDetail", {
                  endpoint: sshEndpointLabel(connection),
                  name: connection.name,
                })}
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <SshSidebarButton />
          <Button
            disabled={connecting}
            onClick={onEditConnection}
            size="sm"
            type="button"
            variant="outline"
          >
            <Pencil size={14} />
            {t("ssh.pane.editConnection")}
          </Button>
          <Button disabled={connecting} onClick={onNewSession} size="sm" type="button">
            {connecting ? (
              <Loader2 className="animate-spin" size={14} />
            ) : (
              <TerminalSquare size={14} />
            )}
            {t("ssh.pane.openSession")}
          </Button>
        </div>
      </div>
    </EmptyState>
  );
}
