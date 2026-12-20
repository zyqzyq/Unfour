import { createContext, useContext, useMemo } from "react";
import type { BeforeMount } from "@monaco-editor/react";

type EditorDocument = {
  owner: string;
  path: string;
  dispose: () => void;
};
export type Models = Map<string, EditorDocument>;

export const EditorHistory = createContext<{ models: Models; owner?: string } | null>(null);

/** Keep Monaco's native undo/redo stack, without sharing its global view-state
 * cache or putting user text, resource names or workspace IDs in model URIs. */
export function useEditorDocument(field: string, value: string, configure: BeforeMount, documentId?: string) {
  const scope = useContext(EditorHistory);
  const owner = documentId ?? scope?.owner;
  const models = scope?.models;
  const key = JSON.stringify([owner, field]);
  const path = useMemo(() => models && owner
    ? models.get(key)?.path ?? `inmemory://unfour/${crypto.randomUUID()}`
    : undefined, [key, models, owner]);
  const beforeMount: BeforeMount = (monaco) => {
    configure(monaco);
    if (!models || !path || !owner) return;
    const uri = monaco.Uri.parse(path);
    const model = monaco.editor.getModel(uri);
    // The underlying document may have been replaced while no editor was attached.
    if (model && model.getValue() !== value) model.dispose();
    models.set(key, { owner, path, dispose: () => monaco.editor.getModel(uri)?.dispose() });
  };
  // Monaco 0.55 rejects pending word highlights on fast teardown. Keep
  // selection highlighting, but avoid the cursor-driven cross-model worker.
  const options = { occurrencesHighlight: "off", wordBasedSuggestions: "currentDocument" } as const;
  return { path, beforeMount, keepCurrentModel: Boolean(path), saveViewState: false, options };
}
