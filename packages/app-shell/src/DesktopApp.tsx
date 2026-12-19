import AppShell from "./AppShell";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FeedbackProvider } from "@unfour/ui";
import { useWorkspaceStore } from "@unfour/workspace-core";
import { WorkspaceBundleExchangeProvider } from "@unfour/workspace-local";
import { AppTitleBar } from "./components/AppTitleBar";
import { SettingsDialog } from "./components/settings/SettingsDialog";
import { DesktopOverlays } from "./components/DesktopOverlays";
import { DesktopStatusBar } from "./components/DesktopStatusBar";
import { DesktopWorkspaceContent } from "./components/DesktopWorkspaceContent";
import { SshTerminalLogPanel } from "./components/LazyFeatureModules";
import { LayoutControls } from "./components/LayoutControls";
import { ModuleActivityBar } from "./components/ModuleActivityBar";
import { ModuleSidebar } from "./components/ModuleSidebar";
import { useDesktopNavigation } from "./components/useDesktopNavigation";
import { useWindowClose } from "./components/useWindowClose";
import { useDesktopWorkspace } from "./components/useDesktopWorkspace";
import { useExternalSshNavigation } from "./components/useExternalSshNavigation";
import { useFeatureModulePreload } from "./components/useFeatureModulePreload";
import { usePersistentFeatureMounts } from "./components/usePersistentFeatureMounts";
import { WorkspaceLeaveContext } from "./components/workspace-leave-context";
import type { DesktopAppExtensionContext, DesktopAppExtensions } from "./extensions";

export type DesktopAppProps = { extensions?: DesktopAppExtensions };

export function DesktopApp(props: DesktopAppProps) {
  return <FeedbackProvider><DesktopWorkbench {...props} /></FeedbackProvider>;
}

