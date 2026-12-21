// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@unfour/ui";
import { exportSshLog, type SshLogExport } from "@unfour/command-client";
import { useTerminalStore } from "../model/terminal-state";
import { TerminalLogPanel } from "./TerminalLogPanel";

vi.mock("@unfour/command-client", () => ({ exportSshLog: vi.fn() }));
beforeEach(() => {
  vi.mocked(exportSshLog).mockReset();
  useTerminalStore.setState({ ...useTerminalStore.getInitialState(), workspaceId: "ws", activeSessionId: "session", terminalEvents: [
    { sessionId: "session", kind: "output", data: "ready\nauthorization: fixture-secret", createdAt: "2026-10-14" },
    { sessionId: "session", kind: "input", data: "private input", createdAt: "2026-10-14" },
    { sessionId: "other", kind: "output", data: "other session", createdAt: "2026-10-14" },
  ] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function exported(content: string, sessionId = "session"): SshLogExport {
  return { sessionId, content, filename: "terminal.log", lineCount: 1, redacted: false };
}
function mount(locale: "en" | "zh-CN" = "en") {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const panel = (workspaceId: string) => <QueryClientProvider client={client}><I18nProvider initialLocale={locale}>
    <TerminalLogPanel workspaceId={workspaceId} onCollapse={vi.fn()} onHeightChange={vi.fn()} />
  </I18nProvider></QueryClientProvider>;
  const view = render(panel("ws"));
  return { client, switchWorkspace: (id: string) => view.rerender(panel(id)), unmount: view.unmount };
}

it("copies only redacted text, reports failure, and supports retry", async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error("Denied")).mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  mount();
  const copy = screen.getByRole("button", { name: "Copy terminal logs" });
  fireEvent.click(copy);
  expect(await screen.findByRole("alert")).toHaveTextContent("Check clipboard access");
  fireEvent.click(copy);
  expect(await screen.findByRole("status")).toHaveTextContent("Logs copied");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(writeText).toHaveBeenLastCalledWith("[2026-10-14] output ready\n<redacted>");
  expect(screen.queryByText(/fixture-secret/)).not.toBeInTheDocument();
});

it("redacts logical terminal lines even when credentials span several IPC chunks", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const chunks = ["ready\r\nAuth", "orization: Bearer", " first-secret\r\npassword=", "second-secret\r", "\nafter"];
  useTerminalStore.setState({ terminalEvents: chunks.map((data) => ({
    sessionId: "session", kind: "output", data, createdAt: "2026-10-14",
  })) });
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Copy terminal logs" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("[2026-10-14] output ready\n<redacted>\n<redacted>\nafter"));
  expect(screen.queryByText(/first-secret|second-secret/)).not.toBeInTheDocument();
});

it.each([0, 1998, 1999])("keeps interleaved disconnects outside fragmented output with %i later events", async (count) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const output = (data: string) => ({ sessionId: "session", kind: "output" as const, data, createdAt: "today" });
  const store = useTerminalStore.getState();
  store.setTerminalEvents([output("Auth"), { ...output("80x24"), kind: "resize" }, output("orization: Bearer "),
    { ...output("disconnected"), kind: "close" }]);
  store.appendTerminalEvents([output("private-tail\nafter\n"), ...Array(count).fill(output("ok\n"))], "ws");
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Copy terminal logs" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
  // In the last case even the close event immediately before the tail was evicted.
  if (count < 1999) expect(writeText.mock.calls[0][0]).toContain("disconnected");
  expect(writeText.mock.calls[0][0]).toContain("after");
  expect(writeText.mock.calls[0][0]).not.toContain("private-tail");
  expect(screen.queryByText(/private-tail/)).not.toBeInTheDocument();
});

it("does not expose field values after a prompt, color code or redacted history fragment", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const chunks = [
    "ready\nprompt", "Authorization: Bearer first-secret\n\x1b[32mAuth",
    "orization: second-secret\n<redacted>", "third-secret\ncredential_", "ref=fourth-secret\nafter",
  ];
  useTerminalStore.setState({ terminalEvents: chunks.map((data) => ({
    sessionId: "session", kind: "output", data, createdAt: "2026-10-14",
  })) });
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Copy terminal logs" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("[2026-10-14] output ready\n<redacted>\n<redacted>\n<redacted>\n<redacted>\nafter"));
  expect(screen.queryByText(/-secret/)).not.toBeInTheDocument();
});

it("hides a truncated first log line while leaving the interactive terminal tail intact", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const chunks = ["Authorization: Bearer ", "private-tail\n", ...Array<string>(1_999).fill("safe\n")];
  useTerminalStore.getState().setTerminalEvents(chunks.map((data) => ({
    sessionId: "session", kind: "output", data, createdAt: "2026-10-14",
  })));
  expect(useTerminalStore.getState().terminalEvents[0].data).toBe("private-tail\n");
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Copy terminal logs" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
  expect(writeText.mock.calls[0][0].startsWith("<redacted>\n[2026-10-14] output safe")).toBe(true);
  expect(screen.queryByText(/private-tail/)).not.toBeInTheDocument();
});

