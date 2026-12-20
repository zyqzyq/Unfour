import { useState } from "react";
import Editor, { type BeforeMount, type OnMount } from "@monaco-editor/react";
import { configureEditorThemes, cn, useEditorDocument, useI18n, useTheme } from "@unfour/ui";

// Only the attached script should be synchronized. Retained undo models
// must never become global symbols in a different request's JS program.
const configureScriptEditor: BeforeMount = (monaco) => {
  configureEditorThemes(monaco);
  const defaults = monaco.typescript.javascriptDefaults;
  const diagnostics = defaults.getDiagnosticsOptions();
  if (!diagnostics.onlyVisible) defaults.setDiagnosticsOptions({ ...diagnostics, onlyVisible: true });
};

const mountScript: OnMount = (editor, monaco) => {
  editor.onDidDispose(() => {
    // Monaco 0.55 keeps JS mirrors indefinitely. A defaults change releases
    // the worker after detach, including when no other script is opened.
    const defaults = monaco.typescript.javascriptDefaults;
    defaults.setDiagnosticsOptions(defaults.getDiagnosticsOptions());
  });
};

type ScriptKind = "pre" | "post";

export function RequestScriptEditors({
  onPostResponseChange,
  onPreRequestChange,
  postResponseScript,
  preRequestScript,
}: {
  onPostResponseChange: (value: string) => void;
  onPreRequestChange: (value: string) => void;
  postResponseScript: string;
  preRequestScript: string;
}) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const [active, setActive] = useState<ScriptKind>("pre");
  const value = active === "pre" ? preRequestScript : postResponseScript;
  const model = useEditorDocument(active, value, configureScriptEditor, { mount: mountScript });
  const onChange = active === "pre" ? onPreRequestChange : onPostResponseChange;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--u-color-bg)]">
      <div className="flex min-h-[42px] shrink-0 flex-wrap items-center gap-1 border-b border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-3 py-1.5">
        {(["pre", "post"] as const).map((kind) => (
          <button
            aria-pressed={active === kind}
            className={cn(
              "h-7 shrink-0 rounded-[var(--u-radius-md)] px-2 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--u-color-focus)]",
              active === kind
                ? "bg-[var(--u-color-primary-soft)] font-medium text-[var(--u-color-primary)]"
                : "text-[var(--u-color-text-muted)] hover:bg-[var(--u-color-surface-hover)] hover:text-[var(--u-color-text)]",
            )}
            key={kind}
            onClick={() => setActive(kind)}
            type="button"
          >
            {kind === "pre"
              ? t("api.scripts.preRequest")
              : t("api.scripts.postResponse")}
          </button>
        ))}
        <span className="ml-auto truncate text-[length:var(--u-font-size-caption)] text-[var(--u-color-text-muted)]">
          {active === "pre"
            ? t("api.scripts.preHint")
            : t("api.scripts.postHint")}
        </span>
      </div>
      {!value && (
        <div className="shrink-0 border-b border-[var(--u-color-border)] bg-[var(--u-color-surface-subtle)] px-3 py-1 font-mono text-[length:var(--u-font-size-caption)] text-[var(--u-color-text-muted)]">
          {active === "pre"
            ? t("api.scripts.preExample")
            : t("api.scripts.postExample")}
        </div>
      )}
      <div className="min-h-0 flex-1 bg-[var(--u-color-canvas)]">
        <Editor
          key={model.path ?? active}
          {...model}
          language="javascript"
          onChange={(next) => onChange(next ?? "")}
          options={{
            automaticLayout: true,
            fontSize: 13,
            padding: { top: 12, bottom: 12 },
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            tabSize: 2,
            ...model.options,
            wordWrap: "on",
          }}
          theme={theme === "dark" ? "unfour-dark" : "unfour-light"}
          value={value}
        />
      </div>
    </div>
  );
}
