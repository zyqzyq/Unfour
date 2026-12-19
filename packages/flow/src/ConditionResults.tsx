import type { FlowRun } from "@unfour/command-client";
import { Button, useI18n } from "@unfour/ui";
import { LocateFixed } from "lucide-react";
import { observedValue, recordedValueAt } from "./recordedValues";
import { conditionRoute, recordedStepName, runConditions, runConditionSummary, type RunCondition } from "./runConditions";

function RecordedOperands({ condition }: { condition: RunCondition }) {
  const { t } = useI18n();
  const { step, matched } = condition;
  if (matched === undefined || !step) return null;
  const input = step.attempts[step.attempts.length - 1]?.input;
  const left = recordedValueAt(input, ["left"]);
  const right = recordedValueAt(input, ["right"]);
  const op = recordedValueAt(input, ["op"]);
  if (left === undefined || right === undefined || typeof op !== "string"
    || !["eq", "ne", "lt", "le", "gt", "ge", "in"].includes(op)) return null;
  return <dl aria-label={t("flow.stepInput")} className="grid select-text grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 break-all">
    <dt className="text-[var(--u-color-text-muted)]">{t("flow.left")}</dt>
    <dd><code>{observedValue(left)}</code></dd>
    <dt className="text-[var(--u-color-text-muted)]">{t("flow.operator")}</dt>
    <dd>{t(`flow.operatorLabels.${op}`)}</dd>
    <dt className="text-[var(--u-color-text-muted)]">{t("flow.right")}</dt>
    <dd><code>{observedValue(right)}</code></dd>
  </dl>;
}

export function ConditionResults({ run, onSelectStep }: {
  run: FlowRun;
  onSelectStep?: (id: string) => void;
}) {
  const { t } = useI18n();
  const conditions = runConditions(run);
  if (!conditions.length) return <p className="text-xs">{runConditionSummary(run, t)}</p>;
  return <ul aria-label={t("flow.results.conditions")} className="max-h-52 overflow-y-auto text-xs">
    {conditions.map((condition) => {
      const { id } = condition.definition;
      const label = recordedStepName(run, condition.definition);
      return <li key={id} className="space-y-1 border-t border-[var(--u-color-border)] py-1.5 last:pb-0">
        {condition.step && onSelectStep
          ? <Button size="sm" variant="ghost" className="max-w-full" aria-label={t("flow.locateStep", { name: label })}
              onClick={() => onSelectStep(id)}><LocateFixed aria-hidden="true" size={13} /><span className="truncate" title={label}>{label}</span></Button>
          : <p className="text-[var(--u-color-text-muted)]">{label}</p>}
        <p className="select-text font-semibold">{conditionRoute(run, condition, t)}</p>
        <RecordedOperands condition={condition} />
      </li>;
    })}
  </ul>;
}
