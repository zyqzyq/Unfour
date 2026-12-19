import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  registerSshTerminalChannel,
  type SshSessionEvent,
  type SshSessionSummary,
  type SshTerminalDataPayload,
} from "@unfour/command-client";
import { isLiveSession, liveSshWork, trackActivity } from "../model/live-ssh-work";

export function useSshTerminalChannel(appendTerminalEvents: (events: SshSessionEvent[], workspaceId: string) => void) {
  const queryClient = useQueryClient();

  useEffect(() => {
    let disposed = false;
    let dispose: (() => void) | null = null;
    // Live output is coalesced into the store roughly once per frame. It arrives
    // over a Tauri IPC channel (not the event system, which stalls under a
    // full-screen-redraw emit burst on WebView2/Windows) and is batched here so
    // a keystroke echo does not force a full re-render per chunk.
    const pending = new Map<string, SshSessionEvent[]>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flushPending = () => {
      flushTimer = null;
      for (const [owner, batch] of pending) appendTerminalEvents(batch, owner);
      pending.clear();
    };
    const handlePayload = (payload: SshTerminalDataPayload) => {
      if (disposed || !payload?.sessionId || !payload.workspaceId) {
        return;
      }
      if (payload.data) {
        const batch = pending.get(payload.workspaceId) ?? [];
        pending.set(payload.workspaceId, batch);
        batch.push({
          sessionId: payload.sessionId,
          kind:
            payload.status === "disconnected" || payload.status === "failed"
              ? "close"
              : "output",
          data: payload.data,
          createdAt: new Date().toISOString(),
        });
        if (flushTimer === null) {
          flushTimer = setTimeout(flushPending, 16);
        }
      }
      if (payload.status) {
        const { workspaceId, sessionId, status } = payload;
        const queryKey = ["ssh-sessions", workspaceId];
        // A poll may have captured the old status before awaiting disk history.
        void queryClient.cancelQueries({ queryKey });
        const rows = queryClient.getQueryData<SshSessionSummary[]>(queryKey);
        if (rows?.some((session) => session.sessionId === sessionId)) {
          queryClient.setQueryData(queryKey, rows.map((session) =>
            session.sessionId === sessionId
              ? { ...session, status, reconnectAttempt: payload.reconnectAttempt ?? 0, updatedAt: new Date().toISOString() }
              : session,
          ));
        } else {
          void queryClient.invalidateQueries({ queryKey });
        }
        trackActivity(liveSshWork(queryClient).sessions, workspaceId, sessionId, isLiveSession(status));
      }
    };
    registerSshTerminalChannel(handlePayload)
      .then((d) => {
        if (disposed) {
          d();
        } else {
          dispose = d;
        }
      })
      .catch(() => {
        // Browser mock mode has no Tauri IPC; query polling remains active.
      });
    return () => {
      disposed = true;
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
      }
      flushPending();
      dispose?.();
    };
  }, [appendTerminalEvents, queryClient]);
}
