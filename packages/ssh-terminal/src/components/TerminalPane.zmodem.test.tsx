// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetTerminalMocks, sendInputMock, session, terminalState } from "./terminal-pane-test-harness";
import { getSshZmodemState, type SshZmodemTransfer } from "@unfour/command-client";
import { TerminalPane } from "./TerminalPane";

const offered: SshZmodemTransfer = {
  workspaceId: session.workspaceId, sessionId: session.sessionId, transferId: "offer", generation: "g",
  status: "offered", canDrop: true, fileName: null, transferredBytes: 0, totalBytes: 0, fileIndex: 0,
  fileCount: 0, skippedFiles: 0, errorCode: null,
};
beforeEach(() => {
  resetTerminalMocks();
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.mocked(getSshZmodemState).mockReset().mockResolvedValue(offered);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("read-only and hidden panes never handle an offer", () => {
  const view = render(<TerminalPane readOnly events={[]} session={session} />);
  view.rerender(<TerminalPane active={false} paintActive={false} events={[]} session={session} />);
  expect(getSshZmodemState).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "ssh.zmodem.pick" })).toBeNull();
});

it("pauses xterm input on an offer and releases it when the receiver returns to the shell", async () => {
  render(<TerminalPane active events={[]} session={session} />);
  await screen.findByRole("button", { name: "ssh.zmodem.pick" });
  act(() => terminalState.dataHandlers[0]("pasted input"));
  expect(sendInputMock).not.toHaveBeenCalled();
  act(() => terminalState.dataHandlers[0]("\x03"));
  await waitFor(() => expect(sendInputMock).toHaveBeenCalledExactlyOnceWith({ workspaceId: session.workspaceId, sessionId: session.sessionId, data: "\x03" }));
  vi.mocked(getSshZmodemState).mockResolvedValue({ ...offered, status: "cancelled" });
  await waitFor(() => expect(screen.queryByRole("button", { name: "ssh.zmodem.pick" })).toBeNull());
  act(() => terminalState.dataHandlers[0]("pwd\r"));
  await waitFor(() => expect(sendInputMock).toHaveBeenCalledWith({ workspaceId: session.workspaceId, sessionId: session.sessionId, data: "pwd\r" }));
});
