// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useTerminalStore } from "../model/terminal-state";
import { clipboardWriteMock, session, resetTerminalMocks, terminalState } from "./terminal-pane-test-harness";
import { SearchAddon } from "@xterm/addon-search";
import { TerminalPane } from "./TerminalPane";

beforeEach(() => {
  resetTerminalMocks();
  useTerminalStore.setState({ searchPaneId: null, searchQuery: "" });
});

it("hands menu focus to the prefilled search, finds immediately, and returns Escape to xterm", async () => {
  render(<TerminalPane active session={session} events={[]} />);
  const addon = vi.mocked(SearchAddon).mock.results.at(-1)!.value;
  terminalState.selection = "连接失败";
  fireEvent.contextMenu(terminalState.inputElement!);
  fireEvent.click(screen.getByRole("menuitem", { name: /ssh.actions.findSelection/ }));
  const search = await screen.findByRole("textbox", { name: "ssh.actions.searchOutput" });
  await waitFor(() => expect(search).toHaveFocus());
  expect(search).toHaveValue("连接失败");
  expect(addon.findNext).toHaveBeenCalledExactlyOnceWith("连接失败");
  fireEvent.keyDown(search, { key: "Enter" });
  fireEvent.keyDown(search, { key: "Enter", shiftKey: true });
  expect(addon.findNext).toHaveBeenCalledTimes(2);
  expect(addon.findPrevious).toHaveBeenCalledExactlyOnceWith("连接失败");
  fireEvent.keyDown(search, { key: "Escape" });
  expect(terminalState.inputElement).toHaveFocus();
  expect(search).not.toBeInTheDocument();
});

it.each(["", "first\r\nsecond", "x".repeat(257)])("uses ordinary find for an ineligible selection", async (selection) => {
  render(<TerminalPane active session={session} events={[]} />);
  terminalState.selection = selection;
  fireEvent.contextMenu(terminalState.inputElement!);
  fireEvent.click(screen.getByText("ssh.actions.find", { exact: true }));
  const search = await screen.findByRole("textbox", { name: "ssh.actions.searchOutput" });
  expect(search).toHaveFocus();
  expect(search).toHaveValue("");
  const addon = vi.mocked(SearchAddon).mock.results.at(-1)!.value;
  expect(addon.findNext).not.toHaveBeenCalled();
});

it("keeps a later Cmd+F focused when an earlier clipboard write settles", async () => {
  let finishWrite!: () => void;
  clipboardWriteMock.mockImplementation(() => new Promise<void>((resolve) => { finishWrite = resolve; }));
  render(<TerminalPane active session={session} events={[]} />);
  terminalState.selection = "error";
  fireEvent.contextMenu(terminalState.inputElement!);
  fireEvent.click(screen.getByText("ssh.actions.copySelection"));
  await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  fireEvent.keyDown(terminalState.inputElement!, { key: "f", metaKey: true });
  const search = await screen.findByRole("textbox", { name: "ssh.actions.searchOutput" });
  expect(search).toHaveValue("error");
  await act(async () => finishWrite());
  expect(search).toHaveFocus();
});

it("invalidates A's screen-copy menu when a newly connected B becomes active", () => {
  const view = render(<TerminalPane active session={session} events={[]} />);
  fireEvent.contextMenu(terminalState.inputElement!);
  const copy = screen.getByText("ssh.actions.copyScreen");
  view.rerender(<TerminalPane active session={{ ...session, sessionId: "connected-b" }} events={[]} />);
  fireEvent.click(copy);
  expect(clipboardWriteMock).not.toHaveBeenCalled();
});
