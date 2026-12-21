import { useCallback, useState, type ReactNode } from "react";
import type { RedisFlowIntent, WorkspaceTab } from "@unfour/command-client";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { useWorkspaceBundleActions } from "@unfour/workspace-local";
import { Button, EmptyState, ErrorState, LoadingState, MainWorkspace, useI18n } from "@unfour/ui";
import type { DesktopAppExtensionContext, DesktopAppExtensions } from "../extensions";
import { ApiClientModule, DatabaseModule, FlowModule, SshTerminalModule, WorkspaceEnvironmentsModule } from "./LazyFeatureModules";
import type { DesktopNavigationController } from "./useDesktopNavigation";
import type { DesktopWorkspaceController } from "./useDesktopWorkspace";
import type { usePersistentFeatureMounts } from "./usePersistentFeatureMounts";

type DesktopWorkspaceContentProps = {
  onCreateWorkspace: () => void;
  activeTab: WorkspaceTab;
  workspace: DesktopWorkspaceController;
  navigation: DesktopNavigationController;
  mounts: ReturnType<typeof usePersistentFeatureMounts>;
  extensionContext: DesktopAppExtensionContext;
  variableDecoration?: DesktopAppExtensions["workspaceVariableDecoration"];
  onApiSidebarChange: (content: ReactNode | null) => void;
  onFlowSidebarChange: (content: ReactNode | null) => void;
  onSshSidebarChange: (content: ReactNode | null) => void;
  onDatabaseSidebarChange: (content: ReactNode | null) => void;
  onDatabaseStatusBarChange: (content: ReactNode | null) => void;
  onActiveSavedRequestChange: (requestId: string | null) => void;
  restoreSavedRequestId: string | null | undefined;
  statusBarRightAccessory: ReactNode;
};

function WorkspaceStartupState({ query, onCreate }: { query: DesktopWorkspaceController["workspaceQuery"]; onCreate: () => void }) {
  const { t } = useI18n();
  const exchange = useWorkspaceBundleActions();
  if (query.isError) {
    return <ErrorState className="h-full rounded-none border-0">
      <div className="space-y-2" role="alert">
        <p>{t("app.workspace.loadFailed")}</p>
        <Button disabled={query.isFetching} onClick={() => void query.refetch()} size="sm">
          {t("common.actions.retry")}
        </Button>
      </div>
    </ErrorState>;
  }
  if (query.isPending) return <LoadingState className="h-full rounded-none border-0" />;
  return <EmptyState className="h-full rounded-none border-0">
    <div className="space-y-3">
      <p>{t("app.workspace.noneAvailable")}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button disabled={exchange.busy} onClick={onCreate} size="sm">{t("app.workspace.new")}</Button>
        <Button aria-busy={exchange.busy} aria-disabled={exchange.busy} className="aria-disabled:opacity-50"
          onClick={(event) => void exchange.pick({ returnFocusTo: event.currentTarget })} size="sm" variant="outline">
          {t("workspaceBundle.import")}
        </Button>
      </div>
    </div>
  </EmptyState>;
}

