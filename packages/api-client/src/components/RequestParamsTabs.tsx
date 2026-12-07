import type { KeyValue } from "@unfour/command-client";
import { Input, useI18n } from "@unfour/ui";
import { requestConfigTabs } from "../model/request-tabs";
import type {
  ApiAuthConfig,
  MultipartPart,
  RequestBodyMode,
  RequestParamsTab,
  RequestRawBodyType,
} from "../model/types";
import { CompactTabs, PaneScroll } from "./api-tab-layout";
import { KeyValueEditor } from "./KeyValueEditor";
import { RequestAuthPanel } from "./RequestAuthPanel";
import { RequestBodyEditor } from "./RequestBodyEditor";
import { RequestScriptEditors } from "./RequestScriptEditors";

export function RequestParamsTabs({
  auth,
  body,
  bodyMode,
  multipartParts,
  onMultipartPartsChange,
  formBody,
  headers,
  onAuthChange,
  onBodyChange,
  onBodyModeChange,
  onFormBodyChange,
  onHeadersChange,
  onPostResponseScriptChange,
  onPreRequestScriptChange,
  onQueryChange,
  onRawBodyTypeChange,
  onTabChange,
  onTimeoutChange = () => undefined,
  query,
  rawBodyType,
  postResponseScript,
  preRequestScript,
  tab,
  timeoutMs = null,
}: {
  auth: ApiAuthConfig;
  body: string;
  bodyMode: RequestBodyMode;
  multipartParts: MultipartPart[];
  onMultipartPartsChange: (parts: MultipartPart[]) => void;
  formBody: KeyValue[];
  headers: KeyValue[];
  onAuthChange: (value: ApiAuthConfig) => void;
  onBodyChange: (value: string) => void;
  onBodyModeChange: (value: RequestBodyMode) => void;
  onFormBodyChange: (items: KeyValue[]) => void;
  onHeadersChange: (items: KeyValue[]) => void;
  onPostResponseScriptChange: (value: string) => void;
  onPreRequestScriptChange: (value: string) => void;
  onQueryChange: (items: KeyValue[]) => void;
  onRawBodyTypeChange: (value: RequestRawBodyType) => void;
  onTabChange: (tab: RequestParamsTab) => void;
  onTimeoutChange?: (value: number | null) => void;
  query: KeyValue[];
  rawBodyType: RequestRawBodyType;
  postResponseScript: string;
  preRequestScript: string;
  tab: RequestParamsTab;
  timeoutMs?: number | null;
}) {
  const { t } = useI18n();

  return (
    <>
      <CompactTabs
        active={tab}
        items={requestConfigTabs.map((item) => ({
          id: item.id,
          label: t(item.labelKey),
          meta:
            item.id === "query"
              ? enabledCount(query)
              : item.id === "auth"
                ? auth.type === "none"
                  ? 0
                  : 1
                : item.id === "headers"
                  ? enabledCount(headers)
                  : item.id === "body"
                    ? bodyMode === "none"
                      ? 0
                      : bodyMode === "form"
                        ? enabledCount(formBody)
                        : bodyMode === "multipart"
                          ? multipartParts.filter((part) => part.enabled).length
                        : body.trim()
                          ? 1
                          : 0
                    : item.id === "scripts"
                      ? Number(Boolean(preRequestScript.trim())) +
                        Number(Boolean(postResponseScript.trim()))
                      : 0,
        }))}
        onChange={onTabChange}
      />
      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === "query" && (
          <PaneScroll>
            <KeyValueEditor
              items={query}
              previewVariables
              sensitiveKey={auth.type === "api-key" && auth.addTo === "query" ? auth.key : undefined}
              onChange={onQueryChange}
              showTitle={false}
              title={t("api.keyValue.queryParams")}
            />
          </PaneScroll>
        )}
        {tab === "headers" && (
          <PaneScroll>
            <KeyValueEditor
              items={headers}
              previewVariables
              sensitiveKey={auth.type === "api-key" && auth.addTo === "header" ? auth.key : undefined}
              onChange={onHeadersChange}
              showTitle={false}
              title={t("api.keyValue.headers")}
            />
          </PaneScroll>
        )}
        {tab === "body" && (
          <RequestBodyEditor
            body={body}
            bodyMode={bodyMode}
            multipartParts={multipartParts}
            onMultipartPartsChange={onMultipartPartsChange}
            formBody={formBody}
            onBodyChange={onBodyChange}
            onBodyModeChange={onBodyModeChange}
            onFormBodyChange={onFormBodyChange}
            onRawBodyTypeChange={onRawBodyTypeChange}
            rawBodyType={rawBodyType}
          />
        )}
        {tab === "auth" && (
          <PaneScroll>
            <RequestAuthPanel auth={auth} onAuthChange={onAuthChange} />
          </PaneScroll>
        )}
        {tab === "scripts" && (
          <RequestScriptEditors
            onPostResponseChange={onPostResponseScriptChange}
            onPreRequestChange={onPreRequestScriptChange}
            postResponseScript={postResponseScript}
            preRequestScript={preRequestScript}
          />
        )}
        {tab === "settings" && (
          <PaneScroll>
            <RequestSettingsPanel
              onTimeoutChange={onTimeoutChange}
              timeoutMs={timeoutMs}
            />
          </PaneScroll>
        )}
      </div>
    </>
  );
}

