import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Terminal } from "@xterm/xterm";
import { open } from "@tauri-apps/plugin-dialog";
import {
  cancelSshZmodem, getSshZmodemState, startSshZmodem,
  type SshZmodemTransfer,
} from "@unfour/command-client";
import { useFeedbackErrorHandler, useI18n } from "@unfour/ui";
import { formatZmodemError } from "../model/errors";
import { useTerminalFileDrop } from "./useTerminalFileDrop";
import type { TerminalCommandHistoryController } from "../model/command-history";

type Target = { workspaceId: string; sessionId: string };
type Scope = {
  target: Target;
  snapshot: SshZmodemTransfer | null;
  alive: boolean;
  pending: boolean;
  revision: number;
  manualIntentUntil: number;
  manualGeneration: string | null;
};

function ownsPty(state: SshZmodemTransfer | null) {
  return state !== null && ["offered", "starting", "transferring", "recovery_required"].includes(state.status);
}

function canAcceptOffer(state: SshZmodemTransfer | null, writable: boolean): state is SshZmodemTransfer {
  return writable && state?.status === "offered" && state.canDrop;
}

/** Transfer state is independent of terminal text, replay and output batching. */
export function useTerminalZmodem({
  workspaceId, sessionId, visible, writable, readOnlySurface = false, host, history, pendingInput, terminal,
}: Target & {
  visible: boolean;
  writable: boolean;
  readOnlySurface?: boolean;
  host: RefObject<HTMLDivElement | null>;
  history: RefObject<TerminalCommandHistoryController>;
  pendingInput: RefObject<number>;
  terminal: RefObject<Terminal | null>;
}) {
  const native = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const target = useMemo(() => native && visible && workspaceId && sessionId ? { workspaceId, sessionId } : null,
    [workspaceId, sessionId, visible, native]);
  const scopeRef = useRef<Scope | null>(null);
  const writableRef = useRef(writable);
  useLayoutEffect(() => { writableRef.current = writable; }, [writable]);
  const [frame, setFrame] = useState<{ target: Target; state: SshZmodemTransfer | null; pending: boolean }>();
  const reportError = useFeedbackErrorHandler();
  const { t } = useI18n();
  const state = frame?.target === target ? frame.state : null;
  const pending = frame?.target === target && frame.pending;
  const publish = useCallback((scope: Scope) => {
    if (!scope.alive) return;
    const next = { target: scope.target, state: scope.snapshot, pending: scope.pending };
    setFrame((last) => last?.target === next.target && last.pending === next.pending
      && sameSnapshot(last.state, next.state) ? last : next);
  }, []);
  useLayoutEffect(() => {
    if (!target) return;
    const scope = { target, alive: true, snapshot: null, pending: false, revision: 0, manualIntentUntil: 0, manualGeneration: null };
    scopeRef.current = scope;
    return () => { scope.alive = false; scopeRef.current = null; };
  }, [target]);

  const perform = useCallback(async (scope: Scope, operation: () => Promise<SshZmodemTransfer | null>) => {
    if (!scope.alive || scope.pending) return;
    scope.pending = true;
    scope.revision += 1;
    publish(scope);
    try {
      const next = await operation();
      if (scope.alive && next) scope.snapshot = next;
    } catch (error) {
      if (scope.alive) reportError(formatZmodemError(error, t));
    } finally {
      scope.pending = false;
      scope.revision += 1;
      publish(scope);
    }
  }, [publish, reportError, t]);

  const pick = useCallback(() => {
    const scope = scopeRef.current;
    if (!scope || !canAcceptOffer(scope.snapshot, writableRef.current)) return;
    const offer = scope.snapshot;
    scope.manualIntentUntil = 0;
    void perform(scope, async () => {
      const paths = await open({ directory: false, multiple: true });
      if (!scope.alive || !writableRef.current || !paths?.length) return null;
      return startSshZmodem({ ...scope.target, generation: offer.generation, transferId: offer.transferId, localPaths: paths });
    });
  }, [perform]);

  const recordSubmission = useCallback((commands: string[]) => {
    // A verified remote handshake is still required. Shell output and replay
    // cannot open a native picker on their own.
    const scope = scopeRef.current;
    if (!scope) return;
    scope.manualIntentUntil = commands[commands.length - 1] === "rz" ? Date.now() + 15_000 : 0;
    scope.manualGeneration = scope.snapshot?.generation ?? null;
  }, []);
  useEffect(() => {
    const scope = scopeRef.current;
    if (!scope || scope.target !== target) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const revision = scope.revision;
      const current = () => !disposed && scope.alive && !scope.pending && scope.revision === revision;
      try {
        const next = await getSshZmodemState(scope.target);
        if (!current()) return;
        scope.snapshot = next;
        publish(scope);
        if (next?.status === "offered" && scope.manualIntentUntil > Date.now()) {
          scope.manualIntentUntil = 0;
          if (scope.manualGeneration === next.generation && document.hasFocus() && host.current?.contains(document.activeElement)) pick();
        }
      } catch {
        // Keep an owned PTY blocked throughout transient IPC failures.
        if (current() && !ownsPty(scope.snapshot)) { scope.snapshot = null; publish(scope); }
      } finally {
        if (!disposed && scope.alive) timer = setTimeout(() => void refresh(), 500);
      }
    };
    void refresh();
    return () => { disposed = true; clearTimeout(timer); };
  }, [target, publish, host, pick]);

  const cancel = () => {
    const scope = scopeRef.current;
    const current = scope?.snapshot;
    if (!scope || !current || !["offered", "starting", "transferring"].includes(current.status)) return;
    void perform(scope, () => cancelSshZmodem({ ...scope.target, transferId: current.transferId }));
  };
  const canDrop = useCallback((snapshot: SshZmodemTransfer) => {
    if (!snapshot.canDrop || !writableRef.current) return false;
    if (snapshot.status === "offered") return true;
    if (ownsPty(snapshot) || pendingInput.current > 0) return false;
    return terminal.current?.buffer.active.type === "normal" && history.current.atEmptyShellPrompt();
  }, [history, pendingInput, terminal]);
  const prepare = useCallback(() => {
    const scope = scopeRef.current;
    const initial = scope?.snapshot;
    if (!scope?.alive || scope.pending || !initial || !canDrop(initial)) return null;
    return (localPaths: string[]) => {
      const current = scope.snapshot;
      if (!scope.alive || scope.pending || !current || current.generation !== initial.generation
        || current.transferId !== initial.transferId || current.status !== initial.status || !canDrop(current)) return false;
      scope.manualIntentUntil = 0;
      const transferId = current.status === "offered" ? current.transferId : null;
      void perform(scope, () => startSshZmodem({ ...scope.target, generation: current.generation, transferId, localPaths }));
      return true;
    };
  }, [canDrop, perform]);
  const dropSession = native && (visible || readOnlySurface) && sessionId ? `${workspaceId}:${sessionId}` : null;
  const hover = useTerminalFileDrop(host, dropSession, prepare);
  const canPick = !pending && canAcceptOffer(state, writable);
  return { state, pending, hover, canPick, pick, cancel, recordSubmission, inputBlocked: pending || ownsPty(state) };
}

function sameSnapshot(left: SshZmodemTransfer | null, right: SshZmodemTransfer | null) {
  if (left === right) return true;
  if (!left || !right) return false;
  return (Object.keys(right) as Array<keyof SshZmodemTransfer>).every((key) => left[key] === right[key]);
}
