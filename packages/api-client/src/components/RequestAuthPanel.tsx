import { Input, SecretInput } from "@unfour/ui";
import type { ApiAuthConfig, ApiAuthPlacement } from "../model/types";

export function RequestAuthPanel({
  auth,
  onAuthChange,
}: {
  auth: ApiAuthConfig;
  onAuthChange: (value: ApiAuthConfig) => void;
}) {
  const inputClass =
    "h-[var(--u-size-input)] rounded-[var(--u-radius-md)] border border-[var(--u-color-input)] bg-[var(--u-color-canvas)] px-3 text-[12px] text-[var(--u-color-text)] outline-none focus:border-[var(--u-color-focus)]";
  return (
    <div className="mb-4 space-y-4 rounded-[var(--u-radius-lg)] border border-[var(--u-color-border)] bg-[var(--u-color-surface)] p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[12px] font-semibold uppercase text-[var(--u-color-text-soft)]">
          Auth
        </span>
        <select
          aria-label="Auth type"
          className={inputClass}
          onChange={(event) => onAuthTypeChange(event.target.value, onAuthChange)}
          value={auth.type}
        >
          <option value="none">No Auth</option>
          <option value="bearer">Bearer Token</option>
          <option value="basic">Basic Auth</option>
          <option value="api-key">API Key</option>
        </select>
      </div>
      {auth.type === "none" && (
        <div className="rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] bg-[var(--u-color-surface-subtle)] px-3 py-2 text-[12px] text-[var(--u-color-text-muted)]">
          No auth applied
        </div>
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
            Username
            <Input
              onChange={(event) =>
                onAuthChange({ ...auth, username: event.target.value })
              }
              value={auth.username}
            />
          </label>
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            Password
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
            Key
            <Input
              onChange={(event) =>
                onAuthChange({ ...auth, key: event.target.value })
              }
              placeholder="x-api-key"
              value={auth.key}
            />
          </label>
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            Value
            <SecretInput key="api-key"
              onChange={(event) =>
                onAuthChange({ ...auth, value: event.target.value })
              }
              value={auth.value}
            />
          </label>
          <label className="grid gap-1 text-[12px] text-[var(--u-color-text-muted)]">
            Add to
            <select
              aria-label="API key placement"
              className={inputClass}
              onChange={(event) =>
                onAuthChange({
                  ...auth,
                  addTo: event.target.value as ApiAuthPlacement,
                })
              }
              value={auth.addTo}
            >
              <option value="header">Header</option>
              <option value="query">Query Param</option>
            </select>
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
