import { create } from "zustand";
import type { SshLogExportInput, SshSessionEvent, SshSessionSummary } from "@unfour/command-client";
import type { TerminalSplitMode } from "./types";

type BufferedEvent = SshSessionEvent & { startsMidLine?: boolean };

// Search text and the pane displaying it belong to the current workspace.
type TerminalSlice = {
  activeSessionId: string | null;
  dismissedSessionIds: string[];
  exportedLog: string | null;
  frontendFailedSessions: Record<string, SshSessionSummary>;
  searchPaneId: string | null;
  searchQuery: string;
  splitMode: TerminalSplitMode;
  terminalEvents: BufferedEvent[];
  terminalInput: string;
};

type TerminalStore = TerminalSlice & {
  // Bounded per-workspace archive. `activateWorkspace` swaps the flat fields
  // below to the slice for the newly active workspace and retains only the most
  // recently used workspace buffers.
  byWorkspace: Record<string, TerminalSlice>;
  workspaceId: string | null;
  workspaceOrder: string[];
  activateWorkspace: (workspaceId: string) => void;
  addFrontendFailedSession: (session: SshSessionSummary) => void;
  appendTerminalEvents: (events: SshSessionEvent[], workspaceId?: string) => void;
  clearTerminalSessionEvents: (sessionId: string | null) => void;
  dismissSession: (sessionId: string) => void;
  hydrateTerminalSession: (sessionId: string, events: SshSessionEvent[]) => void;
  resetTerminalEvents: () => void;
  setActiveSessionId: (sessionId: string | null) => void;
  setExportedLog: (owner: SshLogExportInput, content: string) => void;
  setSearchPaneId: (id: string | null) => void;
  setSearchQuery: (query: string) => void;
  setSplitMode: (mode: TerminalSplitMode) => void;
  startTerminalSession: (sessionId: string, events: SshSessionEvent[]) => void;
  setTerminalEvents: (events: SshSessionEvent[]) => void;
  setTerminalInput: (input: string) => void;
};

export function defaultTerminalInput() {
  return "";
}

function createDefaultSlice(): TerminalSlice {
  return {
    activeSessionId: null,
    dismissedSessionIds: [],
    exportedLog: null,
    frontendFailedSessions: {},
    searchPaneId: null,
    searchQuery: "",
    splitMode: "single",
    terminalEvents: [],
    terminalInput: defaultTerminalInput(),
  };
}

function sliceFromFlat(state: TerminalStore): TerminalSlice {
  return {
    activeSessionId: state.activeSessionId,
    dismissedSessionIds: state.dismissedSessionIds,
    exportedLog: state.exportedLog,
    frontendFailedSessions: state.frontendFailedSessions,
    searchPaneId: state.searchPaneId,
    searchQuery: state.searchQuery,
    splitMode: state.splitMode,
    terminalEvents: state.terminalEvents,
    terminalInput: state.terminalInput,
  };
}

function flatFromSlice(slice: TerminalSlice) {
  return {
    activeSessionId: slice.activeSessionId,
    dismissedSessionIds: slice.dismissedSessionIds,
    exportedLog: slice.exportedLog,
    frontendFailedSessions: slice.frontendFailedSessions,
    searchPaneId: slice.searchPaneId,
    searchQuery: slice.searchQuery,
    splitMode: slice.splitMode,
    terminalEvents: slice.terminalEvents,
    terminalInput: slice.terminalInput,
  };
}

