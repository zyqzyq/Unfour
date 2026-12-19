import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import type { RegisterLeaveGuard } from "@unfour/workspace-core";
import { SshConnectionsPage } from "./TerminalPage";
import { SshTasksPage } from "./components/SshTasksPage";
import { useSshConnections } from "./hooks/useSshConnections";
import { TemporaryTerminalWorkspace } from "./components/TemporaryTerminalWorkspace";

export function TerminalPage({
  active = true,
  singleWorkspace = false,
  onShellSidebarChange,
  registerLeaveGuard,
  workspaceId,
}: {
  active?: boolean;
  singleWorkspace?: boolean;
  onShellSidebarChange?: (sidebar: ReactNode | null) => void;
  registerLeaveGuard?: RegisterLeaveGuard;
  workspaceId: string;
}) {
  const [activeMode, setActiveMode] = useState<"connections" | "tasks">("connections");
  const connectionsQuery = useSshConnections(workspaceId, { active });
  const openConnections = useCallback(() => setActiveMode("connections"), []);
  const openTasks = useCallback(() => setActiveMode("tasks"), []);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-[var(--u-color-surface)]">
      <TemporaryTerminalWorkspace key={workspaceId} workspaceId={workspaceId} autoClaim={singleWorkspace} surfaceActive={active} onSelectTemporary={openConnections} registerLeaveGuard={registerLeaveGuard}>
      {(temporaryActive, showSaved) => <>
      <div
        className={
          activeMode === "connections"
            ? "flex min-h-0 min-w-0 flex-1 flex-col"
            : "hidden"
        }
      >
        <SshConnectionsPage
          active={active && activeMode === "connections" && !temporaryActive}
          sidebarActive={active && activeMode === "connections"}
          onShowSaved={showSaved}
          onOpenTasks={openTasks}
          onShellSidebarChange={onShellSidebarChange}
          registerLeaveGuard={registerLeaveGuard}
          workspaceId={workspaceId}
        />
      </div>
      <div
        className={
          activeMode === "tasks" ? "flex min-h-0 min-w-0 flex-1 flex-col" : "hidden"
        }
      >
        <SshTasksPage
          active={active && activeMode === "tasks" && !temporaryActive}
          connections={connectionsQuery.data ?? []}
          key={workspaceId}
          onOpenConnections={openConnections}
          onReviewTask={() => { showSaved(); openTasks(); }}
          onShellSidebarChange={onShellSidebarChange}
          registerLeaveGuard={registerLeaveGuard}
          workspaceId={workspaceId}
        />
      </div>
      </>}
      </TemporaryTerminalWorkspace>
    </div>
  );
}
