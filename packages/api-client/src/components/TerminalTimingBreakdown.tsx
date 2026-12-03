import { ChevronRight } from "lucide-react";
import type { TerminalCurlTiming } from "@unfour/command-client";
import { Badge, useI18n } from "@unfour/ui";

function measured(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function TerminalTimingBreakdown({ timing }: { timing: Partial<TerminalCurlTiming> }) {
  const { t } = useI18n();
  const metric = (key: string) => t(`api.response.metrics.${key}`);
  const ms = (value: number | null | undefined) => measured(value) ? `${value} ms` : "—";
  const phases = [
    { key: "prepare", value: timing.prepareMs, color: "var(--u-color-neutral)" },
    { key: "input", value: timing.inputMs, color: "var(--u-color-info)", details: [
      ["inputFrame", measured(timing.inputWireBytes) ? `${timing.inputWireBytes} B` : undefined],
      ["inputMode", typeof timing.inputBurst === "boolean" ? metric(timing.inputBurst ? "burst" : "confirmed") : undefined],
      ["acks", measured(timing.inputAckCount) ? String(timing.inputAckCount) : undefined],
      ["ackWait", measured(timing.inputAckWaitMs) ? ms(timing.inputAckWaitMs) : undefined],
    ] },
    { key: "executionAndOutput", value: timing.executionAndOutputMs, color: "var(--u-color-primary)", details: [
      ["curlTotal", measured(timing.curlTotalMs) ? ms(timing.curlTotalMs) : undefined],
      ["curlFirstByte", measured(timing.curlStartTransferMs) ? ms(timing.curlStartTransferMs) : undefined],
    ] },
    { key: "restore", value: timing.restoreMs, color: "var(--u-color-border-strong)" },
  ];
  const longest = Math.max(0, ...phases.map(({ value }) => measured(value) ? value : 0));

  return <section aria-label={metric("phases")} className="col-span-full min-w-0">
    <h4 className="m-0 text-[13px] font-semibold">{metric("phases")}</h4>
    {longest > 0 && <div aria-hidden="true" className="my-2 flex h-3 overflow-hidden rounded-[var(--u-radius-sm)]">
      {phases.map(({ key, value, color }) => measured(value) && value > 0 &&
        <span key={key} style={{ flex: `${value} 1 0%`, backgroundColor: color }} />)}
    </div>}
    <div className="divide-y divide-[var(--u-color-border)]">
      {phases.map(({ key, value, color, details }) => {
        const available = details?.filter((entry): entry is [string, string] => entry[1] !== undefined);
        const main = <>
          <span aria-hidden="true" className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: color }} />
          <span className="min-w-0 flex-1">{metric(key)}</span>
          {longest > 0 && value === longest && <Badge tone="neutral">{metric("longestMeasured")}</Badge>}
          <span className="shrink-0 font-mono tabular-nums">{ms(value)}</span>
        </>;
        return available?.length ? <details key={key} className="group">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm py-1.5 hover:bg-[var(--u-color-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--u-color-focus)]">
            <ChevronRight aria-hidden="true" className="shrink-0 group-open:rotate-90" size={14} />
            {main}
          </summary>
          <dl className="mb-2 ml-[22px] border-l border-[var(--u-color-border)] pl-4 text-[var(--u-color-text-muted)]">
            {available.map(([label, detail]) => <div className="flex justify-between gap-2 py-0.5" key={label}>
              <dt>{metric(label)}</dt><dd className="shrink-0 font-mono">{detail}</dd>
            </div>)}
          </dl>
        </details> : <div key={key} className="flex items-center gap-2 py-1.5 pl-[22px]">{main}</div>;
      })}
    </div>
  </section>;
}
