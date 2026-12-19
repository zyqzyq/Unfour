// @vitest-environment jsdom
import { useLayoutEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FeedbackProvider, I18nProvider } from "@unfour/ui";
import type { Workspace } from "@unfour/command-client";
import { UnsavedWorkDialog } from "./UnsavedWorkDialog";
import { useDesktopNavigation } from "./useDesktopNavigation";

const workspace: Workspace = {
  id: "one", name: "Orders", isDefault: false, environmentType: "dev", mcpPolicy: "auto",
  createdAt: "", updatedAt: "", deletedAt: null, lastOpenedAt: null, revision: 1,
};
function Harness({ proceed, deleting }: { proceed: () => void; deleting: boolean }) {
  const navigation = useDesktopNavigation({
    activeWorkspace: workspace, activeEnvironmentId: null, tabs: [], setActiveTab: vi.fn(), preloadFeature: async () => {},
  });
  const { guards } = navigation;
  useLayoutEffect(() => guards.ssh(() => [
    { workspaceId: workspace.id, label: "Temporary terminal", running: true },
  ]), [guards]);
  return <>
    <button onClick={() => navigation.requestWorkspaceLeave(proceed, { deleting })}>Leave</button>
    {navigation.pendingLeave && <UnsavedWorkDialog navigation={navigation} workspaces={[workspace]} />}
  </>;
}

afterEach(cleanup);

it.each([false, true])("names the actual workspace action for a running session (delete=%s)", (deleting) => {
  const proceed = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}>
    <I18nProvider initialLocale="en"><FeedbackProvider>
      <Harness proceed={proceed} deleting={deleting} />
    </FeedbackProvider></I18nProvider>
  </QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Leave" }));
  const dialog = within(screen.getByRole("dialog", { name: "Active requests, sessions or tasks" }));
  expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(dialog.queryByRole("button", { name: "Close window" })).toBeNull();
  expect(proceed).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: deleting ? "Delete workspace" : "Leave workspace" }));
  expect(proceed).toHaveBeenCalledOnce();
});
