import { isSensitiveField } from "../model/sensitive-field";
import { Plus, Trash2 } from "lucide-react";
import { Button, Input, SecretInput, cn, useI18n } from "@unfour/ui";
import type { KeyValue } from "@unfour/command-client";
import { VariableInput } from "./VariableInput";

export function KeyValueEditor({
  items,
  onChange,
  showTitle = true,
  title,
  sensitiveKey,
  previewVariables = false,
}: {
  items: KeyValue[];
  onChange: (items: KeyValue[]) => void;
  showTitle?: boolean;
  title: string;
  sensitiveKey?: string;
  previewVariables?: boolean;
}) {
  const { t } = useI18n();

  function update(index: number, patch: Partial<KeyValue>) {
    if (index === items.length) {
      onChange([...items, { enabled: true, key: "", value: "", ...patch }]);
      return;
    }
    onChange(items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  }

  function remove(index: number) {
    onChange(items.filter((_, itemIndex) => itemIndex !== index));
  }

  const cellInputClass =
    "h-[36px] min-w-0 rounded-none border-0 bg-transparent px-1 font-mono text-[12px] shadow-none hover:border-0 focus:border-0 focus:bg-[var(--u-color-primary-soft)] focus:ring-0 focus-visible:outline-none disabled:bg-transparent disabled:text-[var(--u-color-text-soft)]";
  const rows = [...items, { key: "", value: "", enabled: true }];
  const duplicateKeys = findDuplicateKeys(items);

  return (
    <div className="space-y-2">
      <div className={cn("flex items-center", showTitle ? "justify-between" : "justify-end")}>
        {showTitle && (
          <span className="text-xs font-semibold uppercase text-[var(--u-color-text-muted)]">
            {title}
          </span>
        )}
        <Button
          onClick={() => onChange([...items, { key: "", value: "", enabled: true }])}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Plus size={13} />
          {t("api.keyValue.add")}
        </Button>
      </div>
      <div className="overflow-hidden rounded-[var(--u-radius-lg)] border border-[var(--u-color-border)] bg-[var(--u-color-canvas)]">
        <div className="grid min-h-[32px] grid-cols-[24px_minmax(70px,1fr)_minmax(70px,1fr)_28px] items-center gap-2 border-b border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--u-color-text-muted)]">
          <span />
          <span>{t("api.keyValue.key")}</span>
          <span>{t("api.keyValue.value")}</span>
          <span />
        </div>
        {rows.map((item, index) => {
          const preview = previewVariables && item.enabled && Boolean(item.key.trim());
          const sensitive = isSensitiveField(item.key) || Boolean(sensitiveKey?.trim() &&
            item.key.trim().toLowerCase() === sensitiveKey.trim().toLowerCase());
          const Field = previewVariables ? VariableInput : Input;
          const previewProps = previewVariables ? {
            previewEnabled: preview, fieldKey: item.key, sensitiveField: sensitive, sensitiveFieldKey: sensitiveKey,
          } : {};
          return (
            <div
              className="grid min-h-[38px] grid-cols-[24px_minmax(70px,1fr)_minmax(70px,1fr)_28px] items-center gap-2 border-b border-[var(--u-color-border)] px-2 transition-colors last:border-b-0 focus-within:bg-[var(--u-color-surface)] hover:bg-[var(--u-color-surface)]"
              key={`${title}-${index}`}
            >
              <input
                aria-label={t("variables.enabled")}
                checked={index === items.length ? false : item.enabled}
                className="u-checkbox u-checkbox-compact"
                onChange={(event) => update(index, { enabled: event.target.checked })}
                type="checkbox"
              />
              <Field {...previewProps}
                className={cellInputClass}
                onChange={(event) => update(index, { key: event.target.value })}
                placeholder={t("api.keyValue.key")}
                value={item.key}
              />
              {sensitive ? <SecretInput key={`${index}:${item.key}`}
                renderInput={previewVariables ? (props) => <VariableInput {...props} {...previewProps}
                  wrapperClassName="flex-1" value={item.value} /> : undefined}
                className={cellInputClass}
                onChange={(event) => update(index, { value: event.target.value })}
                placeholder={t("api.keyValue.value")}
                value={item.value}
              /> : <Field {...previewProps}
                className={cellInputClass}
                onChange={(event) => update(index, { value: event.target.value })}
                placeholder={t("api.keyValue.value")}
                value={item.value}
              />}
              <button
                aria-label={t("api.keyValue.deleteRow", { title })}
                className="grid h-7 w-7 place-items-center rounded-[var(--u-radius-sm)] text-[var(--u-color-text-soft)] hover:bg-[var(--u-color-surface-hover)] hover:text-[var(--u-color-danger)] disabled:pointer-events-none disabled:opacity-0"
                disabled={index === items.length}
                onClick={() => remove(index)}
                type="button"
              >
                <Trash2 size={13} />
              </button>
            </div>
          );
        })}
      </div>
      {duplicateKeys.length > 0 && (
        <div className="rounded-md bg-[var(--u-color-warning-soft)] px-2 py-1 text-[11px] text-[var(--u-color-warning-text)] ring-1 ring-inset ring-[var(--u-badge-warning-ring)]">
          {t("api.keyValue.duplicateKeys", { keys: duplicateKeys.join(", ") })}
        </div>
      )}
    </div>
  );
}

function findDuplicateKeys(items: KeyValue[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of items) {
    if (!item.enabled) {
      continue;
    }
    const key = item.key.trim();
    if (!key) {
      continue;
    }
    if (seen.has(key)) {
      duplicates.add(key);
    } else {
      seen.add(key);
    }
  }
  return [...duplicates];
}