export const useTerminalStore = create<TerminalStore>((set) => ({
  byWorkspace: {},
  activeSessionId: null,
  dismissedSessionIds: [],
  exportedLog: null,
  frontendFailedSessions: {},
  searchPaneId: null,
  searchQuery: "",
  splitMode: "single",
  terminalEvents: [],
  terminalInput: defaultTerminalInput(),
  workspaceId: null,
  workspaceOrder: [],
  activateWorkspace: (workspaceId) =>
    set((state) => {
      if (state.workspaceId === workspaceId) {
        return state;
      }
      // Archive the current flat slice under the previously active workspace
      // (if any), then load the target workspace's recent slice. Bounded LRU
      // retention avoids both switch flicker and process-lifetime growth.
      const nextByWorkspace: Record<string, TerminalSlice> =
        state.workspaceId !== null
          ? { ...state.byWorkspace, [state.workspaceId]: sliceFromFlat(state) }
          : { ...state.byWorkspace };
      const nextSlice = nextByWorkspace[workspaceId] ?? createDefaultSlice();
      // The active workspace lives in the flat fields, so remove its archived
      // snapshot instead of retaining a stale duplicate of the same buffer.
      delete nextByWorkspace[workspaceId];
      const workspaceOrder = [
        ...state.workspaceOrder.filter((id) => id !== workspaceId),
        workspaceId,
      ].slice(-MAX_CACHED_TERMINAL_WORKSPACES);
      const retainedWorkspaceIds = new Set(workspaceOrder);
      for (const archivedWorkspaceId of Object.keys(nextByWorkspace)) {
        if (!retainedWorkspaceIds.has(archivedWorkspaceId)) {
          delete nextByWorkspace[archivedWorkspaceId];
        }
      }
      return {
        ...flatFromSlice(nextSlice),
        byWorkspace: nextByWorkspace,
        workspaceId,
        workspaceOrder,
      };
    }),
  addFrontendFailedSession: (session) =>
    set((state) => {
      // Remove any previous failed session for the same connectionId so only
      // one stale tab per connection accumulates.
      const next = { ...state.frontendFailedSessions };
      for (const [id, existing] of Object.entries(next)) {
        if (existing.connectionId === session.connectionId) {
          delete next[id];
        }
      }
      next[session.sessionId] = session;
      return { frontendFailedSessions: next };
    }),
  appendTerminalEvents: (events, workspaceId) =>
    set((state) => {
      // IPC batches carry their workspace, including when the pane is hidden.
      // Local lifecycle notices are complete records without a stream owner.
      if (!workspaceId || state.workspaceId === workspaceId) {
        return { terminalEvents: appendBoundedTerminalEvents(state.terminalEvents, events, Boolean(workspaceId)) };
      }
      // Keep background output with its original pane. Evicted workspaces
      // will hydrate from history when reopened, never from a partial tail.
      const archived = state.byWorkspace[workspaceId];
      if (!archived) return state;
      const terminalEvents = appendBoundedTerminalEvents(archived.terminalEvents, events, true);
      return { byWorkspace: { ...state.byWorkspace, [workspaceId]: { ...archived, terminalEvents } } };
    }),
  clearTerminalSessionEvents: (sessionId) =>
    set((state) => ({
      exportedLog: null,
      terminalEvents: sessionId
        ? state.terminalEvents.filter((event) => event.sessionId !== sessionId)
        : [],
    })),
  dismissSession: (sessionId) =>
    set((state) => {
      // The backend keeps closed sessions in its list as history, so a closed
      // tab would otherwise reappear on the next poll. Track dismissed ids and
      // filter them out of the visible tab strip.
      const nextFailed = { ...state.frontendFailedSessions };
      delete nextFailed[sessionId];
      return {
        activeSessionId: state.activeSessionId === sessionId ? null : state.activeSessionId,
        exportedLog: state.activeSessionId === sessionId ? null : state.exportedLog,
        dismissedSessionIds: [
          ...state.dismissedSessionIds.filter((id) => id !== sessionId),
          sessionId,
        ].slice(-MAX_DISMISSED_SESSION_IDS),
        frontendFailedSessions: nextFailed,
        terminalEvents: state.terminalEvents.filter((event) => event.sessionId !== sessionId),
      };
    }),
  hydrateTerminalSession: (sessionId, events) =>
    set((state) => {
      if (state.terminalEvents.some((event) => event.sessionId === sessionId)) {
        return state;
      }
      return {
        terminalEvents: appendBoundedTerminalEvents(state.terminalEvents, events),
      };
    }),
  resetTerminalEvents: () =>
    set({
      activeSessionId: null,
      dismissedSessionIds: [],
      exportedLog: null,
      frontendFailedSessions: {},
      terminalEvents: [],
      terminalInput: defaultTerminalInput(),
    }),
  setActiveSessionId: (activeSessionId) =>
    set((state) => state.activeSessionId === activeSessionId ? state : { activeSessionId, exportedLog: null }),
  setExportedLog: (owner, exportedLog) =>
    set((state) => state.workspaceId === owner.workspaceId && state.activeSessionId === owner.sessionId
      ? { exportedLog }
      : state),
  setSearchPaneId: (searchPaneId) => set({ searchPaneId }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSplitMode: (splitMode) => set({ splitMode }),
  startTerminalSession: (sessionId, events) =>
    set((state) => ({
      activeSessionId: sessionId,
      dismissedSessionIds: state.dismissedSessionIds.filter((id) => id !== sessionId),
      exportedLog: null,
      terminalEvents: appendBoundedTerminalEvents(
        state.terminalEvents.filter((event) => event.sessionId !== sessionId),
        // The native supervisor can emit a prompt before connect resolves.
        [...events, ...state.terminalEvents.filter((event) => event.sessionId === sessionId)],
      ),
    })),
  setTerminalEvents: (terminalEvents) =>
    set({ terminalEvents: appendBoundedTerminalEvents([], terminalEvents) }),
  setTerminalInput: (terminalInput) => set({ terminalInput }),
}));

const MAX_TERMINAL_EVENTS_PER_SESSION = 2_000;
const MAX_TERMINAL_CHARS_PER_SESSION = 1_000_000;
const MAX_TERMINAL_EVENTS_PER_WORKSPACE = 8_000;
const MAX_TERMINAL_CHARS_PER_WORKSPACE = 4_000_000;
const MAX_TERMINAL_EVENT_CHARS = 64_000;
export const MAX_CACHED_TERMINAL_WORKSPACES = 4;
export const MAX_DISMISSED_SESSION_IDS = 100;

type SessionUsage = {
  chars: number;
  events: number;
  head: number;
  dropping: boolean;
  full: boolean;
  unknownStart: boolean;
};

function exceedsTerminalLimit(usage: SessionUsage, events: number, chars: number, size: number) {
  return events >= MAX_TERMINAL_EVENTS_PER_WORKSPACE || chars + size > MAX_TERMINAL_CHARS_PER_WORKSPACE ||
    usage.events >= MAX_TERMINAL_EVENTS_PER_SESSION || usage.chars + size > MAX_TERMINAL_CHARS_PER_SESSION;
}

function appendBoundedTerminalEvents(
  currentEvents: SshSessionEvent[],
  nextEvents: SshSessionEvent[],
  streamed = false,
) {
  const terminalEvents = [...currentEvents, ...splitOversizedTerminalEvents(nextEvents)];
  const usageBySession = new Map<string, SessionUsage>();
  const retained: BufferedEvent[] = [];
  let workspaceChars = 0;

  // Retain the newest bounded tail for every session. Events stay immutable so
  // TerminalPane can use object identity as its incremental-render cursor even
  // when older entries are discarded from a long-lived stream.
  for (let index = terminalEvents.length - 1; index >= 0; index -= 1) {
    const event = terminalEvents[index];
    const usage = usageBySession.get(event.sessionId) ?? { chars: 0, events: 0, head: -1, full: false, dropping: false, unknownStart: false };
    if (usage.full) continue;
    usageBySession.set(event.sessionId, usage);
    if (usage.dropping || exceedsTerminalLimit(usage, retained.length, workspaceChars, event.data.length)) {
      // Never fill a gap with smaller, older chunks. Preserve the raw PTY
      // tail but flag an incomplete line whose sensitive key may be gone.
      usage.dropping = true;
      // A close/resize before the retained tail does not end a PTY line.
      // Keep looking back to the first discarded output for this session.
      if (event.kind === "output") {
        usage.full = true;
        usage.unknownStart = !event.data.endsWith("\n");
      }
      continue;
    }
    // The first live chunk after clear or complete eviction can be the tail
    // of a credential. A connection banner or hydrated history has context.
    if (event.kind === "output") {
      usage.head = retained.length;
      usage.unknownStart = streamed && index >= currentEvents.length;
    }
    usage.chars += event.data.length;
    usage.events += 1;
    retained.push(event);
    workspaceChars += event.data.length;
  }

  for (const { head, unknownStart } of usageBySession.values()) {
    if (unknownStart && retained[head]?.kind === "output") {
      retained[head] = { ...retained[head], startsMidLine: true };
    }
  }
  return retained.reverse();
}

function splitOversizedTerminalEvents(events: SshSessionEvent[]) {
  return events.flatMap((event) => {
    if (event.data.length <= MAX_TERMINAL_EVENT_CHARS) {
      return event;
    }
    const chunks: SshSessionEvent[] = [];
    for (let offset = 0; offset < event.data.length; offset += MAX_TERMINAL_EVENT_CHARS) {
      chunks.push({
        ...event,
        data: event.data.slice(offset, offset + MAX_TERMINAL_EVENT_CHARS),
      });
    }
    return chunks;
  });
}
