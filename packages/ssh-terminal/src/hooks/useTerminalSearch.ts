import { useCallback, useEffect, useId, useRef, type RefObject } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import type { Terminal } from "@xterm/xterm";
import { useTerminalStore } from "../model/terminal-state";

export function terminalSearchSeed(selection: string) {
  return selection.length <= 256 && !/[\r\n\u2028\u2029]/u.test(selection) ? selection : "";
}

function isFindShortcut(event: KeyboardEvent) {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
    !event.isComposing && event.key.toLowerCase() === "f";
}

export function useTerminalSearch({
  active, visible, sessionId, paneRef, terminalRef, searchAddonRef,
}: {
  active: boolean;
  visible: boolean;
  sessionId?: string;
  paneRef: RefObject<HTMLDivElement | null>;
  terminalRef: RefObject<Terminal | null>;
  searchAddonRef: RefObject<SearchAddon | null>;
}) {
  const id = useId();
  const target = `${id}:${sessionId}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const open = useTerminalStore((s) => s.searchPaneId === target);
  const setQuery = useTerminalStore((s) => s.setSearchQuery);
  const setTarget = useTerminalStore((s) => s.setSearchPaneId);

  const openSearch = useCallback((seed: string) => {
    if (!visible || !sessionId) return;
    if (seed) {
      setQuery(seed);
      searchAddonRef.current?.findNext(seed);
    }
    setTarget(target);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [searchAddonRef, sessionId, setQuery, setTarget, target, visible]);

  function closeSearch() {
    searchAddonRef.current?.clearDecorations();
    setTarget(null);
    terminalRef.current?.focus();
  }

  useEffect(() => {
    if (!visible || !sessionId) return;
    function onFind(event: KeyboardEvent) {
      if (event.defaultPrevented || !isFindShortcut(event)) return;
      const element = event.target instanceof Element ? event.target : null;
      if (element?.closest('[role="menu"], [role="dialog"]')) return;
      const pane = element?.closest(".ssh-terminal-pane");
      // From the SSH sidebar, fall back to the visible primary or temporary pane.
      if (pane ? pane !== paneRef.current : !active) return;
      event.preventDefault();
      event.stopPropagation();
      openSearch(terminalSearchSeed(terminalRef.current?.getSelection() ?? ""));
    }
    // Capture before xterm translates Ctrl+F into PTY input.
    window.addEventListener("keydown", onFind, true);
    return () => window.removeEventListener("keydown", onFind, true);
  }, [active, openSearch, paneRef, sessionId, terminalRef, visible]);

  return { open, inputRef, openSearch, closeSearch };
}
