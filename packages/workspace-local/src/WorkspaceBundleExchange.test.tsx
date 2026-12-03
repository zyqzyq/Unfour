// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exportWorkspaceBundle, importWorkspaceBundle, pickWorkspaceBundle, previewWorkspaceBundle, type Workspace, type WorkspaceBundleFile } from "@unfour/command-client";
import { I18nProvider, type Locale } from "@unfour/ui";
import { useWorkspaceBundleExchange } from "./WorkspaceBundleExchange";

vi.mock("@unfour/command-client", () => ({
  exportWorkspaceBundle: vi.fn(), importWorkspaceBundle: vi.fn(), pickWorkspaceBundle: vi.fn(),
  previewWorkspaceBundle: vi.fn(),
}));
const file = {
  content: '{"format":"unfour-workspace"}',
  preview: { name: "Example (Copy 1)", environmentType: "dev", counts: { requests: 3, flows: 1 }, reconfigure: [{ entityId: "ssh-old", name: "Deploy host", code: "connection" }] },
} satisfies WorkspaceBundleFile;
function Harness({ imported, target = { id: "current", name: "Current project", environmentType: "test" } }: {
  imported: (id: string) => void;
  target?: Pick<Workspace, "id" | "name" | "environmentType">;
}) {
  const exchange = useWorkspaceBundleExchange(imported);
  return <>
    <button onClick={() => void exchange.pick()} disabled={exchange.busy}>Pick file</button>
    <button onClick={() => exchange.exportWorkspace(target)} disabled={exchange.busy}>Export current</button>
    {exchange.dialog}
  </>;
}
function mount(locale: Locale = "en") {
  const imported = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(<I18nProvider initialLocale={locale}><QueryClientProvider client={client}><Harness imported={imported} /></QueryClientProvider></I18nProvider>);
  return { imported, invalidate };
}
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(pickWorkspaceBundle).mockResolvedValue(file);
  vi.mocked(exportWorkspaceBundle).mockResolvedValue({ saved: true });
  vi.mocked(previewWorkspaceBundle).mockResolvedValue(file.preview);
});

