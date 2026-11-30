// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import type { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Terminal } from "@xterm/xterm";
import type { SshZmodemTransfer } from "@unfour/command-client";
import { TerminalCommandHistoryController } from "../model/command-history";
import { useTerminalZmodem } from "./useTerminalZmodem";

const api = vi.hoisted(() => ({
  listen: vi.fn(), scale: vi.fn(), get: vi.fn(), start: vi.fn(), cancel: vi.fn(), open: vi.fn(), error: vi.fn(),
}));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: api.listen }) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ scaleFactor: api.scale }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: api.open }));
vi.mock("@unfour/command-client", () => ({ getSshZmodemState: api.get, startSshZmodem: api.start, cancelSshZmodem: api.cancel }));
vi.mock("@unfour/ui", () => {
  const t = (key: string) => key;
  return { useFeedbackErrorHandler: () => api.error, useI18n: () => ({ t }) };
});

const target = { sessionId: "ssh-session", workspaceId: "workspace" };
const idle: SshZmodemTransfer = {
  ...target, generation: "pty-a", transferId: "", status: "idle", canDrop: true,
  fileName: null, transferredBytes: 0, totalBytes: 0, fileIndex: 0, fileCount: 0, skippedFiles: 0, errorCode: null,
};
const offered: SshZmodemTransfer = { ...idle, status: "offered", transferId: "offer" };
const localPaths = ["C:/home/one", "C:/home/two"];
type Listener = Parameters<ReturnType<typeof getCurrentWebview>["onDragDropEvent"]>[0];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  api.listen.mockResolvedValue(() => undefined);
  api.scale.mockResolvedValue(2);
  api.get.mockResolvedValue(idle);
  api.start.mockResolvedValue({ ...offered, status: "transferring" });
  api.cancel.mockResolvedValue({ ...offered, status: "cancelled" });
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

function mount() {
  const el = document.createElement("div");
  el.tabIndex = 0;
  document.body.appendChild(el);
  el.focus();
  el.getBoundingClientRect = () => new DOMRect(5, 5, 10, 10);
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: vi.fn(() => el) });
  const history = new TerminalCommandHistoryController();
  history.observeOutput("dev@host:~$ ");
  const buffer = { active: { type: "normal" } };
  const props = { ...target, writable: true, visible: true, host: { current: el }, history: { current: history }, pendingInput: { current: 0 },
    terminal: { current: { buffer } as Terminal } };
  const view = renderHook(useTerminalZmodem, { initialProps: props });
  function nativeDrop() {
    const listener: Listener = api.listen.mock.lastCall![0];
    return listener({ id: 1, event: "tauri://drag-drop", payload: { type: "drop", paths: localPaths, position: new PhysicalPosition(20, 20) } });
  }
  return { ...view, props, history, buffer, nativeDrop };
}

it("starts one batch from an idle shell under the native drop using its original generation", async () => {
  const v = mount();
  await act(async () => {});
  await act(async () => { await v.nativeDrop(); });
  expect(api.start).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: null, generation: "pty-a", localPaths });
  expect(v.result.current.inputBlocked).toBe(true);
});

it("requires a backend-ready empty shell, a normal buffer, and an unobscured target", async () => {
  const v = mount();
  await act(async () => {});
  v.history.accept("ls");
  await act(async () => { await v.nativeDrop(); });
  expect(v.result.current.hover).toBe("unavailable");
  v.history.accept("\r");
  await act(async () => { await v.nativeDrop(); });
  v.history.observeOutput("dev@host:~$ ");
  v.buffer.active.type = "alternate";
  await act(async () => { await v.nativeDrop(); });
  v.buffer.active.type = "normal";
  vi.mocked(document.elementFromPoint).mockReturnValue(document.body);
  await act(async () => { await v.nativeDrop(); });
  vi.mocked(document.elementFromPoint).mockReturnValue(v.props.host.current);
  v.rerender({ ...v.props, writable: false });
  await act(async () => { await v.nativeDrop(); });
  expect(api.start).not.toHaveBeenCalled();
});

