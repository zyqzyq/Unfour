import { PredicateFields } from "./StructuredFields";
import { ApiActionEditor } from "./ApiActionEditor";
import { SshActionEditor } from "./SshActionEditor";
import { DatabaseActionEditor } from "./DatabaseActionEditor";
import { RedisActionEditor } from "./RedisActionEditor";
import { variablesFor } from "./variables";
import type { FlowInputDefinition } from "@unfour/command-client";
import { emptyAction, isPredicate, type Resources } from "./model";
import type {
  FlowAction,
  FlowCapability,
  FlowStep,
} from "@unfour/command-client";
import { Button, Input, Select, useI18n } from "@unfour/ui";
import { JsonField } from "./JsonField";

export type { Resources } from "./model";
export { JsonField } from "./JsonField";
export function StepEditor({
  step,
  removeDisabled = false,
  inputs = [],
  before = [],
  environmentKeys = [],
  after,
  resources,
  onChange,
  onRemove,
  onValidity,
}: {
  step: FlowStep;
  removeDisabled?: boolean;
  inputs?: FlowInputDefinition[];
  before?: FlowStep[];
  environmentKeys?: string[];
  after: FlowStep[];
  resources: Resources;
  onChange: (step: FlowStep) => void;
  onRemove: () => void;
  onValidity: (field: string, valid: boolean) => void;
}) {
  const { t } = useI18n();
  const variables = variablesFor(inputs, before);
  const predicateVariables = variablesFor(inputs, before, step);
  const branches = [
    { value: "$end", label: t("flow.end") },
    ...after.map((s) => ({ value: s.id, label: s.name })),
  ];
  function editAction(
    action: FlowAction,
    update: (action: FlowAction) => void,
    probe = false,
  ) {
    return (
      <div className="grid gap-2">
        {(action.capability === "api" || (action.capability === "ssh" && action.arguments.workspaceDefaults === true)) && <p className="text-xs text-[var(--u-color-text-muted)]">{t("flow.usesEnvironment")}</p>}
        <div className="grid grid-cols-2 gap-2">
          <Select
            aria-label={t("flow.capability")}
            value={action.capability}
            onChange={(e) => {
              onValidity("arguments", true);
              onValidity("argument", true);
              update(emptyAction(e.target.value as FlowCapability));
            }}
            options={(probe
              ? ["api", "database", "redis"]
              : ["api", "ssh", "database", "redis"]
            ).map((value) => ({ value, label: t(`flow.${value}`) }))}
          />
          <Select
            aria-label={t(action.capability === "database" ? "flow.databaseConnection" : "flow.resource")}
            value={action.resourceId}
            onChange={(e) => {
              const detail = resources.ssh.find((task) => task.id === e.target.value)?.detail;
              update({ ...action, resourceId: e.target.value, ...(action.capability === "ssh" && !action.resourceId ? { connectionId: action.connectionId ?? detail?.localBinding?.defaultConnectionId ?? null, arguments: { ...action.arguments, workspaceDefaults: true } } : {}) });
            }}
            options={[
              { value: "", label: t(action.capability === "api" ? "flow.selectSavedRequest" : "flow.selectResource") },
              ...resources[action.capability].map((r) => ({
                value: r.id,
                label: r.name,
              })),
            ]}
          />
        </div>
        {(() => {
          const Editor = { api: ApiActionEditor, ssh: SshActionEditor, database: DatabaseActionEditor, redis: RedisActionEditor }[action.capability];
          const fields = <Editor action={action} resources={resources} variables={action.capability === "api" ? [...variables, ...environmentKeys.map((key) => ({ label: key, path: ["environment", key] }))] : variables} onChange={update} onValidity={(field, valid) => onValidity(`argument:${field}`, valid)} />;
          return probe ? <details><summary className="text-xs">{t("flow.probeOverrides")}</summary>{fields}</details> : fields;
        })()}
        <details><summary>{t("flow.advanced")}</summary><JsonField
          key={`${step.id}-${action.capability}`}
          label={t("flow.arguments")}
          variables={variables}
          value={action.arguments}
          onValidity={(valid) => onValidity("arguments", valid)}
          onChange={(value) => {
            if (value && typeof value === "object" && !Array.isArray(value))
              update({
                ...action,
                arguments: value as Record<string, unknown>,
              });
            else return false;
          }}
        /></details>
      </div>
    );
  }
  return (
    <section className="grid gap-2 border-b border-[var(--u-color-border)] py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="min-w-0 flex-[1_1_100%]"
          aria-label={t("flow.stepName")}
          value={step.name}
          onChange={(e) => onChange({ ...step, name: e.target.value })}
        />
        <details className="min-w-0 flex-1"><summary className="whitespace-nowrap">{t("flow.advanced")}</summary><code className="text-xs">{step.id}</code></details>
        <Button size="sm" variant="ghost" disabled={removeDisabled} onClick={onRemove}>
          {t("flow.remove")}
        </Button>
      </div>
      {(step.kind === "poll" || step.kind === "waitUntil") && <strong className="text-xs">{t("flow.waitUntil")}</strong>}
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-xs">
          {t("flow.timeout")}
          <Input
            type="number"
            min={1}
            max={3600000}
            value={step.timeoutMs}
            onChange={(e) =>
              onChange({ ...step, timeoutMs: Number(e.target.value) })
            }
          />
        </label>
        {step.kind !== "condition" && (
          <label className="grid gap-1 text-xs">
            {t("flow.next")}
            <Select
              value={step.next ?? ""}
              onChange={(e) =>
                onChange({ ...step, next: e.target.value || null })
              }
              options={[{ value: "", label: t("flow.nextStep") }, ...branches]}
            />
          </label>
        )}
      </div>
      {step.kind === "action" &&
        editAction(step.action, (action) => onChange({ ...step, action }))}
      {(step.kind === "poll" || step.kind === "waitUntil") && (
        <>
          <p className="text-xs text-[var(--u-color-text-muted)]">
            <strong>{t("flow.probe")}</strong> · {t("flow.probeHelp")}
          </p>
          {editAction(
            step.probe,
            (probe) => onChange({ ...step, probe }),
            true,
          )}
          <div className="grid grid-cols-2 gap-2">
            <label>
              {t("flow.interval")}
              <Input
                type="number"
                min={10}
                max={60000}
                value={step.intervalMs}
                onChange={(e) =>
                  onChange({ ...step, intervalMs: Number(e.target.value) })
                }
              />
            </label>
            <details>
              <summary>{t("flow.advanced")}</summary>
            <label>
              {t("flow.maxAttempts")}
              <Input
                type="number"
                min={1}
                max={1000}
                value={step.maxAttempts ?? ""}
                placeholder={t("flow.timeoutOnly")}
                onChange={(e) =>
                  onChange(step.kind === "poll" ? { ...step, maxAttempts: Number(e.target.value) } : { ...step, maxAttempts: e.target.value ? Number(e.target.value) : null })
                }
              />
              </label>
            </details>
          </div>
        </>
      )}
      {(step.kind === "waitUntil" || step.kind === "poll") && <strong className="text-xs">{t("flow.until")}</strong>}
      {step.kind === "waitUntil" && <>
        <PredicateFields label={t("flow.successCondition")} value={step.successWhen} variables={predicateVariables} onChange={(value) => { if (value) onChange({ ...step, successWhen: value }); }} onValidity={(field, valid) => onValidity(`successWhen:${field}`, valid)} />
        <PredicateFields label={t("flow.failureCondition")} value={step.failureWhen ?? null} variables={predicateVariables} onChange={(value) => onChange({ ...step, failureWhen: value })} onValidity={(field, valid) => onValidity(`failureWhen:${field}`, valid)} />
        {step.failureWhen && <Button variant="ghost" size="sm" onClick={() => { onChange({ ...step, failureWhen: null }); onValidity("failureWhen", true); }}>{t("flow.disablePredicate")}</Button>}
        <details><summary>{t("flow.advanced")}</summary><JsonField label={t("flow.successWhen")} variables={predicateVariables} value={step.successWhen} onValidity={(valid) => onValidity("successWhenJson", valid)} onChange={(value) => {
          if (isPredicate(value)) onChange({ ...step, successWhen: value }); else return false;
        }} />
        <JsonField label={t("flow.failureWhen")} variables={predicateVariables} value={step.failureWhen ?? null} onValidity={(valid) => onValidity("failureWhenJson", valid)} onChange={(value) => {
          if (value === null || isPredicate(value)) onChange({ ...step, failureWhen: value }); else return false;
        }} />
        </details><label>{t("flow.probeErrorPolicy")}<Select value={step.probeErrorPolicy} options={[{ value: "failImmediately", label: t("flow.failImmediately") }, { value: "retryTransientErrors", label: t("flow.retryTransientErrors") }]} onChange={(e) => onChange({ ...step, probeErrorPolicy: e.target.value as "failImmediately" | "retryTransientErrors" })} /></label>
      </>}
      {(step.kind === "condition" || step.kind === "poll") && (
        <>
        <PredicateFields label={t("flow.condition")} value={step.predicate} variables={predicateVariables} onChange={(value) => { if (value) onChange({ ...step, predicate: value }); }} onValidity={(field, valid) => onValidity(`predicate:${field}`, valid)} />
        <details><summary>{t("flow.advanced")}</summary><JsonField
          label={t("flow.predicate")}
          variables={predicateVariables}
          value={step.predicate}
          onValidity={(valid) => onValidity("predicateJson", valid)}
          onChange={(value) => {
            if (isPredicate(value))
              onChange({ ...step, predicate: value });
            else return false;
          }}
        /></details></>
      )}
      {step.kind === "condition" && (
        <div className="grid grid-cols-2 gap-2">
          <label>
            {t("flow.ifTrue")}
            <Select
              value={step.ifTrue}
              options={branches}
              onChange={(e) => onChange({ ...step, ifTrue: e.target.value })}
            />
          </label>
          <label>
            {t("flow.ifFalse")}
            <Select
              value={step.ifFalse}
              options={branches}
              onChange={(e) => onChange({ ...step, ifFalse: e.target.value })}
            />
          </label>
        </div>
      )}
      {step.kind === "wait" && (
        <label>
          {t("flow.duration")}
          <Input
            type="number"
            min={0}
            value={step.durationMs}
            onChange={(e) =>
              onChange({ ...step, durationMs: Number(e.target.value) })
            }
          />
        </label>
      )}
    </section>
  );
}
