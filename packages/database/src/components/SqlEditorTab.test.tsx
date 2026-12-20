// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DatabaseConnection } from "@unfour/command-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDatabaseTabStore, useDatabaseTabStore } from "../model/database-tab-state";
import { SqlEditorTab } from "./SqlEditorTab";

const editorState = {
  commands: [] as Array<{ handler: () => void; keybinding: number }>,
  cursorOffset: 0,
  notifySelection: () => undefined as void,
  selection: "",
  completions: (_foreign = false) => [] as Array<{ label: string; insertText: string }>,
};

vi.mock("@monaco-editor/react", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    default: function MockEditor({
      onChange,
      onMount,
      value,
    }: {
      onChange?: (value: string | undefined) => void;
      onMount?: (editor: unknown, monaco: unknown) => void;
      value?: string;
    }) {
      const onMountRef = useRef(onMount);
      onMountRef.current = onMount;
      useEffect(() => {
        const model = {
          getOffsetAt: () => editorState.cursorOffset,
          getValueInRange: () => editorState.selection,
          getWordUntilPosition: () => ({ startColumn: 1, endColumn: 1 }),
        };
        const disposal: (() => void)[] = [];
        const editor = {
          addAction({ keybindings, run }: { keybindings: number[]; run: () => void }) {
            const command = { handler: run, keybinding: keybindings[0] };
            editorState.commands.push(command);
            return { dispose: () => { editorState.commands = editorState.commands.filter((item) => item !== command); } };
          },
          onDidDispose: (listener: () => void) => disposal.push(listener),
          createDecorationsCollection: () => ({ clear: vi.fn(), set: vi.fn() }),
          hasTextFocus: () => false,
          onDidFocusEditorText: vi.fn(),
          onDidBlurEditorText: vi.fn(),
          getModel: () => model,
          getPosition: () => ({ column: 1, lineNumber: 1 }),
          getSelection: () => ({ endColumn: 1, endLineNumber: 1, startLineNumber: 1, startColumn: 1 }),
          layout: vi.fn(),
          onDidChangeCursorSelection(listener: () => void) {
            editorState.notifySelection = listener;
            listener();
            return { dispose: vi.fn() };
          },
        };
        const monaco = {
          KeyCode: { Enter: 4 },
          KeyMod: { CtrlCmd: 1, Shift: 2 },
          editor: { setTheme: vi.fn() },
          languages: {
            CompletionItemKind: { Field: 2, Struct: 1 },
            registerCompletionItemProvider: (_language: string, provider: {
              provideCompletionItems: (model: object, position: object) => { suggestions: ReturnType<typeof editorState.completions> };
            }) => {
              editorState.completions = (foreign = false) => provider.provideCompletionItems(
                foreign ? { ...model } : model, { lineNumber: 1, column: 1 },
              ).suggestions;
              return { dispose: () => { editorState.completions = () => []; } };
            },
          },
        };
        onMountRef.current?.(editor, monaco);
        return () => disposal.forEach((listener) => listener());
      }, []);
      return (
        <textarea
          aria-label="sql editor"
          onChange={(event) => onChange?.(event.target.value)}
          value={value}
        />
      );
    },
  };
});

vi.mock("./sql-editor-theme", () => ({
  configureSqlEditorThemes: vi.fn(),
}));

const savedSqlState = {
  error: null as unknown,
  isLoading: false,
  remove: vi.fn(),
  removePending: false,
  save: vi.fn(),
  saved: [] as Array<{
    connectionId: string | null;
    createdAt: string;
    id: string;
    name: string;
    sql: string;
    updatedAt: string;
    workspaceId: string;
  }>,
  savePending: false,
};

vi.mock("../hooks/useSavedSql", () => ({
  useSavedSql: () => savedSqlState,
}));

afterEach(cleanup);
beforeEach(() => {
  resetDatabaseTabStore();
  editorState.commands = [];
  editorState.cursorOffset = 12;
  editorState.notifySelection = () => undefined;
  editorState.selection = "";
  savedSqlState.error = null;
  savedSqlState.isLoading = false;
  savedSqlState.remove = vi.fn().mockResolvedValue([]);
  savedSqlState.removePending = false;
  savedSqlState.save = vi.fn().mockResolvedValue({ id: "sql-1" });
  savedSqlState.saved = [];
  savedSqlState.savePending = false;
});

