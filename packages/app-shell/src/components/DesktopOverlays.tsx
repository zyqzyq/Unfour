import { ConfirmDialog, useI18n } from "@unfour/ui";
import type { Workspace } from "@unfour/command-client";
import { UnsavedWorkDialog } from "./UnsavedWorkDialog";
import type { DesktopAppExtensionContext, DesktopAppExtensions } from "../extensions";
import { DesktopCommandPalette } from "./DesktopCommandPalette";
import type { DesktopNavigationController } from "./useDesktopNavigation";

export function DesktopOverlays({ extensions, extensionContext, navigation, workspaces, commandPaletteOpen, onCommandPaletteOpenChange, onOpenSettings }: {
  workspaces: readonly Workspace[];
  onOpenSettings: (section?: "mcp") => void;
  extensions?: DesktopAppExtensions;
  extensionContext: DesktopAppExtensionContext;
  navigation: DesktopNavigationController;
  commandPaletteOpen: boolean;
  onCommandPaletteOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const Overlays = extensions?.overlays;
  const leavingFlow = navigation.flowDirty && navigation.pendingLeave?.kind !== "select-module";
  const showItems = navigation.pendingLeave?.kind === "close-window" ||
    navigation.pendingLeave?.kind === "workspace-action" ||
    navigation.leaveItems.length > 1 ||
    navigation.leaveItems.some((item) => item.busy || (item.module !== "flow" && item.module !== "variables"));
  return <>
    {showItems ? <UnsavedWorkDialog navigation={navigation} workspaces={workspaces} /> : <ConfirmDialog
      confirmLabel={t(leavingFlow ? "flow.workspaceLeaveDiscard" : "variables.discard")}
      description={t(leavingFlow ? "flow.workspaceLeaveDescription" : "variables.discardChangesDescription")}
      onConfirm={navigation.confirmLeave}
      pending={navigation.confirmingLeave}
      onOpenChange={(open) => !open && navigation.cancelLeave()}
      open={navigation.pendingLeave !== null}
      title={t(leavingFlow ? "flow.workspaceLeaveTitle" : "variables.discardChangesTitle")}
    />}
    <DesktopCommandPalette
      onOpenSettings={onOpenSettings}
      extensionContext={extensionContext}
      extensionActions={extensions?.commandPaletteActions}
      onClose={() => onCommandPaletteOpenChange(false)}
      onOpen={() => onCommandPaletteOpenChange(true)}
      onSelectModule={navigation.handleSelectModule}
      onManageVariables={extensionContext.activeWorkspace ? navigation.handleManageVariables : undefined}
      open={commandPaletteOpen}
    />
    {Overlays && <Overlays {...extensionContext} />}
  </>;
}
