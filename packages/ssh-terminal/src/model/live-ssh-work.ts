import type { QueryClient } from "@tanstack/react-query";
import type { SshSessionSummary, SshTaskRun } from "@unfour/command-client";

// Pages remount on workspace switches and inactive queries expire. Only keep
// live IDs for this window, never hosts, task inputs, output or credentials.
type Activity = {
  sessions: Map<string, Set<string>>;
  tasks: Map<string, Set<string>>;
  pendingStarts: Set<{ workspaceId: string; finished: Set<string> }>;
};
const windows = new WeakMap<QueryClient, Activity>();

export function liveSshWork(client: QueryClient): Activity {
  let activity = windows.get(client);
  if (!activity) {
    activity = { sessions: new Map(), tasks: new Map(), pendingStarts: new Set() };
    windows.set(client, activity);
  }
  return activity;
}

export function trackActivity(index: Map<string, Set<string>>, workspaceId: string, id: string, active: boolean) {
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
  const start = { workspaceId, finished: new Set<string>() };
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

export function isLiveSession(status: SshSessionSummary["status"]) {
  return status === "connected" || status === "degraded" || status === "reconnecting";
}

// A poll or prefetch can complete after its page has unmounted. Observe
// successful snapshots synchronously, ignoring eviction and failed refreshes.
export function watchSessionActivity(client: QueryClient) {
  const sessions = liveSshWork(client).sessions;
  function update(key: readonly unknown[], rows: SshSessionSummary[] | undefined) {
    const [family, owner] = key;
    if (family !== "ssh-sessions" || typeof owner !== "string" || !rows) return;
    const live = rows.filter((s) => s.workspaceId === owner && isLiveSession(s.status));
    if (live.length) sessions.set(owner, new Set(live.map((s) => s.sessionId)));
    else sessions.delete(owner);
  }
  for (const [key, rows] of client.getQueriesData<SshSessionSummary[]>({ queryKey: ["ssh-sessions"] })) {
    update(key, rows);
  }
  return client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "success") {
      update(event.query.queryKey, event.query.state.data as SshSessionSummary[] | undefined);
    }
  });
}

// A successful connect or close can outlive the component that initiated it.
// Update only the owning workspace, even when it no longer has an observer.
export function recordSessionResult(client: QueryClient, session: SshSessionSummary) {
  const { workspaceId, sessionId, status } = session;
  trackActivity(liveSshWork(client).sessions, workspaceId, sessionId, isLiveSession(status));
  const queryKey = ["ssh-sessions", workspaceId];
  void client.cancelQueries({ queryKey });
  client.setQueryData<SshSessionSummary[]>(queryKey, (current) => current && [
    ...current.filter((row) => row.sessionId !== sessionId), session,
  ]);
  void client.invalidateQueries({ queryKey });
}
