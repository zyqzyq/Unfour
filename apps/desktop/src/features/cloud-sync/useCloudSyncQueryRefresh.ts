import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isCloudSyncQuery, logFrontendEvent, subscribeCloudSyncWorkspaceChanges } from "@unfour/command-client";
import { refreshLocalQueries } from "../local-data/refreshLocalQueries";
import { pollVisibleStatus } from "./pollVisibleStatus";

/** One desktop subscription refreshes local reads explicitly marked by their owners. */
export function useCloudSyncQueryRefresh() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let stopFallback: (() => void) | undefined;
    const refresh = (workspaceId?: string) => {
      refreshLocalQueries(queryClient, (query) => isCloudSyncQuery(query.meta, workspaceId), () => disposed);
    };
    void subscribeCloudSyncWorkspaceChanges(refresh).then((stop) => {
      if (!stop) return;
      if (disposed) { stop(); return; }
      unlisten = stop;
      // Cover commits between initial reads and asynchronous listener setup.
      refresh();
    }).catch(() => {
      if (disposed) return;
      void logFrontendEvent({
        level: "warn", event: "cloud_sync_listener_failed",
        module: "cloud-sync", operation: "subscribe_workspace_changes",
      });
      if (document.visibilityState !== "hidden") refresh();
      stopFallback = pollVisibleStatus(refresh);
    });
    return () => {
      disposed = true;
      unlisten?.();
      stopFallback?.();
    };
  }, [queryClient]);
}