function RequestSettingsPanel({
  onTimeoutChange,
  timeoutMs,
}: {
  onTimeoutChange: (value: number | null) => void;
  timeoutMs: number | null;
}) {
  const { t } = useI18n();
  const custom = timeoutMs !== null;

  return (
    <section className="max-w-xl space-y-3">
      <div>
        <h3 className="text-[12px] font-semibold text-[var(--u-color-text)]">
          {t("api.request.settings.timeoutTitle")}
        </h3>
        <p className="mt-1 text-[12px] leading-5 text-[var(--u-color-text-muted)]">
          {t("api.request.settings.timeoutDescription")}
        </p>
      </div>
      <div className="grid gap-2">
        <label className="flex items-start gap-2 rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] p-3 text-[12px]">
          <input
            checked={!custom}
            className="mt-0.5"
            name="request-timeout-mode"
            onChange={() => onTimeoutChange(null)}
            type="radio"
          />
          <span>
            <span className="block font-medium text-[var(--u-color-text)]">
              {t("api.request.settings.inherit")}
            </span>
            <span className="mt-0.5 block text-[var(--u-color-text-muted)]">
              {t("api.request.settings.inheritDescription")}
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2 rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] p-3 text-[12px]">
          <input
            checked={custom}
            className="mt-0.5"
            name="request-timeout-mode"
            onChange={() => onTimeoutChange(0)}
            type="radio"
          />
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-[var(--u-color-text)]">
              {t("api.request.settings.custom")}
            </span>
            <span className="mt-0.5 block text-[var(--u-color-text-muted)]">
              {t("api.request.settings.customDescription")}
            </span>
            <Input
              aria-label={t("api.request.settings.timeoutInput")}
              className="mt-2 max-w-[220px] font-mono"
              disabled={!custom}
              max={Number.MAX_SAFE_INTEGER}
              min={0}
              onChange={(event) => {
                const value = event.currentTarget.valueAsNumber;
                onTimeoutChange(Number.isSafeInteger(value) && value >= 0 ? value : 0);
              }}
              step={1}
              type="number"
              value={timeoutMs ?? 0}
            />
          </span>
        </label>
      </div>
      <p className="text-[11px] text-[var(--u-color-text-soft)]">
        {t("api.request.settings.zeroUnlimited")}
      </p>
    </section>
  );
}

function enabledCount(items: KeyValue[]) {
  return items.filter((item) => item.enabled).length;
}
