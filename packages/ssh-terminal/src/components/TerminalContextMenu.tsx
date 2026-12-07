import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ClipboardPaste, Copy, Monitor, Scan, Search, TextSelect } from "lucide-react";
import type { Terminal as XTerm } from "@xterm/xterm";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  useFeedbackErrorHandler,
  useI18n,
  usePlatform,
} from "@unfour/ui";
import { readTerminalClipboard } from "../model/terminal-clipboard";
import { terminalSearchSeed } from "../hooks/useTerminalSearch";
import { visibleTerminalText } from "../model/terminal-viewport";

export function TerminalContextMenu({
  canPaste,
  children,
  onFind,
  pasteTarget,
  terminalRef,
}: {
  canPaste: boolean;
  children: ReactNode;
  onFind: (seed: string) => void;
  pasteTarget: string | null;
  terminalRef: RefObject<XTerm | null>;
}) {
  const [hasSelection, setHasSelection] = useState(false);
  const [searchSeed, setSearchSeed] = useState("");
  const findAfterClose = useRef<string | null>(null);
  const menuEpoch = useRef(0);
  const [clipboardPending, setClipboardPending] = useState(false);
  const clipboardPendingRef = useRef(false);
  const targetEpochRef = useRef(0);
  const handleError = useFeedbackErrorHandler();
  const { t } = useI18n();
  const platform = usePlatform();
  const copyShortcut = platform === "macos" ? "⌘C" : "Ctrl+Shift+C";
  const pasteShortcut = platform === "macos" ? "⌘V" : "Ctrl+V";
  const canWrite = typeof navigator.clipboard?.writeText === "function";
  const canRead = typeof navigator.clipboard?.readText === "function";

  useLayoutEffect(() => {
    // A permission prompt may outlive this tab, session, or writable state.
    // Never deliver its result to the target that happens to be current later.
    targetEpochRef.current += 1;
    return () => { targetEpochRef.current += 1; };
  }, [canPaste, pasteTarget]);

  function copyText(text: string) {
    if (!canWrite || clipboardPendingRef.current) {
      return;
    }
    clipboardPendingRef.current = true;
    setClipboardPending(true);
    const terminal = terminalRef.current;
    const epoch = targetEpochRef.current;
    void navigator.clipboard
      .writeText(text)
      .catch((error) => handleError(error, { key: "feedback.ssh.clipboardWriteFailed" }))
      .finally(() => finishClipboardAction(terminal, epoch));
  }

  function copySelection() {
    const selection = terminalRef.current?.getSelection();
    if (selection) copyText(selection);
  }

  function pasteSelection() {
    if (menuEpoch.current !== targetEpochRef.current) return;
    const selection = terminalRef.current?.getSelection() ?? "";
    if (!canPaste || !selection) {
      return;
    }
    terminalRef.current?.paste(selection);
  }

  function pasteClipboard() {
    if (menuEpoch.current !== targetEpochRef.current || !canPaste || !pasteTarget || !canRead || clipboardPendingRef.current) {
      return;
    }
    const terminal = terminalRef.current;
    const epoch = targetEpochRef.current;
    const isCurrent = () => terminal !== null && terminalRef.current === terminal && targetEpochRef.current === epoch;
    clipboardPendingRef.current = true;
    setClipboardPending(true);
    void readTerminalClipboard(navigator.clipboard, isCurrent, () => restoreClipboardFocus(terminal))
      .then((text) => {
        if (text && isCurrent()) {
          terminal?.paste(text);
        }
      })
      .catch((error) => {
        if (isCurrent()) handleError(error, { key: "feedback.ssh.clipboardReadFailed" });
      })
      .finally(() => finishClipboardAction(terminal, epoch));
  }

  function finishClipboardAction(terminal: XTerm | null, epoch: number) {
    clipboardPendingRef.current = false;
    setClipboardPending(false);
    if (targetEpochRef.current === epoch && terminalRef.current === terminal && document.hasFocus()) {
      restoreClipboardFocus(terminal);
    }
  }

  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) {
          menuEpoch.current = targetEpochRef.current;
          findAfterClose.current = null;
          const selection = terminalRef.current?.getSelection() ?? "";
          setHasSelection(Boolean(selection));
          setSearchSeed(terminalSearchSeed(selection));
        }
      }}
    >
      <ContextMenuTrigger asChild>
        <div
          className="h-full w-full p-4"
          onClick={() => terminalRef.current?.focus()}
          onKeyDownCapture={(event) => {
            // Cmd+C uses xterm's native copy event on macOS.
            if (platform !== "macos" && event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey &&
                event.key.toLowerCase() === "c" && canWrite && terminalRef.current?.hasSelection()) {
              event.preventDefault();
              event.stopPropagation();
              copySelection();
            }
          }}
        >
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (menuEpoch.current !== targetEpochRef.current) return;
        if (findAfterClose.current !== null) {
          onFind(findAfterClose.current);
          findAfterClose.current = null;
          return;
        }
        // The permission popup owns focus until the clipboard operation settles.
        if (!clipboardPendingRef.current) terminalRef.current?.focus();
      }}>
        <ContextMenuItem
          disabled={!hasSelection || !canWrite || clipboardPending}
          onSelect={() => { if (menuEpoch.current === targetEpochRef.current) copySelection(); }}
          shortcut={copyShortcut}
        >
          <Copy size={13} />{t("ssh.actions.copySelection")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!canPaste || !canRead || clipboardPending}
          onSelect={pasteClipboard}
          shortcut={pasteShortcut}
        >
          <ClipboardPaste size={13} />{t("ssh.actions.pasteClipboard")}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!canPaste || !hasSelection}
          onSelect={pasteSelection}
        >
          <TextSelect size={13} />{t("ssh.actions.pasteSelection")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => { findAfterClose.current = searchSeed; }}
          shortcut={platform === "macos" ? "⌘F" : "Ctrl+F"}>
          <Search size={13} />{t(searchSeed ? "ssh.actions.findSelection" : "ssh.actions.find")}
        </ContextMenuItem>
        <ContextMenuItem disabled={!canWrite || clipboardPending} onSelect={() => {
          if (menuEpoch.current === targetEpochRef.current && terminalRef.current) copyText(visibleTerminalText(terminalRef.current));
        }}>
          <Monitor size={13} />{t("ssh.actions.copyScreen")}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => { if (menuEpoch.current === targetEpochRef.current) terminalRef.current?.selectAll(); }}>
          <Scan size={13} />{t("ssh.actions.selectAll")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function restoreClipboardFocus(terminal: XTerm | null) {
  // A later interaction (including opening Find) owns focus while a clipboard
  // permission prompt is outstanding.
  if (document.activeElement === document.body || terminal?.element?.contains(document.activeElement)) {
    terminal?.focus();
  }
}
