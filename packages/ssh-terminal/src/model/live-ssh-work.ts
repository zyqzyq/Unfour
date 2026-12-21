import type { QueryClient } from "@tanstack/react-query";
import type { SshSessionSummary, SshTaskRun } from "@unfour/command-client";

// Pages remount on workspace switches and inactive queries expire. Only keep
// live IDs for this window, never hosts, task inputs, output or credentials.
type Activity = {
  sessions: Map<string, Set<string>>;
  tasks: Map<string, Set<string>>;
  pendingStarts: Set<{ id: string; workspaceId: string; finished: Set<string> }>;
  pendingConnections: Set<{ workspaceId: string; statuses: Map<string, SshSessionSummary["status"]> }>;
};
const windows = new WeakMap<QueryClient, Activity>();

export function liveSshWork(client: QueryClient): Activity {
  let activity = windows.get(client);
  if (!activity) {
    activity = { sessions: new Map(), tasks: new Map(), pendingStarts: new Set(), pendingConnections: new Set() };
    windows.set(client, activity);
  }
  return activity;
}

function trackActivity(index: Map<string, Set<string>>, workspaceId: string, id: string, active: boolean) {
  const ids = index.get(workspaceId);
  if (active) {
    if (ids) ids.add(id);
    else index.set(workspaceId, new Set([id]));
  } else if (ids?.delete(id) && !ids.size) {
    index.delete(workspaceId);
  }
}

export function recordTaskState(client: QueryClient, workspaceId: string, id: string, running: boolean) {
  const activity = liveSshWork(client);
  if (!running) {
    for (const start of activity.pendingStarts) {
      if (start.workspaceId === workspaceId) start.finished.add(id);
    }
  }
  trackActivity(activity.tasks, workspaceId, id, running);
}

// The command reply can outlive its page or arrive after the final IPC event.
// Keep completion IDs only for the duration of an outstanding start.
export async function trackSavedTaskStart(client: QueryClient, workspaceId: string, launch: () => Promise<SshTaskRun>) {
  const { pendingStarts } = liveSshWork(client);
  const start = { id: crypto.randomUUID(), workspaceId, finished: new Set<string>() };
  pendingStarts.add(start);
  try {
    const run = await launch();
    if (run.workspaceId === workspaceId && run.status === "running" && !start.finished.has(run.id)) {
      recordTaskState(client, workspaceId, run.id, true);
    }
    return run;
  } finally {
    pendingStarts.delete(start);
  }
}

function isLiveSession(status: SshSessionSummary["status"]) {
  return status === "connected" || status === "degraded" || status === "reconnecting";
}

export function recordSessionStatus(client: QueryClient, workspaceId: string, sessionId: string, status: SshSessionSummary["status"]) {
  const activity = liveSshWork(client);
  for (const start of activity.pendingConnections) {
    if (start.workspaceId === workspaceId) start.statuses.set(sessionId, status);
  }
  trackActivity(activity.sessions, workspaceId, sessionId, isLiveSession(status));
}

// A remote exit can reach the channel before the connect command returns.
// An already closed replacement must never trigger reconnect's source cleanup.
export async function trackSessionStart(client: QueryClient, workspaceId: string, launch: () => Promise<SshSessionSummary>) {
  const { pendingConnections } = liveSshWork(client);
  const start = { workspaceId, statuses: new Map<string, SshSessionSummary["status"]>() };
  pendingConnections.add(start);
  try {
    const session = await launch();
    // A connected snapshot on either path cannot override a reported exit
    // or authorize source cleanup while the replacement is reconnecting.
    const observed = start.statuses.get(session.sessionId);
    const current = observed && observed !== "connected" && isLiveSession(session.status)
      ? { ...session, status: observed }
      : session;
    if (current.workspaceId === workspaceId) recordSessionResult(client, current);
    if (current.workspaceId !== workspaceId || !isLiveSession(current.status)) {
      throw new Error("ssh session is not connected");
    }
    return current;
  } finally {
    pendingConnections.delete(start);
  }
}

// A poll or prefetch can complete after its page has unmounted. Observe
// successful snapshots synchronously, ignoring eviction and failed refreshes.
export function watchSessionActivity(client: QueryClient) {
  const sessions = liveSshWork(client).sessions;
  function update(key: readonly unknown[], rows: SshSessionSummary[] | undefined, partial = true) {
    const [family, owner] = key;
    if (family !== "ssh-sessions" || typeof owner !== "string" || !rows) return;
    // Only a full fetch supersedes known background IDs. A newly connected
    // session can be the sole cache row while the initial list is still loading.
    if (!partial) sessions.delete(owner);
    for (const row of rows) {
      if (row.workspaceId !== owner) continue;
      // A poll can be the first (or only) report of a remote exit. Replayed
      // cache rows, unlike fresh snapshots, cannot supersede in-flight events.
      if (partial) trackActivity(sessions, owner, row.sessionId, isLiveSession(row.status));
      else recordSessionStatus(client, owner, row.sessionId, row.status);
    }
  }
  for (const [key, rows] of client.getQueriesData<SshSessionSummary[]>({ queryKey: ["ssh-sessions"] })) {
    update(key, rows);
  }
  return client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "success") {
      const rows = event.query.state.data as SshSessionSummary[] | undefined;
      update(event.query.queryKey, rows, !!event.action.manual && !!rows?.length);
    }
  });
}

// A successful connect or close can outlive the component that initiated it.
// Update only the owning workspace, even when it no longer has an observer.
export function recordSessionResult(client: QueryClient, session: SshSessionSummary) {
  const { workspaceId, sessionId, status } = session;
  recordSessionStatus(client, workspaceId, sessionId, status);
  const queryKey = ["ssh-sessions", workspaceId];
  void client.cancelQueries({ queryKey });
  client.setQueryData<SshSessionSummary[]>(queryKey, (current) => {
    if (!current && !isLiveSession(status)) return;
    return [...(current ?? []).filter((row) => row.sessionId !== sessionId), session];
  });
  void client.invalidateQueries({ queryKey });
}
