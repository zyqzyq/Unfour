import type { SavedSqlInput } from "@unfour/command-client";
import { useDatabaseTabStore } from "../model/database-tab-state";
import { formatDatabaseError } from "../result-utils";

// The editor is reused by many tabs and remounts on workspace changes.
// Keep the dialog and its write with the query, including while it is hidden.
export function useSqlSaveDialog(workspaceId: string, tabId: string) {
  const selectDraft = (state: ReturnType<typeof useDatabaseTabStore.getState>) => {
    const tab = state.byWorkspace[workspaceId]?.tabs.find((entry) => entry.id === tabId);
    return tab?.kind === "query" ? tab.saveDraft : undefined;
  };
  const draft = useDatabaseTabStore(selectDraft);
  const update = useDatabaseTabStore((state) => state.updateQueryTab);
  function open(input: SavedSqlInput) {
    update(workspaceId, tabId, (tab) => tab.saveDraft ? {} : { saveDraft: { input, initialName: input.name } });
  }
  function rename(name: string) {
    if (!draft || draft.pending) return;
    update(workspaceId, tabId, { saveDraft: { ...draft, input: { ...draft.input, name }, error: undefined } });
  }
  function close() {
    if (!selectDraft(useDatabaseTabStore.getState())?.pending) update(workspaceId, tabId, { saveDraft: undefined });
  }
  async function submit(save: (input: SavedSqlInput) => Promise<unknown>) {
    if (!draft || draft.pending || draft !== selectDraft(useDatabaseTabStore.getState())) return;
    const { input } = draft;
    if (!input.name.trim() || !input.sql.trim()) return;
    const writing = { ...draft, pending: true, error: undefined };
    update(workspaceId, tabId, { saveDraft: writing });
    try {
      await save({ ...input, name: input.name.trim() });
      update(workspaceId, tabId, (tab) => tab.saveDraft === writing
        ? { sqlBaseline: input.sql, saveDraft: undefined } : {});
    } catch (error) {
      update(workspaceId, tabId, (tab) => tab.saveDraft === writing
        ? { saveDraft: { ...draft, error: formatDatabaseError(error) } } : {});
    }
  }
  return { draft, open, rename, close, submit };
}
