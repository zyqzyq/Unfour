import { useMemo, useState } from "react";
import Editor from "@monaco-editor/react";
import { Wand2 } from "lucide-react";
import type { KeyValue } from "@unfour/command-client";
import { Button, Select, cn, configureEditorThemes, documentWordOptions, highlightCursorWord, useI18n, useTheme } from "@unfour/ui";
import type { MultipartPart, RequestBodyMode, RequestRawBodyType } from "../model/types";
import { PaneScroll } from "./api-tab-layout";
import { KeyValueEditor } from "./KeyValueEditor";
import { MultipartFormEditor } from "./MultipartFormEditor";

export function RequestBodyEditor({
  body,
  bodyMode,
  multipartParts,
  onMultipartPartsChange,
  formBody,
  onBodyChange,
  onBodyModeChange,
  onFormBodyChange,
  onRawBodyTypeChange,
  rawBodyType,
}: {
  body: string;
  bodyMode: RequestBodyMode;
  multipartParts: MultipartPart[];
  onMultipartPartsChange: (parts: MultipartPart[]) => void;
  formBody: KeyValue[];
  onBodyChange: (value: string) => void;
  onBodyModeChange: (value: RequestBodyMode) => void;
  onFormBodyChange: (items: KeyValue[]) => void;
  onRawBodyTypeChange: (value: RequestRawBodyType) => void;
  rawBodyType: RequestRawBodyType;
}) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const [formatError, setFormatError] = useState<string | null>(null);
  const jsonError = useMemo(() =>
    bodyMode === "raw" && rawBodyType === "json" && body.trim()
      ? getJsonError(body)
      : null, [body, bodyMode, rawBodyType]);

  function formatJson() {
    try {
      onBodyChange(JSON.stringify(JSON.parse(body), null, 2));
      setFormatError(null);
    } catch (error) {
      setFormatError(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-[44px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-3 py-1.5">
        <SegmentedControl<RequestBodyMode>
          items={[
            { id: "none", label: t("api.bodyEditor.none") },
            { id: "raw", label: "raw" },
            { id: "form", label: "x-www-form-urlencoded" },
            { id: "multipart", label: t("api.multipart.mode") },
          ]}
          onChange={onBodyModeChange}
          value={bodyMode}
        />
        {bodyMode === "raw" && (
          <div className="flex items-center gap-2">
            <Select
              aria-label={t("api.bodyEditor.rawType")}
              className="h-[var(--u-size-button-compact)] w-auto"
              onChange={(event) =>
                onRawBodyTypeChange(event.target.value as RequestRawBodyType)
              }
              value={rawBodyType}
            >
              <option value="json">JSON</option>
              <option value="text">{t("api.multipart.text")}</option>
            </Select>
            {rawBodyType === "json" && (
              <Button onClick={formatJson} size="sm" type="button" variant="outline">
                <Wand2 size={13} />
                {t("api.bodyEditor.formatJson")}
              </Button>
            )}
          </div>
        )}
      </div>
      {(jsonError || formatError) && (
        <div className="shrink-0 border-b border-[var(--u-color-border)] px-3 py-1 text-[12px] text-[var(--u-color-danger)]">
          {t("api.bodyEditor.jsonError", { error: formatError ?? jsonError ?? "" })}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-hidden">
        {bodyMode === "none" && (
          <div className="flex h-full items-center justify-center text-[13px] text-[var(--u-color-text-muted)]">
            {t("api.bodyEditor.empty")}
          </div>
        )}
        {bodyMode === "raw" && (
          <Editor
            beforeMount={configureEditorThemes}
            onMount={highlightCursorWord}
            defaultLanguage={rawBodyType === "json" ? "json" : "plaintext"}
            onChange={(value) => {
              setFormatError(null);
              onBodyChange(value ?? "");
            }}
            options={{
              ...documentWordOptions,
              fontSize: 13,
              padding: { top: 12, bottom: 12 },
              lineNumbersMinChars: 3,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              wordWrap: "on",
            }}
            theme={theme === "dark" ? "unfour-dark" : "unfour-light"}
            value={body}
          />
        )}
        {bodyMode === "multipart" && <PaneScroll><MultipartFormEditor parts={multipartParts} onChange={onMultipartPartsChange} /></PaneScroll>}
        {bodyMode === "form" && (
          <PaneScroll>
            <KeyValueEditor
              items={formBody}
              onChange={onFormBodyChange}
              showTitle={false}
              title={t("api.keyValue.formFields")}
            />
          </PaneScroll>
        )}
      </div>
    </div>
  );
}

function SegmentedControl<T extends string>({
  items,
  onChange,
  value,
}: {
  items: Array<{ id: T; label: string }>;
  onChange: (value: T) => void;
  value: T;
}) {
  return (
    <div className="flex max-w-full gap-0.5 overflow-x-auto rounded-[var(--u-radius-md)] border border-[var(--u-color-border)] bg-[var(--u-color-bg)] p-0.5">
      {items.map((item) => (
        <button
          aria-pressed={value === item.id}
          className={cn(
            "h-[var(--u-size-button-compact)] shrink-0 rounded-[var(--u-radius-sm)] px-2 text-[12px] focus-visible:outline-2 focus-visible:outline-[var(--u-color-focus)]",
            value === item.id
              ? "bg-[var(--u-color-canvas)] font-medium text-[var(--u-color-primary)] shadow-[var(--u-shadow-sm)]"
              : "bg-[var(--u-color-bg)] text-[var(--u-color-text-muted)] hover:bg-[var(--u-color-surface-hover)] hover:text-[var(--u-color-text)]",
          )}
          key={item.id}
          onClick={() => onChange(item.id)}
          type="button"
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function getJsonError(value: string): string | null {
  try {
    JSON.parse(value);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
