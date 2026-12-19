import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { registerSshTerminalChannel, type SshTerminalDataPayload } from "./ssh";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
vi.mock("./invoke", () => ({ isTauriRuntime: () => true }));

it("keeps one IPC sink and hands off events even before an earlier registration resolves", async () => {
  let ready!: () => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise<void>((resolve) => { ready = resolve; }));
  const listener = vi.fn();
  const first = registerSshTerminalChannel(listener);
  const second = registerSshTerminalChannel(listener);
  const { channel } = vi.mocked(invoke).mock.calls[0][1] as { channel: { onmessage: (data: SshTerminalDataPayload) => void } };
  const closed = { workspaceId: "one", sessionId: "session", data: "", status: "disconnected" } as const;
  ready();
  (await first)();
  channel.onmessage(closed);
  expect(listener).toHaveBeenCalledExactlyOnceWith(closed);
  const current = vi.fn();
  const third = registerSshTerminalChannel(current);
  (await second)();
  channel.onmessage(closed);
  (await third)();
  channel.onmessage(closed);
  expect(current).toHaveBeenCalledExactlyOnceWith(closed);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("ssh_register_terminal_channel", { channel });
});