describe.each(["en", "zh-CN"] as const)("PROD import risk notices in %s", (locale) => {
  const labels = locale === "en" ? {
    policy: "MCP permissions", create: "Create and Switch", review: "Review Import", password: "Backup password",
    auto: "PROD with Auto uses read-only MCP defaults. Write and execution actions are blocked.",
    guarded: "PROD with Guarded (guarded) overrides the production environment's default protection and may allow an Agent to modify real resources.",
    full: "PROD with Full access (full_access) overrides the production environment's default protection and may allow an Agent to modify real resources.",
  } : {
    policy: "MCP 权限", create: "创建并切换", review: "预览导入内容", password: "备份密码",
    auto: "PROD + Auto 的 MCP 默认只读，写入和执行类操作会被拦截。",
    guarded: "PROD + 受保护 (guarded) 会覆盖生产环境的默认保护，可能允许 Agent 修改真实资源。",
    full: "PROD + 完全访问 (full_access) 会覆盖生产环境的默认保护，可能允许 Agent 修改真实资源。",
  };
  const prodFile = {
    ...file,
    content: JSON.stringify({ workspace: { environmentType: "prod", mcpPolicy: "full_access" } }),
    preview: { ...file.preview, environmentType: "prod" as const },
  };
  const workspace: Workspace = {
    id: "prod-copy", name: "PROD copy", environmentType: "prod", mcpPolicy: "disabled",
    isDefault: false, lastOpenedAt: null, deletedAt: null, createdAt: "", updatedAt: "", revision: 1,
  };

  it.each(["guarded", "full_access"] as const)("warns before importing with explicit %s, preserves the warning on failure and resets the next import", async (mcpPolicy) => {
    const { imported } = mount(locale);
    vi.mocked(pickWorkspaceBundle).mockResolvedValue(prodFile);
    fireEvent.click(screen.getByText("Pick file"));
    const policy = await screen.findByLabelText(labels.policy);
    expect(policy).toHaveValue("disabled");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(policy, { target: { value: mcpPolicy } });
    const warning = mcpPolicy === "guarded" ? labels.guarded : labels.full;
    expect(screen.getByRole("status")).toHaveTextContent(warning);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(importWorkspaceBundle).not.toHaveBeenCalled();

    vi.mocked(importWorkspaceBundle).mockRejectedValueOnce(new Error("WORKSPACE_BUNDLE_UNLOCK_FAILED"));
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    await screen.findByRole("alert");
    await waitFor(() => expect(screen.getByRole("button", { name: labels.create })).not.toBeDisabled());
    expect(policy).toHaveValue(mcpPolicy);
    expect(screen.getByRole("status")).toHaveTextContent(warning);
    expect(imported).not.toHaveBeenCalled();
    vi.mocked(importWorkspaceBundle).mockResolvedValue({ ...workspace, mcpPolicy });
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    await waitFor(() => expect(imported).toHaveBeenCalledExactlyOnceWith(workspace.id));
    expect(importWorkspaceBundle).toHaveBeenCalledTimes(2);
    expect(importWorkspaceBundle).toHaveBeenLastCalledWith(prodFile.content, prodFile.preview.name, { mcpPolicy });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByText("Pick file"));
    expect(await screen.findByLabelText(labels.policy)).toHaveValue("disabled");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("imports PROD as disabled when no local permission override is selected", async () => {
    const { imported } = mount(locale);
    vi.mocked(pickWorkspaceBundle).mockResolvedValue(prodFile);
    vi.mocked(importWorkspaceBundle).mockResolvedValue(workspace);
    fireEvent.click(screen.getByText("Pick file"));
    expect(await screen.findByLabelText(labels.policy)).toHaveValue("disabled");
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: labels.create }));
    await waitFor(() => expect(imported).toHaveBeenCalledWith(workspace.id));
    expect(importWorkspaceBundle).toHaveBeenCalledExactlyOnceWith(prodFile.content, prodFile.preview.name, { mcpPolicy: "disabled" });
  });

  it("updates the PROD notice when the local selection changes", async () => {
    mount(locale);
    vi.mocked(pickWorkspaceBundle).mockResolvedValue(prodFile);
    fireEvent.click(screen.getByText("Pick file"));
    const policy = await screen.findByLabelText(labels.policy);
    for (const [value, warning] of [["guarded", labels.guarded], ["full_access", labels.full], ["auto", labels.auto]]) {
      fireEvent.change(policy, { target: { value } });
      expect(screen.getByRole("status")).toHaveTextContent(warning);
    }
    for (const value of ["read_only", "disabled"]) {
      fireEvent.change(policy, { target: { value } });
      expect(screen.queryByRole("status")).toBeNull();
    }
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
  });

  it.each(["dev", "test"] as const)("does not show a PROD notice for %s imports", async (environmentType) => {
    mount(locale);
    vi.mocked(pickWorkspaceBundle).mockResolvedValue({ ...file, preview: { ...file.preview, environmentType } });
    fireEvent.click(screen.getByText("Pick file"));
    const policy = await screen.findByLabelText(labels.policy);
    for (const value of ["guarded", "full_access", "auto", "read_only", "disabled"]) {
      fireEvent.change(policy, { target: { value } });
      expect(screen.queryByRole("status")).toBeNull();
    }
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
  });

  it("uses the latest decrypted preview for the notice and keeps review required after a password change", async () => {
    mount(locale);
    vi.mocked(pickWorkspaceBundle).mockResolvedValue({ content: "encrypted-content", encrypted: true, preview: null });
    vi.mocked(previewWorkspaceBundle).mockResolvedValue({ ...file.preview, environmentType: "prod" });
    fireEvent.click(screen.getByText("Pick file"));
    fireEvent.change(await screen.findByLabelText(labels.password), { target: { value: "test-backup-password" } });
    fireEvent.click(screen.getByRole("button", { name: labels.review }));
    fireEvent.change(await screen.findByLabelText(labels.policy), { target: { value: "guarded" } });
    expect(screen.getByRole("status")).toHaveTextContent(labels.guarded);

    vi.mocked(previewWorkspaceBundle).mockResolvedValue({ ...file.preview, environmentType: "test" });
    fireEvent.change(screen.getByLabelText(labels.password), { target: { value: "another-password" } });
    expect(screen.queryByRole("button", { name: labels.create })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: labels.review }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.getByLabelText(labels.policy)).toHaveValue("guarded");

    vi.mocked(previewWorkspaceBundle).mockResolvedValue({ ...file.preview, environmentType: "prod" });
    fireEvent.change(screen.getByLabelText(labels.password), { target: { value: "test-backup-password" } });
    fireEvent.click(screen.getByRole("button", { name: labels.review }));
    expect(await screen.findByRole("status")).toHaveTextContent(labels.guarded);
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
  });
});
describe("Workspace bundle exchange", () => {
  describe.each(["en", "zh-CN"] as const)("Auto import preview in %s", (locale) => {
    it.each([
      ["dev", "Full access (full_access)", "完全访问 (full_access)"],
      ["test", "Guarded (guarded)", "受保护 (guarded)"],
      ["prod", "Read-only (read_only)", "只读 (read_only)"],
    ] as const)("shows the effective permissions for %s and trusts only the local selection", async (environmentType, en, zh) => {
      const { imported } = mount(locale);
      const untrustedFile = { ...file, content: JSON.stringify({ workspace: { environmentType, mcpPolicy: "full_access" } }), preview: { ...file.preview, environmentType } };
      vi.mocked(pickWorkspaceBundle).mockResolvedValue(untrustedFile);
      vi.mocked(importWorkspaceBundle).mockResolvedValue({ id: "chosen", name: "Chosen", environmentType, mcpPolicy: "auto", isDefault: false, lastOpenedAt: null, deletedAt: null, createdAt: "", updatedAt: "", revision: 1 });
      fireEvent.click(screen.getByText("Pick file"));
      const policy = await screen.findByLabelText(locale === "en" ? "MCP permissions" : "MCP 权限");
      expect(policy).toHaveValue("disabled");
      fireEvent.change(policy, { target: { value: "auto" } });
      const hint = locale === "en"
        ? `After import, Auto resolves to ${en} using the file's ${environmentType.toUpperCase()} environment type.`
        : `导入后，Auto 按文件中的 ${environmentType.toUpperCase()} 环境类型实际生效为：${zh}。`;
      expect(screen.getByText(hint)).toBeTruthy();
      fireEvent.change(policy, { target: { value: "guarded" } });
      expect(screen.queryByText(hint)).toBeNull();
      expect(importWorkspaceBundle).not.toHaveBeenCalled();
      fireEvent.change(policy, { target: { value: "auto" } });
      fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Create and Switch" : "创建并切换" }));
      await waitFor(() => expect(imported).toHaveBeenCalledWith("chosen"));
      expect(importWorkspaceBundle).toHaveBeenCalledExactlyOnceWith(untrustedFile.content, file.preview.name, { mcpPolicy: "auto" });
    });
  });

  it("uses the decrypted preview environment for Auto permissions", async () => {
    mount();
    vi.mocked(pickWorkspaceBundle).mockResolvedValue({ content: "encrypted-content", encrypted: true, preview: null });
    vi.mocked(previewWorkspaceBundle).mockResolvedValue({ ...file.preview, environmentType: "prod" });
    fireEvent.click(screen.getByText("Pick file"));
    fireEvent.change(await screen.findByLabelText("Backup password"), { target: { value: "test-backup-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Review Import" }));
    const policy = await screen.findByLabelText("MCP permissions");
    expect(policy).toHaveValue("disabled");
    fireEvent.change(policy, { target: { value: "auto" } });
    expect(screen.getByText("After import, Auto resolves to Read-only (read_only) using the file's PROD environment type.")).toBeTruthy();
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
  });

  it.each(["auto", "read_only", "guarded", "full_access"] as const)("imports with explicitly selected %s and resets the next import to disabled", async (mcpPolicy) => {
    const { imported } = mount();
    vi.mocked(importWorkspaceBundle).mockResolvedValue({ id: "chosen", name: "Chosen", environmentType: "prod", mcpPolicy, isDefault: false, lastOpenedAt: null, deletedAt: null, createdAt: "", updatedAt: "", revision: 1 });
    fireEvent.click(screen.getByText("Pick file"));
    fireEvent.change(await screen.findByLabelText("MCP permissions"), { target: { value: mcpPolicy } });
    fireEvent.click(screen.getByRole("button", { name: "Create and Switch" }));
    await waitFor(() => expect(imported).toHaveBeenCalledWith("chosen"));
    expect(importWorkspaceBundle).toHaveBeenCalledExactlyOnceWith(file.content, "Example (Copy 1)", { mcpPolicy });
    fireEvent.click(screen.getByText("Pick file"));
    expect(await screen.findByLabelText("MCP permissions")).toHaveValue("disabled");
  });
  it("keeps preserved paths separate from missing fields and reviews path changes before import", async () => {
    mount();
    const path = { entityId: "upload", field: "localPath", path: "C:/source/file.txt" };
    vi.mocked(pickWorkspaceBundle).mockResolvedValue({ ...file, preview: { ...file.preview, paths: [path], reconfigure: [{ entityId: "upload", name: "Upload", field: "localPath", status: "unchecked", code: "pathCheck" }] } });
    fireEvent.click(screen.getByText("Pick file"));
    expect(await screen.findByText("Not checked (1)")).toBeTruthy();
    expect(screen.queryByText(/Needs configuration/)).toBeNull();
    fireEvent.click(screen.getByText("Review and adjust local paths"));
    fireEvent.change(screen.getByLabelText("Replace path prefix"), { target: { value: "C:/source" } });
    expect(screen.getByRole("button", { name: "Review Import" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("With local prefix"), { target: { value: "D:/target" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply and Check Paths" }));
    await waitFor(() => expect(previewWorkspaceBundle).toHaveBeenCalledWith(file.content, { pathMappings: [{ from: "C:/source", to: "D:/target" }], checkPaths: true }));
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Create and Switch" })).not.toBeDisabled();
  });
  it("requires matching backup passwords and preserves fields when the save picker is cancelled", async () => {
    mount();
    vi.mocked(exportWorkspaceBundle).mockResolvedValue({ saved: false });
    fireEvent.click(screen.getByText("Export current"));
    fireEvent.change(screen.getByLabelText("Export mode"), { target: { value: "backup" } });
    const save = screen.getByRole("button", { name: "Choose Save Location…" });
    expect(save).toBeDisabled();
    const password = screen.getByLabelText("Backup password");
    const confirmation = screen.getByLabelText("Confirm backup password");
    fireEvent.change(password, { target: { value: "backup🔑" } });
    fireEvent.change(confirmation, { target: { value: "backup🔑" } });
    expect(save).toBeDisabled();
    fireEvent.change(password, { target: { value: "backup🔑8" } });
    expect(save).toBeDisabled();
    fireEvent.change(confirmation, { target: { value: "backup🔑8" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(exportWorkspaceBundle).toHaveBeenCalledWith("current", { password: "backup🔑8", keepLocalPaths: true, includeSecrets: true }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(password).toHaveValue("backup🔑8");
  });
  it("unlocks before import, retains errors and invalidates review when the password changes", async () => {
    mount();
    vi.mocked(pickWorkspaceBundle).mockResolvedValue({ content: "encrypted-content", encrypted: true, preview: null });
    vi.mocked(previewWorkspaceBundle).mockRejectedValueOnce(new Error("WORKSPACE_BUNDLE_UNLOCK_FAILED"));
    fireEvent.click(screen.getByText("Pick file"));
    expect(await screen.findByRole("button", { name: "Review Import" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Backup password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Review Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot unlock");
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Backup password"), { target: { value: "correct-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Review Import" }));
    expect(await screen.findByRole("button", { name: "Create and Switch" })).not.toBeDisabled();
    expect(previewWorkspaceBundle).toHaveBeenLastCalledWith("encrypted-content", { password: "correct-password", checkPaths: false });
    fireEvent.change(screen.getByLabelText("Backup password"), { target: { value: "changed-password" } });
    expect(screen.queryByRole("button", { name: "Create and Switch" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByText("Pick file"));
    expect(await screen.findByLabelText("Backup password")).toHaveValue("");
  });
  it("previews counts and reconfiguration, then imports the reviewed content with an edited name", async () => {
    const { imported, invalidate } = mount();
    fireEvent.click(screen.getByText("Pick file"));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText("API requests")).toBeTruthy();
    expect(screen.getByText("Deploy host")).toBeTruthy();
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
    const name = screen.getByLabelText("New Workspace name");
    expect(name).toHaveValue("Example (Copy 1)");
    fireEvent.change(name, { target: { value: "  New copy  " } });
    let finish: (workspace: Workspace) => void = () => {};
    vi.mocked(importWorkspaceBundle).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Create and Switch" }));
    expect(await screen.findByRole("button", { name: "Working…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByLabelText("MCP permissions")).toHaveValue("disabled");
    expect(importWorkspaceBundle).toHaveBeenCalledExactlyOnceWith(file.content, "New copy", { mcpPolicy: "disabled" });
    finish({ id: "new-workspace", name: "New copy", environmentType: "dev", mcpPolicy: "disabled", isDefault: false, lastOpenedAt: null, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", deletedAt: null, revision: 1 });
    await waitFor(() => expect(imported).toHaveBeenCalledWith("new-workspace"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["workspaces"] });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("cancels without creating or changing a workspace", async () => {
    const { imported } = mount();
    fireEvent.click(screen.getByText("Pick file"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(importWorkspaceBundle).not.toHaveBeenCalled();
    expect(imported).not.toHaveBeenCalled();
    vi.mocked(pickWorkspaceBundle).mockResolvedValueOnce(null);
    fireEvent.click(screen.getByText("Pick file"));
    await waitFor(() => expect(screen.getByText("Pick file")).not.toBeDisabled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("keeps preview open and allows retry after an import failure", async () => {
    const { imported } = mount();
    vi.mocked(importWorkspaceBundle).mockRejectedValueOnce(new Error("WORKSPACE_BUNDLE_MISSING_REFERENCE"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fireEvent.click(screen.getByText("Pick file"));
    fireEvent.change(await screen.findByLabelText("MCP permissions"), { target: { value: "guarded" } });
    fireEvent.click(await screen.findByRole("button", { name: "Create and Switch" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Create and Switch" })).not.toBeDisabled());
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(imported).not.toHaveBeenCalled();
    expect(screen.getByLabelText("MCP permissions")).toHaveValue("guarded");
    expect(importWorkspaceBundle).toHaveBeenCalledWith(file.content, "Example (Copy 1)", { mcpPolicy: "guarded" });
    log.mockRestore();
  });
  it("only exports the selected workspace after reviewing the exclusions", async () => {
    mount();
    fireEvent.click(screen.getByText("Export current"));
    expect(exportWorkspaceBundle).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Export Workspace" })).toHaveTextContent("Current project");
    expect(screen.getByText("TEST")).toBeTruthy();
    expect(screen.getByText(/Excludes history, UI state, Cloud Sync bindings/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose Save Location…" }));
    await waitFor(() => expect(exportWorkspaceBundle).toHaveBeenCalledExactlyOnceWith("current", { keepLocalPaths: false, includeSecrets: false }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
  it("keeps the reviewed export target when the active workspace changes", async () => {
    const client = new QueryClient();
    const imported = vi.fn();
    const { rerender } = render(<QueryClientProvider client={client}><Harness imported={imported} /></QueryClientProvider>);
    fireEvent.click(screen.getByText("Export current"));
    rerender(<QueryClientProvider client={client}><Harness imported={imported} target={{ id: "other", name: "Other project", environmentType: "prod" }} /></QueryClientProvider>);
    expect(screen.getByRole("dialog")).toHaveTextContent("Current project");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Other project");
    fireEvent.click(screen.getByRole("button", { name: "Choose Save Location…" }));
    await waitFor(() => expect(exportWorkspaceBundle).toHaveBeenCalledExactlyOnceWith("current", { keepLocalPaths: false, includeSecrets: false }));
  });
});
