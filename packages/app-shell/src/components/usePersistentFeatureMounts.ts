import type { WorkspaceTab } from "@unfour/command-client";
import { useCallback, useState } from "react";

export function usePersistentFeatureMounts({
  activeTabId,
  setActiveTab: setActiveTabInStore,
  tabs,
}: {
  activeTabId: string;
  setActiveTab: (tabId: string) => void;
  tabs: readonly WorkspaceTab[];
}) {
  // Layout restoration and external navigation can both bypass setActiveTab.
  // Retain each rendered module and its leave guards for the window lifetime.
  const activeKind = (tabs.find((tab) => tab.id === activeTabId) ?? tabs[0])?.kind;
  const [mountedFeatures, setMountedFeatures] = useState<ReadonlySet<WorkspaceTab["kind"]>>(
    () => new Set(activeKind ? [activeKind] : []),
  );
  if (activeKind && !mountedFeatures.has(activeKind)) {
    setMountedFeatures(new Set([...mountedFeatures, activeKind]));
  }
  const setActiveTab = useCallback((tabId: string) => {
    const kind = tabs.find((tab) => tab.id === tabId)?.kind;
    if (kind) setMountedFeatures((current) => current.has(kind) ? current : new Set([...current, kind]));
    setActiveTabInStore(tabId);
  }, [setActiveTabInStore, tabs]);

  return {
    setActiveTab,
    shouldMountApi: mountedFeatures.has("api"),
    shouldMountDatabase: mountedFeatures.has("database"),
    shouldMountSsh: mountedFeatures.has("ssh"),
    shouldMountFlow: mountedFeatures.has("flow"),
  };
}
