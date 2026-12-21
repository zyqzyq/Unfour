import { useLayoutEffect, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { getFlowRun, runFlow } from "@unfour/command-client";

import type { RegisterLeaveGuard } from "@unfour/workspace-core";

type DesktopRun = { workspaceId: string; id: string };

// Keep only IDs across editor/workspace switches. Viewing history, including
// runs from another process, never gives this window ownership of a run.
export function useDesktopFlowRuns(register: RegisterLeaveGuard | undefined, currentWorkspaceId: string) {
  const [owned, setOwned] = useState<DesktopRun[]>([]);
  const details = useQueries({
    queries: owned.map(({ workspaceId, id }) => ({
      queryKey: ["flow-run", workspaceId, id],
      queryFn: () => getFlowRun(workspaceId, id),
      enabled: !id.startsWith("starting:"),
      networkMode: "always" as const,
      refetchInterval: 2000,
      retry: false,
    })),
  });
  // A failed status read is not proof that remote work stopped.
  const live = owned.filter((_, i) => !details[i].data || details[i].data?.status === "running");
  if (live.length !== owned.length) setOwned(live);
  useLayoutEffect(() => register?.((reason) => owned
    .filter((run) => reason === "window" || (reason === "delete" && run.workspaceId === currentWorkspaceId))
    .map((run) => ({ ...run, label: "", running: true, busy: reason === "delete" }))),
  [register, owned, currentWorkspaceId]);

  return async (...args: Parameters<typeof runFlow>) => {
    if (!register) return runFlow(...args);
    const start = { workspaceId: args[0].workspaceId, id: `starting:${crypto.randomUUID()}` };
    setOwned((before) => [...before, start]);
    try {
      const run = await runFlow(...args);
      if (run.status === "running") {
        setOwned((before) => before.map((item) => item === start ? { workspaceId: start.workspaceId, id: run.id } : item));
      }
      return run;
    } finally {
      setOwned((before) => before.filter((item) => item !== start));
    }
  };
}