it.each(["clear", "evict"])("protects a fragmented live value after %s removes all prior chunks", async (reason) => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const store = useTerminalStore.getState();
  const event = (data: string, sessionId = "session") => ({
    sessionId, kind: "output" as const, data, createdAt: "2026-10-14",
  });
  store.setTerminalEvents([event("Authorization: Bearer ")]);
  if (reason === "clear") store.clearTerminalSessionEvents("session");
  else store.appendTerminalEvents(Array.from({ length: 8_000 }, (_, i) => event("ok\n", String(i % 4))), "ws");
  expect(useTerminalStore.getState().terminalEvents.some((row) => row.sessionId === "session")).toBe(false);
  store.appendTerminalEvents([event("private-tail"), event("\nafter\n")], "ws");
  expect(useTerminalStore.getState().terminalEvents.at(-2)?.data).toBe("private-tail");
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Copy terminal logs" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith("<redacted>\nafter"));
  expect(screen.queryByText(/private-tail/)).not.toBeInTheDocument();
});

it("reports an unavailable clipboard instead of silently succeeding", async () => {
  vi.stubGlobal("navigator", {});
  mount("zh-CN");
  fireEvent.click(screen.getByRole("button", { name: "复制终端日志" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("请检查剪贴板权限后重试");
});

it("prevents duplicate copy requests while the clipboard is pending", async () => {
  vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(() => new Promise(() => {})) } });
  mount();
  const copy = screen.getByRole("button", { name: "Copy terminal logs" });
  fireEvent.click(copy);
  await waitFor(() => expect(copy).toBeDisabled());
  fireEvent.click(copy);
  expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
});

it("localizes the empty state and leaves unavailable actions disabled", () => {
  useTerminalStore.setState({ activeSessionId: null, terminalEvents: [] });
  mount("zh-CN");
  expect(screen.getByText("连接事件")).toBeVisible();
  expect(screen.getByText("暂无连接事件")).toBeVisible();
  expect(screen.getByRole("button", { name: "复制终端日志" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "导出终端日志" })).toBeDisabled();
});

it("keeps logs on export failure and recovers through the existing export action", async () => {
  vi.mocked(exportSshLog).mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue(exported("exported\ncookie: fixture-secret"));
  mount("zh-CN");
  fireEvent.click(screen.getByRole("button", { name: "导出终端日志" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("日志导出失败");
  expect(screen.getByText(/output ready/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "导出终端日志" }));
  await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  expect(screen.getByText(/exported/)).toHaveTextContent("<redacted>");
  expect(exportSshLog).toHaveBeenLastCalledWith({ workspaceId: "ws", sessionId: "session" });
  expect(useTerminalStore.getState().exportedLog).not.toContain("fixture-secret");
  act(() => useTerminalStore.getState().setActiveSessionId("other"));
  expect(screen.queryByText(/exported/)).not.toBeInTheDocument();
  expect(screen.getByText(/other session/)).toBeVisible();
});

it.each(["workspace", "session", "unmount"])("ignores a late export after a %s change", async (change) => {
  let finish!: (result: SshLogExport) => void;
  vi.mocked(exportSshLog).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const view = mount();
  fireEvent.click(screen.getByRole("button", { name: "Export terminal logs" }));
  await waitFor(() => expect(exportSshLog).toHaveBeenCalledWith({ workspaceId: "ws", sessionId: "session" }));
  if (change === "workspace") {
    view.switchWorkspace("next");
    expect(screen.queryByText(/output ready/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy terminal logs" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Export terminal logs" })).toBeDisabled();
    act(() => {
      const store = useTerminalStore.getState();
      store.activateWorkspace("next");
      store.startTerminalSession("session", [
        { sessionId: "session", kind: "output", data: "other session", createdAt: "2026-10-14" },
      ]);
    });
  } else if (change === "session") {
    act(() => useTerminalStore.getState().setActiveSessionId("other"));
  } else {
    view.unmount();
  }
  if (change !== "unmount") expect(screen.getByRole("button", { name: "Export terminal logs" })).toBeEnabled();
  await act(async () => finish(exported("previous output")));
  await waitFor(() => expect(view.client.isMutating()).toBe(0));
  expect(useTerminalStore.getState().exportedLog).toBeNull();
  if (change !== "unmount") expect(screen.getByText(/other session/)).toBeVisible();
});

it("rejects an export for a different session without displaying its contents", async () => {
  vi.mocked(exportSshLog).mockResolvedValueOnce(exported("wrong session", "other"));
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Export terminal logs" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Log export failed");
  expect(screen.queryByText(/wrong session/)).not.toBeInTheDocument();
  expect(screen.getByText(/output ready/)).toBeVisible();
});
