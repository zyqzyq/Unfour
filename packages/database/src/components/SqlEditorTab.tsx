import Editor, { type OnMount } from "@monaco-editor/react";
import { AlignLeft, Eraser, History, Info, MoreHorizontal, Play, Save, Star, StopCircle, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { DatabaseConnection, DatabaseSchema, SavedSql, SavedSqlInput } from "@unfour/command-client";
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  Input,
  Select,
  Toolbar,
  ToolbarGroup,
  useI18n,
  useTheme,
} from "@unfour/ui";
import { useSavedSql } from "../hooks/useSavedSql";
import { identifierLabel, quoteDbIdentifier } from "../model/database-identifiers";
import {
  SQL_RESULT_ROW_LIMIT_DEFAULT,
  SQL_RESULT_ROW_LIMIT_OPTIONS,
  isSqlResultRowLimitOption,
  sqlResultRowLimit,
} from "../model/result-row-limit";
import type { RunSqlOptions } from "../model/types";
import { formatSql } from "../result-utils";
import { formatDatabaseError } from "../result-utils";
import { configureSqlEditorThemes } from "./sql-editor-theme";

type MonacoEditor = Parameters<OnMount>[0];

// Minimal structural types for the Monaco completion callback. The full
// `monaco-editor` types are not resolvable from this package, so we annotate
// only the members the provider actually reads.
type CompletionPosition = { lineNumber: number; column: number };
type CompletionModel = {
  getWordUntilPosition(position: CompletionPosition): { startColumn: number; endColumn: number };
};