const connection: DatabaseConnection = {
  createdAt: "2026-01-01T00:00:00.000Z",
  credentialRef: null,
  database: null,
  deletedAt: null,
  driver: "sqlite",
  host: null,
  id: "conn-1",
  name: "Local SQLite",
  port: null,
  readOnly: false,
  remoteId: null,
  revision: 1,
  sqlitePath: "D:\\data\\app.sqlite",
  sslMode: null,
  syncStatus: "local",
  updatedAt: "2026-01-01T00:00:00.000Z",
  username: null,
  workspaceId: "ws-1",
};

const MULTI_SQL = "SELECT 1;\nDELETE FROM t;\nSELECT 2;";
const SELECTED_SQL = "DELETE FROM t;";

function renderEditor(props: Partial<Parameters<typeof SqlEditorTab>[0]> = {}) {
  const onOpenSavedSql = vi.fn();
  const onRun = vi.fn();
  const onSqlChange = vi.fn();
  const onStop = vi.fn();
  const view = render(
    <SqlEditorTab
      active
      queryTabId="database-query-1"
      catalogOptions={[]}
      connections={[connection]}
      executePending={false}
      running={false}
      onChangeQueryContext={vi.fn()}
      onClearSql={vi.fn()}
      onOpenSavedSql={onOpenSavedSql}
      onRun={onRun}
      onSelectConnection={vi.fn()}
      onShowHistory={vi.fn()}
      onSqlChange={onSqlChange}
      onStop={onStop}
      pendingConfirmation={false}
      queryCatalog={null}
      querySchema={null}
      schemaOptions={[]}
      selectedConnectionId="conn-1"
      sql={MULTI_SQL}
      workspaceId="ws-1"
      {...props}
    />,
  );
  return { ...view, onOpenSavedSql, onRun, onSqlChange, onStop };
}

const savedSnippet = {
  connectionId: "conn-1",
  createdAt: "2026-01-01T00:00:00.000Z",
  id: "sql-1",
  name: "List users",
  sql: "SELECT * FROM users;",
  updatedAt: "2026-01-01T00:00:00.000Z",
  workspaceId: "ws-1",
};

function setSelection(sql: string) {
  editorState.selection = sql;
  act(() => editorState.notifySelection());
}

