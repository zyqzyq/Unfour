import { Check, LoaderCircle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button, StatusBadge, type TFunction } from "@unfour/ui";
import type { McpClient, McpClientStatusResult } from "@unfour/command-client";

export type ClientMessage = { tone: "success" | "error"; text: string } | null;

export function ClientCard({
  client,
  clientName,
  title = clientName,
  children,
  showStatus = true,
  configuring,
  disabled,
  icon: Icon,
  loadError,
  message,
  onConfigure,
  status,
  t,
}: {
  client: McpClient | "dsh";
  clientName: string;
  title?: string;
  children?: ReactNode;
  showStatus?: boolean;
  configuring: boolean;
  disabled: boolean;
  icon: LucideIcon;
  loadError: boolean;
  message: ClientMessage;
  onConfigure?: () => void;
  status: Pick<McpClientStatusResult, "status" | "configPath"> | null;
  t: TFunction;
}) {
  const resolvedStatus = loadError ? "error" : status?.status;
  const isConfigured = resolvedStatus === "configured";
  const statusLabel = clientStatusLabel(resolvedStatus, t);
  const actionLabel = clientActionLabel(clientName, resolvedStatus, configuring, t);
  const actionDisabled = disabled || isConfigured || resolvedStatus === "error" || !resolvedStatus;

  return (
    <article className="flex min-w-0 flex-col rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] bg-[var(--u-color-surface-subtle)] p-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--u-radius-sm)] bg-[var(--u-color-surface-muted)] text-[var(--u-color-text-muted)]">
          <Icon aria-hidden="true" size={15} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[13px] font-semibold text-[var(--u-color-text)]">
              {title}
            </h4>
            {showStatus && <StatusBadge tone={clientStatusTone(resolvedStatus)}>{statusLabel}</StatusBadge>}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-[var(--u-color-text-muted)]">
            {t(`app.settings.mcp.${client}Description`)}
          </p>
          {children}
          {status?.configPath ? (
            <code
              className="mt-1 block truncate font-mono text-[11px] text-[var(--u-color-text-soft)]"
              title={status.configPath}
            >
              {status.configPath}
            </code>
          ) : null}
        </div>
      </div>
      {onConfigure && (
        <Button
          className="mt-3 w-full"
          disabled={actionDisabled}
          onClick={onConfigure}
          size="sm"
          type="button"
          variant={isConfigured ? "secondary" : "default"}
        >
          {configuring ? (
            <LoaderCircle aria-hidden="true" className="animate-spin" size={13} />
          ) : isConfigured ? (
            <Check aria-hidden="true" size={13} />
          ) : null}
          {actionLabel}
        </Button>
      )}
      {message ? (
        <p
          className={`mt-2 break-words text-[11px] leading-4 ${
            message.tone === "success"
              ? "text-[var(--u-color-success)]"
              : "text-[var(--u-color-danger)]"
          }`}
          role={message.tone === "error" ? "alert" : "status"}
        >
          {message.text}
        </p>
      ) : null}
    </article>
  );
}

function clientStatusLabel(
  status: McpClientStatusResult["status"] | undefined,
  t: TFunction,
) {
  switch (status) {
    case "configured":
      return t("app.settings.mcp.clientStatusConfigured");
    case "outdated":
      return t("app.settings.mcp.clientStatusOutdated");
    case "notConfigured":
      return t("app.settings.mcp.clientStatusNotConfigured");
    case "error":
      return t("app.settings.mcp.clientStatusError");
    default:
      return t("app.settings.mcp.statusChecking");
  }
}

function clientStatusTone(status: McpClientStatusResult["status"] | undefined) {
  switch (status) {
    case "configured":
      return "success" as const;
    case "outdated":
      return "warning" as const;
    case "error":
      return "danger" as const;
    default:
      return "neutral" as const;
  }
}

function clientActionLabel(
  clientName: string,
  status: McpClientStatusResult["status"] | undefined,
  configuring: boolean,
  t: TFunction,
) {
  if (configuring) return t("app.settings.mcp.configuringClient", { client: clientName });
  if (status === "configured") {
    return t("app.settings.mcp.clientConfigured", { client: clientName });
  }
  if (status === "outdated") {
    return t("app.settings.mcp.updateClient", { client: clientName });
  }
  return t("app.settings.mcp.configureClient", { client: clientName });
}
