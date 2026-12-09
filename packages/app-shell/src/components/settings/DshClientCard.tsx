import { Blocks, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import type { DshMcpProfile, DshMcpProfiles } from "@unfour/command-client";
import { Button, Select, useI18n } from "@unfour/ui";
import { ClientCard, type ClientMessage } from "./McpClientCard";

export function DshClientCard({
  data, disabled, configuring, loadError, restartHintProfile, onDismissRestartHint, onConfigure,
}: {
  data: DshMcpProfiles | null;
  disabled: boolean;
  configuring: boolean;
  loadError: string | null;
  restartHintProfile: string | null;
  onDismissRestartHint: () => void;
  onConfigure: (profile: DshMcpProfile) => void;
}) {
  const { t } = useI18n();
  const [selectedName, setSelectedName] = useState("");
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const profiles = data?.profiles ?? [];
  const profile = profiles.length === 1 ? profiles[0] : profiles.find((item) => item.name === selectedName);
  const noProfiles = data !== null && profiles.length === 0;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copyConfig() {
    if (!data?.configSnippet) return;
    try {
      await navigator.clipboard.writeText(data.configSnippet);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  }

  let message: ClientMessage = null;
  const source = profile?.source;
  const sourceLabel = source && t(`app.settings.mcp.dshSource.${source.layer}`, {
    plugin: source.kind === "manager" ? "MCP Manager" : "MCP Client",
  });
  if (loadError !== null) {
    message = { tone: "error", text: [t("app.settings.mcp.checkFailedHelp"), loadError].filter(Boolean).join(" ") };
  } else if (source?.issue === "disabled") {
    message = { tone: "error", text: t("app.settings.mcp.dshDisabledGlobally") };
  } else if (source?.issue === "conflict" && sourceLabel) {
    message = { tone: "error", text: t("app.settings.mcp.dshConflict", { source: sourceLabel }) };
  } else if (profile?.status === "error") {
    message = { tone: "error", text: profile.detail || t("app.settings.mcp.checkFailedHelp") };
  } else if (profile?.status === "configured" && sourceLabel && (source?.layer === "global" || source?.kind === "manager")) {
    message = { tone: "success", text: t("app.settings.mcp.dshProvided", { source: sourceLabel }) };
  } else if (profile?.status === "configured" && profile.name === restartHintProfile) {
    message = { tone: "success", text: t("app.settings.mcp.dshConfigured", { profile: profile.name }) };
  }

  return (
    <ClientCard
      client="dsh"
      clientName="DSH"
      title="DeepSeek Harness (DSH)"
      icon={Blocks}
      status={profile && source ? { ...profile, configPath: source.path } : profile ?? null}
      showStatus={Boolean(profile) || !data}
      configuring={configuring}
      disabled={disabled}
      loadError={loadError !== null}
      message={message}
      onConfigure={profile && (() => onConfigure(profile))}
      t={t}
    >
      {profiles.length > 1 && (
        <label className="mt-2 block text-[12px] text-[var(--u-color-text-muted)]">
          {t("app.settings.mcp.dshProfile")}
          <Select
            className="mt-1"
            disabled={configuring}
            value={profile?.name ?? ""}
            onChange={(event) => {
              onDismissRestartHint();
              setSelectedName(event.target.value);
            }}
          >
            <option disabled value="">{t("app.settings.mcp.dshSelectProfile")}</option>
            {profiles.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </Select>
        </label>
      )}
      {profiles.length === 1 && (
        <p className="mt-1 break-all text-[12px] text-[var(--u-color-text)]">
          {t("app.settings.mcp.dshSelectedProfile", { profile: profiles[0].name })}
        </p>
      )}
      {noProfiles && (
        <>
          <p className="mt-1 text-[12px] text-[var(--u-color-text-muted)]">{t("app.settings.mcp.dshNoProfiles")}</p>
          <Button
            aria-live="polite"
            className="mt-2"
            disabled={!data?.configSnippet}
            onClick={() => void copyConfig()}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Copy aria-hidden="true" size={13} />
            {copied ? t(`app.settings.copy.${copied}`) : t("app.settings.mcp.dshCopyConfig")}
          </Button>
        </>
      )}
    </ClientCard>
  );
}
