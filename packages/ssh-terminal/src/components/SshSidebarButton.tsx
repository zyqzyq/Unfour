import { PanelLeftOpen } from "lucide-react";
import { Button, useI18n } from "@unfour/ui";
import { useWorkspaceStore } from "@unfour/workspace-core";

export function SshSidebarButton() {
  const { t } = useI18n();
  const expandSidebar = useWorkspaceStore((state) => state.sidebarCollapsed ? state.toggleSidebar : undefined);
  if (!expandSidebar) return null;
  return (
    <Button onClick={expandSidebar} size="sm" type="button" variant="outline">
      <PanelLeftOpen size={14} />
      {t("ssh.sidebar.show")}
    </Button>
  );
}
