import { Terminal } from "lucide-react";
import { useI18n } from "@unfour/ui";

export function TaskProgressOutput({ text }: { text: string }) {
  const { t } = useI18n();
  return (
    <span aria-live="off" className="my-2 block overflow-hidden rounded-[var(--u-radius-md)] border border-[var(--u-color-terminal-border)] bg-[var(--u-color-terminal-bg)] text-[var(--u-color-terminal-text)]">
      <span className="flex items-center gap-2 border-b border-[var(--u-color-terminal-border)] px-3 py-1.5 font-sans text-[11px] text-[var(--u-color-terminal-muted)]">
        <Terminal aria-hidden size={13} />
        {t("ssh.tasks.run.terminalOutput")}
      </span>
      <span className="block overflow-x-auto whitespace-pre px-3 py-2 leading-[19px]">
        {text.split(/(\[[=━█]+[>╸]? *\])/g).map((part, index) => index % 2
          ? <span className="text-[var(--u-color-terminal-cursor)]" key={index}>{part}</span>
          : part)}
      </span>
    </span>
  );
}
