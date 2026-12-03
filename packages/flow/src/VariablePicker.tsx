import { useId, useState } from "react";
import { IconButton, Input, Select, useI18n } from "@unfour/ui";
import { Search } from "lucide-react";
import { pointerPath, resolveVariable, supportsTextPointer, variableReference, type Variable } from "./variables";
import { SourceLinks } from "./SourceLinks";
import { VariableSearchDialog } from "./VariableSearchDialog";

export function VariablePicker({ label, value, variables, onChange, textInterpolation = false }: {
  textInterpolation?: boolean; label: string; value: string; variables: Variable[]; onChange: (pointer: string) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [searching, setSearching] = useState(false);
  const [chosenSource, setChosenSource] = useState("");
  const chosen = variables.find((item) => variableReference(item.path).$ref === chosenSource);
  const candidates = [...variables].sort((a, b) => b.path.length - a.path.length);
  const base = [...(chosen ? [chosen] : []), ...candidates].find((item) => {
    const pointer = variableReference(item.path).$ref;
    return value === pointer || value.startsWith(pointer + "/");
  });
  const segments = pointerPath(value);
  // A literal period in a JSON key cannot round trip through the dot-separated
  // suffix editor. Keep that key in the selected source, including after reopen.
  const fixedLength = segments.reduce((length, key, i) => key.includes(".") ? i + 1 : length, 0);
  const fixedSource = base && fixedLength > base.path.length
    ? resolveVariable(variables, variableReference(segments.slice(0, fixedLength)).$ref) : undefined;
  const source = fixedSource ?? base;
  const sourceRef = source ? variableReference(source.path).$ref : "";
  const path = source && value !== sourceRef ? segments.slice(source.path.length).join(".") : "";
  const options = fixedSource ? [...variables, fixedSource] : variables;
  const groups = ["inputs", "environment", "steps", "probe"];
  function choose(pointer: string) {
    if (!pointer) return;
    setChosenSource(pointer);
    onChange(pointer);
    setSearching(false);
  }
  return <div className="grid min-w-0 gap-1">
    {value && !source && <p className="break-all text-xs text-[var(--u-color-danger)]">{t("flow.unavailableVariable")} · {pointerPath(value).join(" › ")}</p>}
    <div className="flex min-w-0 items-center gap-1">
      <Select id={id} aria-label={`${label} · ${t("flow.variable")}`} value={sourceRef} onChange={(event) => choose(event.target.value)}>
        <option value="">{t("flow.chooseVariable")}</option>
        {groups.map((group) => <optgroup key={group} label={t(`flow.variableGroups.${group}`)}>
          {options.filter((item) => item.path[0] === group && (!textInterpolation || supportsTextPointer(variableReference(item.path).$ref))).map((item) => <option key={variableReference(item.path).$ref} value={variableReference(item.path).$ref}>{item.label}</option>)}
        </optgroup>)}
      </Select>
      <IconButton label={`${t("flow.searchVariables")} · ${label}`} tooltipAlign="end" onClick={() => setSearching(true)}><Search size={14} aria-hidden="true" /></IconButton>
    </div>
    {searching && <VariableSearchDialog variables={variables} textInterpolation={textInterpolation} choose={choose} close={() => setSearching(false)} />}
    <label className="grid gap-1 text-xs">{t("flow.variablePath")}<Input id={id + "-path"} aria-label={textInterpolation ? `${label} · ${t("flow.variablePath")}` : undefined} value={path} disabled={!source || source.path[0] === "environment"} onChange={(event) => {
      if (source) onChange(variableReference([...source.path, ...(event.target.value ? event.target.value.split(".") : [])]).$ref);
    }} /></label>
    {!textInterpolation && <SourceLinks value={{ $ref: value }} variables={variables} fieldId={path ? id + "-path" : id} />}
    <details className="text-xs text-[var(--u-color-text-muted)]"><summary>{t("flow.variablePathHelp")}</summary><p>{t("flow.variableHelp")}</p></details>
  </div>;
}
