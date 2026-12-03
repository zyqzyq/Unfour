import { useContext } from "react";
import { CornerUpLeft } from "lucide-react";
import { Button, useI18n } from "@unfour/ui";
import { referencesIn } from "./referenceGraph";
import { resolveVariable, type Variable } from "./variables";
import { VariableSources } from "./variableNavigation";

export function SourceLinks({ value, variables, fieldId }: { value: unknown; variables: Variable[]; fieldId: string }) {
  const navigation = useContext(VariableSources);
  const { t } = useI18n();
  if (!navigation) return null;
  return [...new Set(referencesIn(value, true))].map((pointer) => {
    if (!pointer.startsWith("/steps/")) return null;
    const source = resolveVariable(variables, pointer);
    if (!source) return null;
    return <Button key={pointer} type="button" variant="ghost" size="sm"
      className="h-auto min-w-0 max-w-full justify-self-start whitespace-normal py-1 text-left"
      onClick={() => navigation.visit(source.path[1], fieldId)}>
      <CornerUpLeft size={13} className="shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{t("flow.viewVariableSource")} · {source.label}</span>
    </Button>;
  });
}
