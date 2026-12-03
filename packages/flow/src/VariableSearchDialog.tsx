import { useContext, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { getFlowRun, listFlowRuns, type FlowDefinition } from "@unfour/command-client";
import { CommandPalette, useI18n } from "@unfour/ui";
import { VariableSources } from "./variableNavigation";
import { searchableVariables } from "./variableSearch";
import { supportsTextPointer, variableReference, type Variable } from "./variables";

type SearchProps = { variables: Variable[]; textInterpolation: boolean; choose: (pointer: string) => void; close: () => void };

export function VariableSearchDialog(props: SearchProps) {
  const sources = useContext(VariableSources);
  return sources?.selected
    ? <RecordedVariableSearch {...props} definition={sources.definition} savedDefinition={sources.savedDefinition}
        stepId={sources.selected} manualSecrets={sources.manualSecrets} />
    : <SearchPalette {...props} />;
}

function RecordedVariableSearch({ definition, savedDefinition, stepId, manualSecrets, variables, ...props }: SearchProps & {
  definition: FlowDefinition; savedDefinition?: FlowDefinition; stepId: string; manualSecrets: string[];
}) {
  const { workspaceId, id } = definition;
  const history = useQuery({ queryKey: ["flow-runs", workspaceId, id], queryFn: () => listFlowRuns(workspaceId, id), enabled: Boolean(id) });
  const runId = history.data?.[0]?.id;
  const detail = useQuery({ queryKey: ["flow-run", workspaceId, runId], queryFn: () => getFlowRun(workspaceId, runId!), enabled: Boolean(runId) });
  const choices = useMemo(
    () => searchableVariables(variables, definition, stepId, { run: detail.data, savedDefinition, manualSecrets }),
    [variables, definition, stepId, detail.data, manualSecrets, savedDefinition],
  );
  return <SearchPalette {...props} variables={choices} />;
}

function SearchPalette({ variables, textInterpolation, choose, close }: SearchProps) {
  const { t } = useI18n();
  return <CommandPalette open onClose={close} labels={{
    title: t("flow.searchVariables"), placeholder: t("flow.variableSearchPlaceholder"),
    results: t("flow.variable"), noResults: t("flow.noMatchingVariables"),
  }} items={variables.flatMap((item) => {
    const pointer = variableReference(item.path).$ref;
    if (textInterpolation && !supportsTextPointer(pointer)) return [];
    const group = t(`flow.variableGroups.${item.path[0]}`);
    return { id: pointer, searchText: `${item.label} ${group}`,
      label: <span className="grid min-w-0 gap-0.5"><span className="break-all">{item.label}</span><small className="text-[var(--u-color-text-muted)]">{group}</small></span>,
      onSelect: () => choose(pointer) };
  })} />;
}