/** Lazy feature mounts keep their existing identities while visibility changes. */
export function DesktopWorkspaceContent({
  activeTab, workspace, navigation, mounts, extensionContext, onCreateWorkspace, variableDecoration: VariableDecoration,
  onApiSidebarChange, onFlowSidebarChange, onSshSidebarChange, onDatabaseSidebarChange,
  onDatabaseStatusBarChange, onActiveSavedRequestChange, restoreSavedRequestId, statusBarRightAccessory,
}: DesktopWorkspaceContentProps) {
  const { activeWorkspace, workspaceQuery } = workspace;
  const expandSidebar = useWorkspaceStore((state) => state.sidebarCollapsed ? state.toggleSidebar : undefined);
  const { variableManagerOpen, variableManagerRequest, closeVariableManager, setVariableManagerDirty } = navigation;
  const [redisFlowIntent, setRedisFlowIntent] = useState<RedisFlowIntent | null>(null);
  const clearIntent = useCallback(() => setRedisFlowIntent(null), []);
  if (redisFlowIntent && redisFlowIntent.workspaceId !== activeWorkspace?.id) {
    setRedisFlowIntent(null);
  }
  const openRedisFlow = (intent: RedisFlowIntent) => {
    if (intent.workspaceId !== activeWorkspace?.id) return;
    setRedisFlowIntent(intent);
    navigation.handleSelectModule("flow-main");
  };
  return <MainWorkspace className="[&>section]:p-0" tabBar={null}>
    {!activeWorkspace && <WorkspaceStartupState query={workspaceQuery} onCreate={onCreateWorkspace} />}
    {activeWorkspace && mounts.shouldMountFlow && <div className={activeTab.kind === "flow" && !variableManagerOpen ? "h-full" : "hidden"}>
      <FlowModule registerLeaveGuard={navigation.guards.flow} active={activeTab.kind === "flow" && !variableManagerOpen} workspaceId={activeWorkspace.id} onSidebarContentChange={onFlowSidebarChange} onDirtyChange={navigation.setFlowDirty}
        onSavingChange={navigation.setFlowSaving}
        onExpandSidebar={expandSidebar}
        onOpenApi={() => navigation.handleSelectModule("api-main")}
        redisIntent={activeTab.kind === "flow" && redisFlowIntent?.workspaceId === activeWorkspace.id ? redisFlowIntent : null}
        onRedisIntentHandled={clearIntent} />
    </div>}
    {activeWorkspace && mounts.shouldMountApi && <div className={activeTab.kind === "api" && !variableManagerOpen ? "h-full" : "hidden"}>
      <ApiClientModule
        registerLeaveGuard={navigation.guards.api}
        active={activeTab.kind === "api" && !variableManagerOpen}
        onShellSidebarChange={onApiSidebarChange}
        onActiveSavedRequestChange={onActiveSavedRequestChange}
        openIntent={null}
        restoreSavedRequestId={restoreSavedRequestId}
        workspaceId={activeWorkspace.id}
      />
    </div>}
    {activeWorkspace && mounts.shouldMountSsh && <div className={activeTab.kind === "ssh" && !variableManagerOpen ? "h-full" : "hidden"}>
      <SshTerminalModule
        registerLeaveGuard={navigation.guards.ssh}
        active={activeTab.kind === "ssh" && !variableManagerOpen}
        singleWorkspace={workspaceQuery.data?.workspaces.length === 1}
        onShellSidebarChange={onSshSidebarChange}
        workspaceId={activeWorkspace.id}
      />
    </div>}
    {/* Reuse the DatabasePage's Monaco instance after its first visit to preserve
        its theme and avoid a white repaint when returning to a query tab. */}
    {activeWorkspace && mounts.shouldMountDatabase && <div className={activeTab.kind === "database" && !variableManagerOpen ? "h-full" : "hidden"}>
      <DatabaseModule
        registerLeaveGuard={navigation.guards.database}
        onCreateRedisFlow={openRedisFlow}
        active={activeTab.kind === "database" && !variableManagerOpen}
        onShellSidebarChange={onDatabaseSidebarChange}
        onShellStatusBarChange={onDatabaseStatusBarChange}
        statusBarRightAccessory={statusBarRightAccessory}
        workspaceName={activeWorkspace.name}
        workspaceId={activeWorkspace.id}
      />
    </div>}
    {activeWorkspace && variableManagerOpen && variableManagerRequest && <WorkspaceEnvironmentsModule
      initialEnvironmentId={variableManagerRequest.environmentId}
      key={activeWorkspace.id}
      onClose={closeVariableManager}
      onDirtyChange={setVariableManagerDirty}
      onSavingChange={navigation.setVariableManagerSaving}
      variableDecoration={VariableDecoration ? (variable) => <VariableDecoration {...extensionContext} variable={variable} /> : undefined}
      workspaceId={activeWorkspace.id}
    />}
  </MainWorkspace>;
}
