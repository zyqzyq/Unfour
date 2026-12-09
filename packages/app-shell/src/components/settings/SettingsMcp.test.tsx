// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@unfour/ui";
import { SettingsMcp } from "./SettingsMcp";

const mocks = vi.hoisted(() => ({
  configureDshMcpProfile: vi.fn(),
  getDshMcpProfiles: vi.fn(),
  configureMcpClient: vi.fn(),
  getMcpBinaryPath: vi.fn(),
  getMcpClientStatus: vi.fn(),
}));

vi.mock("@unfour/command-client", () => mocks);

function renderSettings(locale: "en" | "zh-CN" = "en") {
  return render(
    <I18nProvider initialLocale={locale} storageKey="test.settings-mcp.locale">
      <SettingsMcp />
    </I18nProvider>,
  );
}

beforeEach(() => {
  mocks.getDshMcpProfiles.mockResolvedValue({ profiles: [], configSnippet: "" });
  mocks.getMcpBinaryPath.mockResolvedValue({
    path: "D:\\Apps\\Unfour\\unfour-mcp.exe",
    found: true,
    buildKind: "release",
  });
  mocks.getMcpClientStatus.mockImplementation((client: "codex" | "cursor") =>
    Promise.resolve({
      client,
      status: client === "codex" ? "notConfigured" : "outdated",
      configPath:
        client === "codex"
          ? "C:\\Users\\test\\.codex\\config.toml"
          : "C:\\Users\\test\\.cursor\\mcp.json",
    }),
  );
  mocks.configureMcpClient.mockImplementation((client: "codex" | "cursor") =>
    Promise.resolve({
      client,
      status: "configured",
      configPath:
        client === "codex"
          ? "C:\\Users\\test\\.codex\\config.toml"
          : "C:\\Users\\test\\.cursor\\mcp.json",
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const dshProfile = (name: string) => ({
  name,
  status: "notConfigured",
  configPath: `D:\\DSH Home\\profiles\\${name}\\cordis.patch.yml`,
});

describe("SettingsMcp DSH profiles", () => {
  it("shows the DSH restart hint after configuration and clears it on refresh or reopen", async () => {
    const profile = dshProfile("desktop");
    const configured = { ...profile, status: "configured" };
    mocks.getDshMcpProfiles.mockResolvedValue({ profiles: [profile], configSnippet: "" });
    mocks.configureDshMcpProfile.mockResolvedValue(configured);
    const settings = renderSettings("zh-CN");

    expect(await screen.findByText("当前 profile · desktop")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "配置 DSH" }));

    expect(await screen.findByText(/已配置到 desktop/)).toBeVisible();
    expect(mocks.configureDshMcpProfile).toHaveBeenCalledExactlyOnceWith("desktop");
    expect(screen.getByText(profile.configPath)).toBeVisible();

    mocks.getDshMcpProfiles.mockResolvedValue({ profiles: [configured], configSnippet: "" });
    fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "刷新状态" })).toBeEnabled());
    expect(screen.getByRole("button", { name: "DSH 已配置" })).toBeDisabled();
    expect(screen.queryByText(/重启 DSH/)).toBeNull();

    settings.unmount();
    renderSettings("zh-CN");
    expect(await screen.findByRole("button", { name: "DSH 已配置" })).toBeDisabled();
    expect(screen.queryByText(/重启 DSH/)).toBeNull();
  });

  it("dismisses the DSH restart hint when switching profiles", async () => {
    const desktop = dshProfile("desktop");
    const web = { ...dshProfile("web"), status: "configured" };
    mocks.getDshMcpProfiles.mockResolvedValue({ profiles: [desktop, web], configSnippet: "" });
    mocks.configureDshMcpProfile.mockResolvedValue({ ...desktop, status: "configured" });
    renderSettings("zh-CN");

    const select = await screen.findByRole("combobox");
    fireEvent.change(select, { target: { value: desktop.name } });
    fireEvent.click(screen.getByRole("button", { name: "配置 DSH" }));
    expect(await screen.findByText(/已配置到 desktop/)).toBeVisible();
    fireEvent.change(select, { target: { value: web.name } });
    expect(screen.queryByText(/重启 DSH/)).toBeNull();
    fireEvent.change(select, { target: { value: desktop.name } });
    expect(screen.queryByText(/重启 DSH/)).toBeNull();
  });

  it("requires a selection among multiple DSH profiles and isolates their errors", async () => {
    const custom = dshProfile("My Profile");
    const web = { ...dshProfile("web"), status: "error", detail: "Invalid DSH manifest D:\\DSH Home\\profiles\\web\\package.json" };
    mocks.getDshMcpProfiles.mockResolvedValue({ profiles: [web, custom], configSnippet: "" });
    mocks.configureDshMcpProfile.mockRejectedValueOnce(new Error("File changed during write"));
    renderSettings();

    const select = await screen.findByRole("combobox", { name: "DSH profile" });
    expect(screen.queryByRole("button", { name: "Configure DSH" })).toBeNull();
    fireEvent.change(select, { target: { value: web.name } });
    expect(screen.getByRole("alert")).toHaveTextContent(web.detail);
    expect(screen.getByText(web.configPath)).toBeVisible();
    expect(screen.getByRole("button", { name: "Configure DSH" })).toBeDisabled();

    fireEvent.change(select, { target: { value: custom.name } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Configure DSH" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("File changed during write");
    expect(screen.getByText(custom.configPath)).toBeVisible();
    expect(mocks.configureDshMcpProfile).toHaveBeenCalledExactlyOnceWith(custom.name);
    fireEvent.change(select, { target: { value: web.name } });
    expect(screen.getByRole("alert")).toHaveTextContent(web.detail);
  });

  it.each([
    { layer: "profile", kind: "manager", issue: "conflict", status: "error", feedback: "Unfour MCP 条目冲突。来源为当前 profile 中的 MCP Manager。" },
    { layer: "global", kind: "client", issue: "disabled", status: "error", feedback: "Unfour MCP 已被全局配置禁用。" },
    { layer: "global", kind: "manager", status: "configured", feedback: "此 profile 的 Unfour MCP 服务器来自全局配置中的 MCP Manager。" },
  ])("shows the effective $layer $kind configuration and prevents duplicate writes ($status)", async ({ layer, kind, issue, status, feedback }) => {
    const profile = dshProfile("web");
    const path = layer === "global" ? "D:\\DSH Home\\cordis.patch.yml" : profile.configPath;
    mocks.getDshMcpProfiles.mockResolvedValue({
      profiles: [{ ...profile, status, source: { layer, kind, path, issue } }],
      configSnippet: "",
    });
    renderSettings("zh-CN");

    expect(await screen.findByText(feedback)).toBeVisible();
    expect(screen.getByText(path)).toBeVisible();
    const button = screen.getByRole("button", { name: status === "error" ? "配置 DSH" : "DSH 已配置" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(mocks.configureDshMcpProfile).not.toHaveBeenCalled();
  });

  it("copies the runtime patch when DSH has no initialized profiles", async () => {
    const configSnippet = "- insert:\n    - id: unfour-mcp\n";
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    mocks.getDshMcpProfiles.mockResolvedValue({ profiles: [], configSnippet });
    renderSettings();

    expect(await screen.findByText(/Start DSH once/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Copy configuration" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeVisible();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(configSnippet);
    expect(mocks.configureDshMcpProfile).not.toHaveBeenCalled();
  });
});

describe("SettingsMcp", () => {
  it("recovers failed checks in place and prevents configuration while refreshing", async () => {
    mocks.getMcpBinaryPath.mockRejectedValueOnce(new Error("Unavailable"));
    mocks.getMcpClientStatus.mockRejectedValueOnce(new Error("Unavailable"));
    renderSettings();
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Refresh status to retry");
      expect(screen.getByRole("button", { name: "Configure Codex" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Update Cursor configuration" })).toBeDisabled();
    });
    let resolveBinary!: (value: unknown) => void;
    mocks.getMcpBinaryPath.mockImplementationOnce(() => new Promise((resolve) => { resolveBinary = resolve; }));
    const refresh = screen.getByRole("button", { name: "Refresh status" });
    fireEvent.click(refresh);
    expect(refresh).toBeDisabled();
    expect(screen.getByRole("button", { name: "Configure Codex" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Update Cursor configuration" })).toBeDisabled();
    await act(async () => resolveBinary({ path: "/unfour-mcp", found: true, buildKind: "release" }));
    await waitFor(() => {
      expect(refresh).toBeEnabled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Configure Codex" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Update Cursor configuration" })).toBeEnabled();
    });
    expect(mocks.getMcpBinaryPath).toHaveBeenCalledTimes(2);
    expect(mocks.configureMcpClient).not.toHaveBeenCalled();
  });

  it("prioritizes one-click client actions and removes in-app setup documentation", async () => {
    renderSettings();

    // "Configure Codex" is also the label while client status is still loading.
    // Readiness is the settled Cursor action plus an enabled refresh.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refresh status" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Configure Codex" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Update Cursor configuration" })).toBeEnabled();
    });
    expect(screen.queryByText("Config example")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy config" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open MCP docs" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Configure Codex" }));

    await waitFor(() => expect(mocks.configureMcpClient).toHaveBeenCalledWith("codex"));
    expect(
      await screen.findByText("Codex configured. Restart Codex to load Unfour MCP."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Codex configured" })).toBeDisabled();
  });

  it("keeps Codex and Cursor actions disabled until both status checks settle", async () => {
    let resolveCodex!: (value: unknown) => void;
    let resolveCursor!: (value: unknown) => void;
    mocks.getMcpClientStatus.mockImplementation(
      (client: "codex" | "cursor") =>
        new Promise((resolve) => {
          if (client === "codex") resolveCodex = resolve;
          else resolveCursor = resolve;
        }),
    );

    renderSettings();

    await waitFor(() => expect(mocks.getMcpClientStatus).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "Configure Codex" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Configure Cursor" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Update Cursor configuration" })).toBeNull();
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeDisabled();

    await act(async () => {
      resolveCursor({
        client: "cursor",
        status: "outdated",
        configPath: "C:\\Users\\test\\.cursor\\mcp.json",
      });
    });

    expect(await screen.findByRole("button", { name: "Update Cursor configuration" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Configure Codex" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Update Cursor configuration" }));
    fireEvent.click(screen.getByRole("button", { name: "Configure Codex" }));
    expect(mocks.configureMcpClient).not.toHaveBeenCalled();

    await act(async () => {
      resolveCodex({
        client: "codex",
        status: "notConfigured",
        configPath: "C:\\Users\\test\\.codex\\config.toml",
      });
    });

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refresh status" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Configure Codex" })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Update Cursor configuration" })).toBeEnabled();
    });
  });

  it("disables all client actions when the runtime MCP binary is unavailable", async () => {
    mocks.getDshMcpProfiles.mockResolvedValue({ profiles: [dshProfile("desktop")], configSnippet: "" });
    mocks.getMcpBinaryPath.mockResolvedValue({
      path: "D:\\Apps\\Unfour\\unfour-mcp.exe",
      found: false,
      buildKind: "release",
    });

    renderSettings();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refresh status" })).toBeEnabled();
      expect(screen.getByText("MCP binary not found")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Configure DSH" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Configure Codex" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Update Cursor configuration" })).toBeDisabled();
    });
    expect(mocks.configureMcpClient).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Copy example prompt" })).toBeEnabled();
  });

  const locales = [
    {
      locale: "en",
      label: "Example Prompt",
      copy: "Copy example prompt",
      copied: "Copied",
      failed: "Copy failed",
      start: "Investigate a backend issue using the saved resources in this Unfour workspace.",
      command: "Copy command",
    },
    {
      locale: "zh-CN",
      label: "示例提示词",
      copy: "复制示例提示词",
      copied: "已复制",
      failed: "复制失败",
      start: "使用当前 Unfour 工作区中已保存的资源排查一个后端问题。",
      command: "复制命令",
    },
  ] as const;

  it.each(locales)("copies the displayed $locale prompt without running actions", async (copy) => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const open = vi.spyOn(window, "open");
    const persist = vi.spyOn(Storage.prototype, "setItem");
    renderSettings(copy.locale);
    await waitFor(() => expect(screen.getByRole("button", { name: copy.command })).toBeEnabled());

    expect(screen.getByRole("heading", { name: copy.label })).toBeTruthy();
    const prompt = screen.getByText(copy.start, { exact: false }).textContent;
    expect(writeText).not.toHaveBeenCalled();

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: copy.copy }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByRole("button", { name: copy.copied })).toBeTruthy();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(prompt);
    expect(mocks.configureMcpClient).not.toHaveBeenCalled();
    expect(mocks.getMcpBinaryPath).toHaveBeenCalledTimes(1);
    expect(mocks.getMcpClientStatus).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();

    // Copy command keeps its own content and feedback after copying the prompt.
    fireEvent.click(screen.getByRole("button", { name: copy.command }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenLastCalledWith("D:\\Apps\\Unfour\\unfour-mcp.exe");
    expect(screen.getAllByRole("button", { name: copy.copied })).toHaveLength(2);
  });

  it.each(locales)("shows $locale clipboard failure and allows retry", async (copy) => {
    const writeText = vi.fn()
      .mockRejectedValueOnce(new Error("Clipboard permission denied"))
      .mockResolvedValueOnce(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderSettings(copy.locale);
    await waitFor(() => expect(screen.getByRole("button", { name: copy.command })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: copy.copy }));
    fireEvent.click(await screen.findByRole("button", { name: copy.failed }));

    expect(await screen.findByRole("button", { name: copy.copied })).toBeTruthy();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(mocks.configureMcpClient).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: copy.command })).toBeEnabled();
  });
});