describe("SQL editor run actions", () => {
  it("changes the result row limit without rewriting SQL", () => {
    const onResultRowLimitChange = vi.fn();
    renderEditor({ onResultRowLimitChange, resultRowLimit: 100 });
    expect(screen.getByLabelText("Result row limit")).toHaveValue("100");
    fireEvent.change(screen.getByLabelText("Result row limit"), { target: { value: "500" } });
    expect(onResultRowLimitChange).toHaveBeenCalledWith(500);
    expect(screen.getByLabelText("sql editor")).toHaveValue(MULTI_SQL);
  });

  it("disables the row limit selector while a write confirmation is pending", () => {
    const onResultRowLimitChange = vi.fn();
    const { onRun } = renderEditor({
      onResultRowLimitChange,
      pendingConfirmation: true,
      resultRowLimit: 100,
    });
    const limit = screen.getByLabelText("Result row limit");
    expect(limit).toBeDisabled();
    expect(limit).toHaveValue("100");
    fireEvent.change(limit, { target: { value: "1000" } });
    expect(onResultRowLimitChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm run" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun).toHaveBeenCalledWith({ resume: true });
  });

  it("disables the row limit selector while SQL execution is in progress", () => {
    const onResultRowLimitChange = vi.fn();
    renderEditor({ executePending: true, onResultRowLimitChange, resultRowLimit: 500 });
    const limit = screen.getByLabelText("Result row limit");
    expect(limit).toBeDisabled();
    expect(limit).toHaveValue("500");
    fireEvent.change(limit, { target: { value: "100" } });
    expect(onResultRowLimitChange).not.toHaveBeenCalled();
  });

  it("runs the full editor SQL on Run All without cursor or selection", () => {
    const { onRun } = renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Run All" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun).toHaveBeenCalledWith({ mode: "all" });
  });

  it("runs only the selection on Run Selected", () => {
    const { onRun } = renderEditor();
    setSelection(SELECTED_SQL);
    fireEvent.click(screen.getByRole("button", { name: "Run Selected" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun).toHaveBeenCalledWith({ sql: SELECTED_SQL });
  });

  it("disables Run Selected without a selection and does not send a request", () => {
    const { onRun } = renderEditor();
    const runSelected = screen.getByRole("button", { name: "Run Selected" });
    expect(runSelected).toBeDisabled();
    fireEvent.click(runSelected);
    expect(onRun).not.toHaveBeenCalled();
  });

  it("still runs the full editor SQL on Run All when a selection exists", () => {
    const { onRun } = renderEditor();
    setSelection(SELECTED_SQL);
    fireEvent.click(screen.getByRole("button", { name: "Run All" }));
    expect(onRun).toHaveBeenCalledWith({ mode: "all" });
  });

  it("disables both run buttons when SQL is empty", () => {
    renderEditor({ sql: "   " });
    expect(screen.getByRole("button", { name: "Run All" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run Selected" })).toBeDisabled();
  });

  it("replaces both run buttons with Stop while execution is in progress", () => {
    const { onRun, onStop } = renderEditor({ executePending: true, running: true });
    expect(screen.queryByRole("button", { name: "Run All" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run Selected" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop SQL execution" }));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onRun).not.toHaveBeenCalled();
  });

  it("does not offer to stop or start a script when a different tab owns the running job", () => {
    const { onRun } = renderEditor({ executePending: true, running: false });
    expect(screen.queryByRole("button", { name: "Stop SQL execution" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run All" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "More actions" })).toBeEnabled();
    act(() => editorState.commands.forEach(({ handler }) => handler()));
    expect(onRun).not.toHaveBeenCalled();
  });

  it("resumes the stored batch from Confirm without rereading editor state", () => {
    const { onRun } = renderEditor({ pendingConfirmation: true });
    setSelection(SELECTED_SQL);
    fireEvent.click(screen.getByRole("button", { name: "Confirm run" }));
    expect(onRun).toHaveBeenCalledWith({ resume: true });
    expect(screen.queryByRole("button", { name: "Run All" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run Current" })).not.toBeInTheDocument();
  });

  it("does not confirm a pending dangerous run from editor shortcuts or Run buttons", () => {
    const { onRun } = renderEditor({ pendingConfirmation: true });
    setSelection(SELECTED_SQL);

    expect(screen.queryByRole("button", { name: "Run All" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run Selected" })).not.toBeInTheDocument();

    const ctrlEnter = editorState.commands.find((command) => command.keybinding === 5);
    const ctrlShiftEnter = editorState.commands.find((command) => command.keybinding === 7);
    expect(ctrlEnter).toBeDefined();
    expect(ctrlShiftEnter).toBeDefined();

    act(() => {
      ctrlEnter?.handler();
      ctrlShiftEnter?.handler();
    });

    expect(onRun).not.toHaveBeenCalled();
  });

  it("confirms only the stored pending SQL from the dedicated confirm action", () => {
    const { onRun } = renderEditor({
      pendingConfirmation: true,
      sql: "DELETE FROM t; -- edited after the first run",
    });
    setSelection("SELECT 99;");

    act(() => {
      editorState.commands.find((command) => command.keybinding === 5)?.handler();
      editorState.commands.find((command) => command.keybinding === 7)?.handler();
    });
    expect(onRun).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm run" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(onRun).toHaveBeenCalledWith({ resume: true });
    expect(onRun).not.toHaveBeenCalledWith({ mode: "all" });
    expect(onRun).not.toHaveBeenCalledWith({ sql: "SELECT 99;" });
  });

  it("keeps Explain on current-statement / selection semantics", () => {
    const { onRun } = renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Explain" }));
    expect(onRun).toHaveBeenCalledWith({
      cursorOffset: 12,
      explain: true,
      mode: "current",
      sql: undefined,
    });
    onRun.mockClear();
    setSelection(SELECTED_SQL);
    fireEvent.click(screen.getByRole("button", { name: "Explain" }));
    expect(onRun).toHaveBeenCalledWith({
      cursorOffset: 12,
      explain: true,
      mode: "current",
      sql: SELECTED_SQL,
    });
  });

  it("does not keep a Run Current dropdown", () => {
    renderEditor();
    expect(screen.queryByRole("button", { name: "Run Current" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Run options")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run All" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run Selected" })).toBeInTheDocument();
  });
});

describe("SQL editor saved SQL", () => {
  it("opens a saved snippet from the list dialog through onOpenSavedSql", async () => {
    savedSqlState.saved = [savedSnippet];
    const { onOpenSavedSql, onSqlChange } = renderEditor();

    fireEvent.pointerDown(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Saved/ }));
    fireEvent.click(await screen.findByTitle("SELECT * FROM users;"));

    expect(onOpenSavedSql).toHaveBeenCalledWith(savedSnippet);
    expect(onSqlChange).not.toHaveBeenCalled();
  });

  it("asks before deleting saved SQL and keeps it when cancelled", async () => {
    savedSqlState.saved = [savedSnippet];
    renderEditor();

    fireEvent.pointerDown(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Saved/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete saved SQL List users" }));

    expect(screen.getByRole("dialog", { name: "Delete saved query?" })).toHaveTextContent(
      'Delete saved query "List users"? This cannot be undone.',
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(savedSqlState.remove).not.toHaveBeenCalled();
  });

  it("deletes saved SQL only after confirmation", async () => {
    savedSqlState.saved = [savedSnippet];
    renderEditor();

    fireEvent.pointerDown(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Saved/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete saved SQL List users" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(savedSqlState.remove).toHaveBeenCalledWith("sql-1"));
  });

  it("updates the current tab baseline after a successful save", async () => {
    renderEditor({ sql: "SELECT 1;", queryCatalog: "analytics", querySchema: "audit" });

    fireEvent.pointerDown(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Save SQL" }));
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);

    await waitFor(() => expect(savedSqlState.save).toHaveBeenCalled());
    expect(savedSqlState.save).toHaveBeenCalledWith(expect.objectContaining({ connectionId: "conn-1", catalog: "analytics", schema: "audit" }));
    expect(useDatabaseTabStore.getState().byWorkspace["ws-1"].tabs[0]).toMatchObject({ sqlBaseline: "SELECT 1;", saveDraft: undefined });
  });

  it("does not mark the tab saved when saving SQL fails", async () => {
    savedSqlState.save = vi.fn().mockRejectedValue(new Error("disk full"));
    renderEditor({ sql: "SELECT 1;" });

    fireEvent.pointerDown(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Save SQL" }));
    fireEvent.submit(screen.getByRole("button", { name: "Save" }).closest("form")!);

    await waitFor(() => expect(savedSqlState.save).toHaveBeenCalled());
    expect(useDatabaseTabStore.getState().byWorkspace["ws-1"].tabs[0]).toMatchObject({ sqlBaseline: "", saveDraft: { error: "disk full" } });
  });
});


it("displays a restored context even before catalog/schema discovery completes", () => {
  renderEditor({ queryCatalog: "analytics", querySchema: "audit", catalogOptions: ["app"], schemaOptions: ["public"] });
  expect(screen.getByRole("combobox", { name: "Query database" })).toHaveValue("analytics");
  expect(screen.getByRole("combobox", { name: "Query schema" })).toHaveValue("audit");
});
it("preserves quoted names in query context and completion text", () => {
  const { unmount } = renderEditor({ queryCatalog: " app", querySchema: " audit ", catalogOptions: ["app"], schemaOptions: ["audit"],
    schema: { connectionId: "conn-1", tables: [{ name: " tasks ", kind: "table",
      columns: [{ name: 'a"b', dataType: "TEXT", nullable: false, primaryKey: false }] }] },
  });
  expect(screen.getByRole("combobox", { name: "Query database" })).toHaveValue(" app");
  expect(screen.getByRole("combobox", { name: "Query schema" })).toHaveValue(" audit ");
  expect(screen.getByRole("option", { name: '" audit "' })).toBeInTheDocument();
  expect(editorState.completions().map((item) => item.insertText)).toEqual(['" tasks "', '"a""b"']);
  expect(editorState.completions(true)).toEqual([]);
  expect(editorState.commands).toHaveLength(2);
  unmount();
  expect(editorState.commands).toEqual([]);
  expect(editorState.completions()).toEqual([]);
});
it("shows default search path instead of displaying an unselected first schema", () => {
  renderEditor({ queryCatalog: "app", querySchema: null, catalogOptions: ["app"], schemaOptions: ["public", "audit"] });
  expect(screen.getByRole("combobox", { name: "Query schema" })).toHaveValue("");
  expect(screen.getByRole("option", { name: "Server default search path" })).toBeInTheDocument();
});
