import type { OnMount } from "@monaco-editor/react";

// Monaco 0.55's built-in word highlighter rejects its pending debounce on
// teardown and keeps a global query across editors. Use the same theme and
// whole-word rules, with a timer and decorations owned only by this editor.
export const documentWordOptions = {
  occurrencesHighlight: "off",
  wordBasedSuggestions: "currentDocument",
} as const;

export const highlightCursorWord: OnMount = (editor, monaco) => {
  const marks = editor.createDecorationsCollection();
  let timer: number | undefined;
  function clear() {
    window.clearTimeout(timer);
    marks.clear();
  }
  function schedule() {
    clear();
    if (!editor.hasTextFocus()) return;
    timer = window.setTimeout(() => {
      const model = editor.getModel();
      const selection = editor.getSelection();
      if (!model || !selection?.isEmpty() || !editor.hasTextFocus()) return;
      const word = model.getWordAtPosition(selection.getPosition())?.word;
      if (!word) return;
      const separators = editor.getOption(monaco.editor.EditorOption.wordSeparators);
      const matches = model.findMatches(word, false, false, true, separators, false, 1000);
      marks.set(matches.map(({ range }) => ({ range, options: { className: "wordHighlightText" } })));
    }, 200);
  }
  editor.onDidChangeCursorSelection(schedule);
  editor.onDidFocusEditorText(schedule);
  editor.onDidBlurEditorText(clear);
  editor.onDidDispose(() => window.clearTimeout(timer));
};
