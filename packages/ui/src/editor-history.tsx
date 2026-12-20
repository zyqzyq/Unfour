import { useEffect, useMemo, useState, type ReactNode } from "react";
import { EditorHistory, type Models } from "./use-editor-document";

function release(models: Models, open?: ReadonlySet<string>) {
  for (const [key, doc] of models) {
    if (open?.has(doc.owner)) continue;
    doc.dispose();
    models.delete(key);
  }
}

/** The host owns the list of open documents, including background tabs.
 * Only visited editors allocate a model. Never persist models or their history. */
export function EditorHistoryScope({ children, open, owner }: {
  children: ReactNode;
  open: ReadonlySet<string>;
  owner?: string;
}) {
  const [models] = useState<Models>(() => new Map());
  useEffect(() => () => release(models), [models]);
  useEffect(() => release(models, open), [models, open]);
  const context = useMemo(() => ({ models, owner }), [models, owner]);
  return <EditorHistory.Provider value={context}>{children}</EditorHistory.Provider>;
}