function DesktopWorkbench({ extensions }: DesktopAppProps) {
  const queryClient = useQueryClient();
  const [bottomPanelCollapsed, setBottomPanelCollapsed] = useState(true);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState("general");
  function openSettings(section?: "mcp") {
    if (section) setSettingsSection(section);
    setSettingsOpen(true);
  }
  const [apiSidebarContent, setApiSidebarContent] = useState<ReactNode>(null);
  const [flowSidebarContent, setFlowSidebarContent] = useState<ReactNode>(null);
  const [sshSidebarContent, setSshSidebarContent] = useState<ReactNode>(null);
  const [databaseSidebarContent, setDatabaseSidebarContent] = useState<ReactNode>(null);
  const [databaseStatusBarContent, setDatabaseStatusBarContent] = useState<ReactNode>(null);
  const {
    activeTabId, layoutWorkspaceId, bottomPanelHeight, setActiveTab: setActiveTabInStore,
    selectedApiRequestId, setBottomPanelHeight, setModuleSidebarWidth,
    sidebarCollapsed, sidebarWidths, toggleSidebar, tabs,
  } = useWorkspaceStore();
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
  const mounts = usePersistentFeatureMounts({ activeTabId, setActiveTab: setActiveTabInStore, tabs });
  const workspace = useDesktopWorkspace();
  const { activeWorkspace, activeEnvironment, workspaceEnvironments, workspaceQuery, refreshWorkspaces } = workspace;
  const workspaceId = activeWorkspace?.id;
  const onActiveSavedRequestChange = useCallback((requestId: string | null) => {
    const layout = useWorkspaceStore.getState();
    if (workspaceId && layout.layoutWorkspaceId === workspaceId) layout.setSelectedApiRequest(requestId);
  }, [workspaceId]);
  const handlePreloadFeature = useFeatureModulePreload(activeTab.kind, { queryClient, workspaceId: activeWorkspace?.id });
  const navigation = useDesktopNavigation({
    workspaces: workspaceQuery.data?.workspaces,
    activeWorkspace, activeEnvironmentId: activeEnvironment?.id ?? null,
    tabs, setActiveTab: mounts.setActiveTab, preloadFeature: handlePreloadFeature,
  });
  useWindowClose(navigation.requestWindowClose);
  const { variableManagerOpen, handleActivateWorkspace, handleManageVariables, handleSelectModule } = navigation;
  useExternalSshNavigation(layoutWorkspaceId === activeWorkspace?.id ? activeWorkspace?.id : undefined, handleSelectModule);
  const extensionContext: DesktopAppExtensionContext = useMemo(
    () => ({ activeTab, activeWorkspace, activateWorkspace: handleActivateWorkspace, refreshWorkspaces }),
    [activeTab, activeWorkspace, handleActivateWorkspace, refreshWorkspaces],
  );
  const TitleBarEnd = extensions?.titleBarEnd;
  const StatusBarEnd = extensions?.statusBarEnd;
  const layoutControls = useMemo(
    () => !variableManagerOpen && <LayoutControls
      bottomPanelCollapsed={bottomPanelCollapsed}
      onToggleBottomPanel={activeTab.kind === "ssh" ? () => setBottomPanelCollapsed((collapsed) => !collapsed) : undefined}
      onToggleSidebar={toggleSidebar}
      sidebarCollapsed={sidebarCollapsed}
    />,
    [bottomPanelCollapsed, activeTab.kind, variableManagerOpen, sidebarCollapsed, toggleSidebar],
  );
  const statusBarRightAccessory = useMemo(
    () => <>{layoutControls}{StatusBarEnd && <StatusBarEnd {...extensionContext} />}</>,
    [extensionContext, layoutControls, StatusBarEnd],
  );
  return <WorkspaceLeaveContext.Provider value={navigation.requestWorkspaceLeave}>
    <WorkspaceBundleExchangeProvider onImported={handleActivateWorkspace}>
    <AppShell
      activityBar={<ModuleActivityBar
        activeKind={variableManagerOpen ? null : activeTab.kind}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onPreload={handlePreloadFeature}
        sidebarCollapsed={sidebarCollapsed || variableManagerOpen}
        onSelect={handleSelectModule}
        onToggleSidebar={toggleSidebar}
      />}
      bottomPanel={!variableManagerOpen && activeTab.kind === "ssh" && activeWorkspace ? <SshTerminalLogPanel
        fallback={null}
        collapsed={bottomPanelCollapsed}
        height={bottomPanelHeight}
        onCollapse={() => setBottomPanelCollapsed(true)}
        onHeightChange={setBottomPanelHeight}
        workspaceId={activeWorkspace.id}
      /> : undefined}
      globalToolbar={<AppTitleBar
        createWorkspaceOpen={createWorkspaceOpen}
        onCreateWorkspaceOpenChange={setCreateWorkspaceOpen}
        environmentSwitching={workspace.environmentSwitching}
        activeEnvironmentId={activeEnvironment?.id ?? null}
        activeWorkspace={activeWorkspace}
        environments={workspaceEnvironments}
        endAccessory={TitleBarEnd ? <TitleBarEnd {...extensionContext} /> : undefined}
        extensionContext={extensionContext}
        onActivateWorkspace={handleActivateWorkspace}
        onManageVariables={handleManageVariables}
        onOpenSettings={openSettings}
        onOpenEnvironmentMenu={workspace.refreshWorkspaceEnvironments}
        onSelectEnvironment={workspace.selectEnvironment}
        settingsSections={extensions?.settingsSections}
        workspaceActions={extensions?.workspaceActions}
        workspaceDecoration={extensions?.workspaceDecoration}
        workspaceMenuActions={extensions?.workspaceMenuActions}
        workspaceMenuFooterActions={extensions?.workspaceMenuFooterActions}
        workspaces={workspaceQuery.data?.workspaces ?? []}
      />}
      sidebar={<ModuleSidebar
        activeTab={activeTab}
        apiSidebarContent={apiSidebarContent}
        flowSidebarContent={flowSidebarContent}
        collapsed={sidebarCollapsed || variableManagerOpen}
        databaseSidebarContent={databaseSidebarContent}
        onModuleWidthChange={setModuleSidebarWidth}
        sidebarWidths={sidebarWidths}
        sshSidebarContent={sshSidebarContent}
      />}
      statusBar={<DesktopStatusBar
        activeTab={activeTab}
        workspace={workspace}
        variableManagerOpen={variableManagerOpen}
        databaseStatusBarContent={databaseStatusBarContent}
        rightAccessory={statusBarRightAccessory}
      />}
      main={<DesktopWorkspaceContent
        onCreateWorkspace={() => setCreateWorkspaceOpen(true)}
        activeTab={activeTab}
        workspace={workspace}
        navigation={navigation}
        mounts={mounts}
        extensionContext={extensionContext}
        variableDecoration={extensions?.workspaceVariableDecoration}
        onApiSidebarChange={setApiSidebarContent}
        onFlowSidebarChange={setFlowSidebarContent}
        onSshSidebarChange={setSshSidebarContent}
        onDatabaseSidebarChange={setDatabaseSidebarContent}
        onDatabaseStatusBarChange={setDatabaseStatusBarContent}
        onActiveSavedRequestChange={onActiveSavedRequestChange}
        restoreSavedRequestId={layoutWorkspaceId === workspaceId ? selectedApiRequestId : undefined}
        statusBarRightAccessory={statusBarRightAccessory}
      />}
    />
    <DesktopOverlays
      workspaces={workspaceQuery.data?.workspaces ?? []}
      onOpenSettings={openSettings}
      extensions={extensions}
      extensionContext={extensionContext}
      navigation={navigation}
      commandPaletteOpen={commandPaletteOpen}
      onCommandPaletteOpenChange={setCommandPaletteOpen}
    />
    <SettingsDialog
      activeSection={settingsSection}
      onSectionChange={setSettingsSection}
      extensionContext={extensionContext}
      extensionSections={extensions?.settingsSections}
      onOpenChange={setSettingsOpen}
      open={settingsOpen}
    />
    </WorkspaceBundleExchangeProvider>
    </WorkspaceLeaveContext.Provider>;
}

export default DesktopApp;
