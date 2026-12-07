import type { RefObject } from "react";
import type { SearchAddon } from "@xterm/addon-search";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { IconButton, Input, useI18n } from "@unfour/ui";
import { useTerminalStore } from "../model/terminal-state";

export function TerminalSearchBar({ inputRef, onClose, addon }: {
  inputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  addon: RefObject<SearchAddon | null>;
}) {
  const { t } = useI18n();
  const query = useTerminalStore((s) => s.searchQuery);
  const setQuery = useTerminalStore((s) => s.setSearchQuery);
  const findPrevious = () => addon.current?.findPrevious(query);
  const findNext = () => addon.current?.findNext(query);
  return (
    <div className="absolute right-3 top-3 z-10 flex h-8 max-w-[calc(100%-24px)] items-center gap-1 rounded-[var(--u-radius-md)] border border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-1 shadow-sm">
      <Input
        aria-label={t("ssh.actions.searchOutput")}
        autoFocus
        className="h-6 w-52 min-w-0 border-transparent bg-transparent px-1"
        ref={inputRef}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          const value = event.target.value;
          setQuery(value);
          if (value) addon.current?.findNext(value);
          else addon.current?.clearDecorations();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && query) {
            event.preventDefault();
            if (event.shiftKey) findPrevious();
            else findNext();
          }
        }}
        placeholder={t("ssh.actions.searchOutput")}
        value={query}
      />
      <IconButton disabled={!query} label={t("ssh.actions.previousMatch")} onClick={findPrevious} size="compact">
        <ChevronUp size={13} />
      </IconButton>
      <IconButton disabled={!query} label={t("ssh.actions.nextMatch")} onClick={findNext} size="compact">
        <ChevronDown size={13} />
      </IconButton>
      <IconButton label={t("ssh.actions.closeSearch")} onClick={onClose} size="compact">
        <X size={13} />
      </IconButton>
    </div>
  );
}