it("discards a native drop when its target disappears during hit testing", async () => {
  const v = mount();
  await act(async () => {});
  let finish!: (scale: number) => void;
  api.scale.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const pending = v.nativeDrop();
  v.rerender({ ...v.props, sessionId: "another-session" });
  await act(async () => { finish(2); await pending; });
  expect(api.start).not.toHaveBeenCalled();
});

it("waits for queued keystrokes even when a local edit already cleared the line", async () => {
  const v = mount();
  await act(async () => {});
  v.props.pendingInput.current = 2;
  v.history.accept("ls\x15");
  expect(v.history.atEmptyShellPrompt()).toBe(true);
  await act(async () => { await v.nativeDrop(); });
  expect(api.start).not.toHaveBeenCalled();
  v.props.pendingInput.current = 0;
  await act(async () => { await v.nativeDrop(); });
  expect(api.start).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: null, generation: "pty-a", localPaths });
});

it("a native leave after the committed drop cannot discard its paths", async () => {
  const v = mount();
  await act(async () => {});
  let finish!: (scale: number) => void;
  api.scale.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const pending = v.nativeDrop();
  const listener: Listener = api.listen.mock.lastCall![0];
  await act(async () => {
    await listener({ id: 2, event: "tauri://drag-leave", payload: { type: "leave" } });
    finish(2);
    await pending;
  });
  expect(api.start).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: null, generation: "pty-a", localPaths });
});

it("only the locally submitted rz opens the picker automatically, once, after an offer", async () => {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  api.open.mockResolvedValue(null);
  const v = mount();
  await act(async () => {});
  v.result.current.recordSubmission(["rz"]);
  api.get.mockResolvedValue(offered);
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(api.open).toHaveBeenCalledExactlyOnceWith({ directory: false, multiple: true });
  expect(api.start).not.toHaveBeenCalled();
  // Dismissing the picker leaves the same offer available for a drop.
  await act(async () => { await v.nativeDrop(); });
  expect(api.start).toHaveBeenCalledExactlyOnceWith({ ...target, generation: "pty-a", transferId: "offer", localPaths });
});

it("does not auto-open for an unsolicited offer or retarget a picker after changing tabs", async () => {
  api.get.mockResolvedValue(offered);
  let finish!: (paths: string[]) => void;
  api.open.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const v = mount();
  await act(async () => {});
  expect(api.open).not.toHaveBeenCalled();
  act(() => v.result.current.pick());
  v.rerender({ ...v.props, visible: false });
  v.rerender(v.props);
  await act(async () => { finish(localPaths); });
  expect(api.start).not.toHaveBeenCalled();
});

it.each([
  { writable: true, canDrop: false },
  { writable: false, canDrop: true },
])("disables file selection and drop for a busy offer ($writable, $canDrop)", async ({ writable, canDrop }) => {
  api.get.mockResolvedValue({ ...offered, canDrop });
  const v = mount();
  v.rerender({ ...v.props, writable });
  await act(async () => {});
  act(() => v.result.current.pick());
  await act(async () => { await v.nativeDrop(); });
  expect(v.result.current.canPick).toBe(false);
  expect(v.result.current.hover).toBe("unavailable");
  expect(api.open).not.toHaveBeenCalled();
  expect(api.start).not.toHaveBeenCalled();
});

it("rechecks the local PTY lease when the native picker returns", async () => {
  api.get.mockResolvedValue(offered);
  let finish!: (paths: string[]) => void;
  api.open.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const v = mount();
  await act(async () => {});
  act(() => v.result.current.pick());
  v.rerender({ ...v.props, writable: false });
  await act(async () => { finish(localPaths); });
  expect(api.start).not.toHaveBeenCalled();
});

it("cancels the exact offer and releases terminal input after confirmation", async () => {
  api.get.mockResolvedValue(offered);
  const v = mount();
  await act(async () => {});
  expect(v.result.current.inputBlocked).toBe(true);
  await act(async () => { v.result.current.cancel(); });
  expect(api.cancel).toHaveBeenCalledExactlyOnceWith({ ...target, transferId: "offer" });
  expect(v.result.current.inputBlocked).toBe(false);
});