export function SqlEditorTab({
  active,
  catalogOptions,
  connections,
  executePending,
  running,
  onChangeQueryContext,
  onClearSql,
  onOpenSavedSql,
  onRun,
  onSelectConnection,
  onShowHistory,
  onSqlChange,
  onSqlSaved,
  onStop,
  pendingConfirmation,
  onResultRowLimitChange,
  queryCatalog,
  querySchema,
  queryTabId,
  schema,
  schemaOptions,
  resultRowLimit,
  selectedConnectionId,
  sql,
  workspaceId,
}: {
  active: boolean;
  catalogOptions: string[];
  connections: DatabaseConnection[];
  executePending: boolean;
  running: boolean;
  onChangeQueryContext: (patch: { catalog?: string | null; schema?: string | null }) => void;
  onClearSql: () => void;
  onOpenSavedSql: (item: SavedSql) => void;
  onRun: (options?: string | RunSqlOptions) => void;
  onSelectConnection: (connectionId: string) => void;
  onShowHistory: () => void;
  onSqlChange: (sql: string) => void;
  onSqlSaved: (sql: string) => void;
  onStop: () => void;
  pendingConfirmation: boolean;
  onResultRowLimitChange?: (limit: number) => void;
  queryCatalog: string | null;
  querySchema: string | null;
  queryTabId: string;
  schema?: DatabaseSchema;
  schemaOptions: string[];
  resultRowLimit?: number;
  selectedConnectionId: string | null;
  sql: string;
  workspaceId: string;
}) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const onRunRef = useRef(onRun);
  const editorRef = useRef<MonacoEditor | null>(null);
  const completionDisposable = useRef<{ dispose: () => void } | null>(null);
  const selectedConnection = connections.find((connection) => connection.id === selectedConnectionId);
  const driver = selectedConnection?.driver ?? "sqlite";
  const completionContext = useRef({ schema, driver });
  const selectedResultRowLimit = sqlResultRowLimit(resultRowLimit);
  // The in-flight batch already captured its limit. Changing this control
  // during confirmation or execution cannot affect that request.
  const rowLimitLocked = executePending || pendingConfirmation;
  const savedSql = useSavedSql(workspaceId, { active });
  // Review can activate a different query without unmounting Monaco. Keep the
  // name, preview and write together until the originating tab is active again.
  const [saveDraft, setSaveDraft] = useState<{ tabId: string; input: SavedSqlInput } | null>(null);
  const saveInput = active && saveDraft?.tabId === queryTabId && saveDraft.input.workspaceId === workspaceId
    ? saveDraft.input : null;
  const submitting = useRef(false);
  const [savedDialogOpen, setSavedDialogOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<SavedSql | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const selectionDisposable = useRef<{ dispose: () => void } | null>(null);

  useEffect(() => {
    onRunRef.current = onRun;
  }, [onRun]);

  useEffect(() => {
    completionContext.current = { schema, driver };
  }, [schema, driver]);

  useEffect(
    () => () => {
      completionDisposable.current?.dispose();
      selectionDisposable.current?.dispose();
    },
    [],
  );

  useEffect(() => {
    if (!active) return;
    const frame = window.requestAnimationFrame(() => editorRef.current?.layout());
    return () => window.cancelAnimationFrame(frame);
  }, [active]);

  const confirmPendingRun = () => {
    onRunRef.current({ resume: true });
  };

  // Run All always executes the full editor script. Pending confirmation is a
  // separate action: shortcuts and Run buttons must not resume the stored batch.
  const runAllFromEditor = () => {
    if (executePending || pendingConfirmation || !sql.trim()) {
      return;
    }
    onRunRef.current({ mode: "all" });
  };

  // Run Selected executes only the highlighted text. No selection, current
  // statement, or full-script fallback. Do not treat this as confirmation.
  const runSelectedFromEditor = () => {
    if (executePending || pendingConfirmation) {
      return;
    }
    const selected = editorSelectionSql(editorRef.current);
    if (!selected.trim()) {
      return;
    }
    onRunRef.current({ sql: selected });
  };

  // Explain keeps current-statement / selection semantics and must not become Run All.
  const explainFromEditor = () => {
    const editor = editorRef.current;
    const selected = editorSelectionSql(editor);
    onRunRef.current({
      mode: "current",
      explain: true,
      sql: selected.trim() ? selected : undefined,
      cursorOffset: editorCursorOffset(editor),
    });
  };

  const formatEditor = () => {
    if (!sql.trim()) {
      return;
    }
    onSqlChange(formatSql(sql));
  };

  const openSaveDialog = () => {
    if (!active || submitting.current) return;
    setSaveDraft({
      tabId: queryTabId,
      input: {
        workspaceId, connectionId: selectedConnectionId, catalog: queryCatalog, schema: querySchema, sql,
        name: defaultSavedSqlName(sql, t("database.saved.defaultName")),
      },
    });
  };

  const submitSavedSql = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!saveInput?.name.trim() || !saveInput.sql.trim() || submitting.current) return;
    submitting.current = true;
    try {
      await savedSql.save({ ...saveInput, name: saveInput.name.trim() });
    } catch {
      return;
    } finally {
      submitting.current = false;
    }
    onSqlSaved(saveInput.sql);
    setSaveDraft(null);
  };

  const loadSavedSql = (item: SavedSql) => {
    onOpenSavedSql(item);
    setSavedDialogOpen(false);
  };

  const deleteSavedSql = (item: SavedSql) => {
    setPendingDelete(item);
  };

  const editorActionsRef = useRef({ runAllFromEditor, runSelectedFromEditor });
  useEffect(() => {
    editorActionsRef.current = { runAllFromEditor, runSelectedFromEditor };
  });

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => editorActionsRef.current.runAllFromEditor());
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter,
      () => editorActionsRef.current.runSelectedFromEditor(),
    );
    selectionDisposable.current?.dispose();
    const syncSelection = () => setHasSelection(Boolean(editorSelectionSql(editor).trim()));
    selectionDisposable.current = editor.onDidChangeCursorSelection(syncSelection);
    syncSelection();

    completionDisposable.current?.dispose();
    const provider = {
      provideCompletionItems(model: CompletionModel, position: CompletionPosition) {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const { schema, driver } = completionContext.current;
        const tables = schema?.tables ?? [];
        const suggestions: Array<{
          label: string;
          kind: number;
          insertText: string;
          detail?: string;
          range: typeof range;
        }> = [];
        const seenColumns = new Set<string>();
        for (const table of tables) {
          suggestions.push({
            label: identifierLabel(table.name),
            kind: monaco.languages.CompletionItemKind.Struct,
            insertText: quoteDbIdentifier(driver, table.name),
            detail: [table.catalog, table.schema, table.kind].filter((part): part is string => !!part).map(identifierLabel).join(" · "),
            range,
          });
          for (const column of table.columns) {
            if (seenColumns.has(column.name)) {
              continue;
            }
            seenColumns.add(column.name);
            suggestions.push({
              label: identifierLabel(column.name),
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: quoteDbIdentifier(driver, column.name),
              detail: column.dataType,
              range,
            });
          }
        }
        return { suggestions };
      },
    };
    completionDisposable.current = monaco.languages.registerCompletionItemProvider("sql", provider);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Toolbar className="h-auto min-h-11 flex-wrap gap-y-2 px-3 py-2">
        <ToolbarGroup className="flex-wrap gap-1.5">
          {running ? (
            <Button onClick={onStop} size="sm" type="button">
              <StopCircle size={13} />
              {t("database.actions.stopSql")}
            </Button>
          ) : pendingConfirmation ? (
            <>
              <Button disabled={executePending} onClick={confirmPendingRun} size="sm" type="button">
                <Play size={13} />
                {t("database.actions.confirmRun")}
              </Button>
              <Button disabled={executePending} onClick={() => onRunRef.current({ cancelConfirmation: true })} size="sm" type="button" variant="outline">
                {t("common.confirm.cancel")}
              </Button>
            </>
          ) : (
            <>
              <Button
                disabled={executePending || !selectedConnectionId || !sql.trim()}
                onClick={runAllFromEditor}
                size="sm"
                type="button"
              >
                <Play size={13} />
                {t("database.actions.runAll")}
              </Button>
              <Button
                disabled={executePending || !selectedConnectionId || !sql.trim() || !hasSelection}
                onClick={runSelectedFromEditor}
                size="sm"
                type="button"
                variant="outline"
              >
                <Play size={13} />
                {t("database.actions.runSelected")}
              </Button>
            </>
          )}
          <Button
            disabled={!selectedConnectionId || !sql.trim() || executePending}
            onClick={explainFromEditor}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Info size={13} />
            {t("database.actions.explain")}
          </Button>
          <Button disabled={!sql.trim()} onClick={formatEditor} size="sm" type="button" variant="ghost">
            <AlignLeft size={13} />
            {t("database.actions.format")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton disabled={running} label={t("database.actions.moreActions")}>
                <MoreHorizontal size={13} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={onShowHistory}>
                <History size={13} />
                {t("database.actions.history")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!sql.trim() || savedSql.savePending} onSelect={openSaveDialog}>
                <Save size={13} />
                {savedSql.savePending ? t("database.saved.saving") : t("database.actions.saveSql")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setSavedDialogOpen(true)}>
                <Star size={13} />
                {t("database.actions.savedSql")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!sql.trim() || executePending} onSelect={onClearSql}>
                <Eraser size={13} />
                {t("database.actions.clearSql")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </ToolbarGroup>
      </Toolbar>
      <Toolbar className="h-auto min-h-10 flex-wrap gap-y-2 bg-[var(--u-color-surface)] px-3 py-2">
        <ToolbarGroup className="w-full min-w-0 flex-wrap gap-2">
          <Select
            aria-label={t("database.result.rowLimitAria")}
            className="h-7 w-[120px] text-[12px]"
            disabled={rowLimitLocked}
            onChange={(event) => {
              if (rowLimitLocked) {
                return;
              }
              const next = Number(event.target.value);
              if (isSqlResultRowLimitOption(next)) {
                onResultRowLimitChange?.(next);
              }
            }}
            options={SQL_RESULT_ROW_LIMIT_OPTIONS.map((count) => ({
              label: t("database.result.rowLimitOption", { count }),
              value: String(count),
            }))}
            value={String(isSqlResultRowLimitOption(selectedResultRowLimit) ? selectedResultRowLimit : SQL_RESULT_ROW_LIMIT_DEFAULT)}
          />
          <Select
            aria-label={t("database.editor.connectionAria")}
            className="h-7 w-[180px] text-[12px]"
            onChange={(event) => onSelectConnection(event.target.value)}
            options={connections.map((connection) => ({ label: connection.name, value: connection.id }))}
            value={selectedConnectionId ?? ""}
          >
            {!selectedConnectionId && <option value="">{t("database.connection.select")}</option>}
            {!connections.length && <option value="">{t("database.connection.none")}</option>}
          </Select>
          {(catalogOptions.length > 0 || queryCatalog) && (
            <Select
              aria-label={t("database.editor.catalogAria")}
              className="h-7 w-[140px] text-[12px]"
              onChange={(event) => onChangeQueryContext({ catalog: event.target.value || null })}
              options={[
                { label: t("database.editor.catalogDefault"), value: "" },
                ...[...new Set([...catalogOptions, ...(queryCatalog ? [queryCatalog] : [])])].map((catalog) => ({ label: identifierLabel(catalog), value: catalog })),
              ]}
              value={queryCatalog ?? ""}
            />
          )}
          {(schemaOptions.length > 0 || querySchema) && (
            <Select
              aria-label={t("database.editor.schemaAria")}
              className="h-7 w-[140px] text-[12px]"
              onChange={(event) => onChangeQueryContext({ schema: event.target.value || null })}
              options={[{ label: t("database.editor.schemaDefault"), value: "" }, ...[...new Set([...schemaOptions, ...(querySchema ? [querySchema] : [])])].map((schema) => ({ label: identifierLabel(schema), value: schema }))]}
              value={querySchema ?? ""}
            />
          )}
          <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--u-color-text-muted)]">
            {selectedConnection ? connectionContext(selectedConnection, queryCatalog) : t("database.editor.noConnectionSelected")}
          </span>
        </ToolbarGroup>
      </Toolbar>
      {connections.length === 0 ? (
        <EmptyState className="m-2 min-h-0 flex-1">{t("database.editor.empty")}</EmptyState>
      ) : (
        // Monaco defaults to height:100%, which only resolves against a parent
        // with a definite height. Give it a flex-sized box so the editor fills
        // its split pane instead of collapsing to zero height.
        <div className="min-h-0 flex-1 bg-[var(--u-color-canvas)]">
          <Editor
            beforeMount={configureSqlEditorThemes}
            defaultLanguage="sql"
            height="100%"
            onChange={(value) => onSqlChange(value ?? "")}
            onMount={handleMount}
            options={{
              fontSize: 13,
              lineHeight: 21,
              minimap: { enabled: false },
              padding: { top: 14, bottom: 14 },
              scrollBeyondLastLine: false,
              wordWrap: "on",
            }}
            theme={`unfour-${theme}`}
            value={sql}
          />
        </div>
      )}
      {saveInput && <Dialog onOpenChange={(open) => !open && !submitting.current && setSaveDraft(null)} open>
        <DialogContent title={t("database.saved.saveTitle")}>
          <DialogHeader>
            <DialogTitle>{t("database.saved.saveTitle")}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submitSavedSql}>
            <DialogBody className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[length:var(--u-font-size-caption)] font-medium uppercase text-[var(--u-color-text-muted)]">
                  {t("database.saved.name")}
                </span>
                <Input
                  autoFocus
                  disabled={savedSql.savePending}
                  onChange={(event) => setSaveDraft({ tabId: queryTabId, input: { ...saveInput, name: event.target.value } })}
                  placeholder={t("database.saved.namePlaceholder")}
                  value={saveInput.name}
                />
              </label>
              <div className="rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] bg-[var(--u-color-surface-subtle)] p-2">
                <div className="mb-1 truncate text-[length:var(--u-font-size-caption)] text-[var(--u-color-text-muted)]">
                  {saveInput.connectionId
                    ? t("database.saved.connectionScope", { name: savedSqlConnectionLabel(saveInput, connections, t("database.saved.allConnections"), t("database.saved.missingConnection")) })
                    : t("database.saved.allConnections")}
                </div>
                <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] text-[var(--u-color-text-muted)]">
                  {saveInput.sql.trim()}
                </pre>
              </div>
              {savedSql.error ? (
                <ErrorState className="min-h-[48px]">{formatDatabaseError(savedSql.error)}</ErrorState>
              ) : null}
            </DialogBody>
            <DialogFooter>
              <Button disabled={savedSql.savePending} onClick={() => !submitting.current && setSaveDraft(null)} size="sm" type="button" variant="ghost">
                {t("common.confirm.cancel")}
              </Button>
              <Button disabled={!saveInput.name.trim() || !saveInput.sql.trim() || savedSql.savePending} size="sm" type="submit">
                <Save size={13} />
                {savedSql.savePending ? t("database.saved.saving") : t("common.actions.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>}
      <Dialog onOpenChange={setSavedDialogOpen} open={active && savedDialogOpen}>
        <DialogContent className="w-[min(680px,calc(100vw-32px))]" title={t("database.saved.listTitle")}>
          <DialogHeader>
            <DialogTitle>{t("database.saved.listTitle")}</DialogTitle>
          </DialogHeader>
          <DialogBody className="p-0">
            {savedSql.isLoading ? (
              <div className="p-3 text-[12px] text-[var(--u-color-text-muted)]">
                {t("common.state.loading")}
              </div>
            ) : savedSql.saved.length ? (
              <div className="max-h-[420px] overflow-auto">
                {savedSql.saved.map((item) => (
                  <div
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-[var(--u-color-border)] px-2 py-1.5 last:border-b-0 hover:bg-[var(--u-color-surface-hover)]"
                    key={item.id}
                  >
                    <button
                      className="min-w-0 cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--u-color-focus)_32%,transparent)]"
                      onClick={() => loadSavedSql(item)}
                      title={item.sql}
                      type="button"
                    >
                      <span className="block truncate text-[12px] font-semibold text-[var(--u-color-text)]">
                        {item.name}
                      </span>
                      <span className="block truncate text-[length:var(--u-font-size-caption)] text-[var(--u-color-text-muted)]">
                        {savedSqlConnectionLabel(item, connections, t("database.saved.allConnections"), t("database.saved.missingConnection"))}
                        {" · "}
                        {formatSavedSqlTime(item.updatedAt)}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[12px] text-[var(--u-color-text-muted)]">
                        {oneLineSql(item.sql)}
                      </span>
                    </button>
                    <IconButton
                      disabled={savedSql.removePending}
                      label={t("database.saved.deleteLabel", { name: item.name })}
                      onClick={() => deleteSavedSql(item)}
                      size="compact"
                    >
                      <Trash2 size={13} />
                    </IconButton>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState className="m-2 min-h-[120px]">{t("database.saved.empty")}</EmptyState>
            )}
            {savedSql.error ? (
              <ErrorState className="m-2 min-h-[48px]">{formatDatabaseError(savedSql.error)}</ErrorState>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => setSavedDialogOpen(false)} size="sm" type="button" variant="ghost">
              {t("common.confirm.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        confirmLabel={t("common.actions.delete")}
        description={
          pendingDelete ? t("database.tree.deleteSavedSqlBody", { name: pendingDelete.name }) : ""
        }
        onConfirm={() => {
          if (pendingDelete) {
            void savedSql.remove(pendingDelete.id);
          }
          setPendingDelete(null);
        }}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        open={active && pendingDelete !== null}
        pending={savedSql.removePending}
        title={t("database.tree.deleteSavedSqlTitle")}
      />
    </div>
  );
}

function editorSelectionSql(editor: MonacoEditor | null) {
  const model = editor?.getModel();
  const selection = editor?.getSelection();
  return selection && model ? model.getValueInRange(selection) : "";
}

function editorCursorOffset(editor: MonacoEditor | null) {
  const model = editor?.getModel();
  const position = editor?.getPosition();
  return model && position ? model.getOffsetAt(position) : 0;
}

function connectionContext(connection: DatabaseConnection, catalog: string | null) {
  const database = catalog ?? connection.database;
  return `${connection.driver} / ${database ? identifierLabel(database) : connection.sqlitePath ?? "default"}`;
}

function defaultSavedSqlName(sql: string, fallback: string) {
  const firstLine = oneLineSql(sql).replace(/;$/, "");
  if (!firstLine) {
    return fallback;
  }
  return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
}

function oneLineSql(sql: string) {
  return sql.trim().replace(/\s+/g, " ");
}

function savedSqlConnectionLabel(
  item: SavedSqlInput,
  connections: DatabaseConnection[],
  allConnections: string,
  missingConnection: string,
) {
  if (!item.connectionId) {
    return allConnections;
  }
  const name = connections.find((connection) => connection.id === item.connectionId)?.name ?? missingConnection;
  return [name, item.catalog && identifierLabel(item.catalog), item.schema && identifierLabel(item.schema)].filter(Boolean).join(" / ");
}

function formatSavedSqlTime(value: string) {
  return new Date(value).toLocaleString([], {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
  });
}
