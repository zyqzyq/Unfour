import { Input, SecretInput, Select, useI18n } from "@unfour/ui";
import type { ApiAuthConfig, ApiAuthPlacement } from "../model/types";

export function RequestAuthPanel({
  auth,
  onAuthChange,
}: {
  auth: ApiAuthConfig;
  onAuthChange: (value: ApiAuthConfig) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mb-4 space-y-4 rounded-[var(--u-radius-lg)] border border-[var(--u-color-border)] bg-[var(--u-color-surface)] p-4">
      <label className="flex flex-wrap items-center gap-3 text-xs text-[var(--u-color-text-muted)]">
        {t("api.auth.method")}
        <Select
          className="w-40"
          onChange={(event) => onAuthTypeChange(event.target.value, onAuthChange)}
          value={auth.type}
        >
          <option value="none">{t("api.auth.none")}</option>
          <option value="bearer">Bearer Token</option>
          <option value="basic">Basic Auth</option>
          <option value="api-key">API Key</option>
        </Select>
      </label>
      {auth.type !== "none" && (
        <p className="text-[12px] text-[var(--u-color-text-muted)]">{t("api.auth.storageNotice")}</p>
      )}
      {auth.type === "bearer" && (
        <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
          Token
          <SecretInput key="bearer"
            onChange={(event) =>
              onAuthChange({ ...auth, token: event.target.value })
            }
            placeholder="{{token}}"
            value={auth.token}
          />
        </label>
      )}
      {auth.type === "basic" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            {t("api.auth.username")}
            <Input
              onChange={(event) =>
                onAuthChange({ ...auth, username: event.target.value })
              }
              value={auth.username}
            />
          </label>
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            {t("api.auth.password")}
            <SecretInput key="basic"
              onChange={(event) =>
                onAuthChange({ ...auth, password: event.target.value })
              }
              value={auth.password}
            />
          </label>
        </div>
      )}
      {auth.type === "api-key" && (
        <div className="grid gap-2 sm:grid-cols-[minmax(120px,1fr)_minmax(120px,1fr)_120px]">
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            {t("api.auth.key")}
            <Input
              onChange={(event) =>
                onAuthChange({ ...auth, key: event.target.value })
              }
              placeholder="x-api-key"
              value={auth.key}
            />
          </label>
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            {t("api.auth.value")}
            <SecretInput key="api-key"
              onChange={(event) =>
                onAuthChange({ ...auth, value: event.target.value })
              }
              value={auth.value}
            />
          </label>
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            {t("api.auth.placement")}
            <Select
              onChange={(event) =>
                onAuthChange({
                  ...auth,
                  addTo: event.target.value as ApiAuthPlacement,
                })
              }
              value={auth.addTo}
            >
              <option value="header">{t("api.auth.header")}</option>
              <option value="query">{t("api.auth.query")}</option>
            </Select>
          </label>
        </div>
      )}
    </div>
  );
}

function onAuthTypeChange(
  value: string,
  onAuthChange: (value: ApiAuthConfig) => void,
) {
  if (value === "bearer") {
    onAuthChange({ type: "bearer", token: "" });
    return;
  }
  if (value === "basic") {
    onAuthChange({ type: "basic", username: "", password: "" });
    return;
  }
  if (value === "api-key") {
    onAuthChange({ type: "api-key", addTo: "header", key: "", value: "" });
    return;
  }
  onAuthChange({ type: "none" });
}
