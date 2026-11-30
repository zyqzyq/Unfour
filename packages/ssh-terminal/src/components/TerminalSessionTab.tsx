import type { SshSessionSummary } from "@unfour/command-client";
import { Upload } from "lucide-react";
import { ConnectionStatus, useI18n } from "@unfour/ui";
import {
  terminalSessionStatus,
  terminalSessionStatusLabel,
} from "../model/terminal-session-status";

export function TerminalSessionTabMeta({ session }: { session: SshSessionSummary }) {
  const { t } = useI18n();
  return <>
    {session.zmodemOffered && <TerminalUploadIndicator />}
    <ConnectionStatus
      dotOnly
      label={terminalSessionStatusLabel(session, t)}
      status={terminalSessionStatus(session)}
      variant="dot"
    />
  </>;
}

export function TerminalUploadIndicator() {
  const { t } = useI18n();
  const label = t("ssh.zmodem.tabOffer");
  return <span title={label} aria-label={label} role="img"><Upload size={12} aria-hidden="true" /></span>;
}
