import { useQuery } from "@tanstack/react-query";
import { listRecentFlowRuns, type FlowDefinition, type RecentFlowRun } from "@unfour/command-client";
import { Button, useI18n } from "@unfour/ui";
import { RunStatusBadge, RunTime } from "./RunMetadata";
import { flowDisplayStatus } from "./runStatus";
import { summarizeMatches } from "./runConditions";

// Runs are newest first, with one summary per definition. Fill spare slots
// from the most recently edited definitions without reading run snapshots.
function recentRows(flows: FlowDefinition[], runs: RecentFlowRun[]) {
  const remaining = new Map(flows.map((flow) => [flow.id, flow]));
  const rows: { flow: FlowDefinition; run?: RecentFlowRun }[] = [];
  for (const run of runs) {
    const flow = remaining.get(run.flowId);
    if (!flow) continue;
    rows.push({ flow, run });
    remaining.delete(flow.id);
    if (rows.length === 3) return rows;
  }
  for (const flow of remaining.values()) {
    rows.push({ flow });
    if (rows.length === 3) break;
  }
  return rows;
}

export function RecentFlows({ active, workspaceId, flows, onOpen }: {
  active: boolean;
  workspaceId: string;
  flows: FlowDefinition[];
  onOpen: (flow: FlowDefinition, runId?: string) => void;
}) {
  const { t } = useI18n();
  const recent = useQuery({
    queryKey: ["flow-recent-runs", workspaceId],
    enabled: active,
    queryFn: () => listRecentFlowRuns(workspaceId),
    refetchInterval: (query) => query.state.data?.some((run) => run.status === "running") ? 2000 : false,
    retry: false,
  });
  if (recent.isPending) return <p role="status">{t("flow.loading")}</p>;
  const rows = recentRows(flows, recent.isError ? [] : recent.data);
  return <>
    {recent.isError && <p role="status">{t("flow.recent.failed")} <Button size="sm" variant="ghost" onClick={() => void recent.refetch()}>{t("flow.retry")}</Button></p>}
    <ul className="divide-y divide-[var(--u-color-border)] border-y border-[var(--u-color-border)]" aria-label={t("flow.recent.title")}>
      {rows.map(({ flow, run }) => (
        <li key={flow.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
          <div className="min-w-0 flex-1 basis-64 space-y-1">
            <h3 title={flow.name} className="truncate text-[13px] font-medium text-[var(--u-color-text)]">{flow.name} · r{flow.revision}</h3>
            {run ? <>
              <div className="flex flex-wrap items-center gap-2">
                <RunTime value={run.startedAt} />
                <span>{t("flow.results.execution")}</span>
                <RunStatusBadge status={flowDisplayStatus(run)} />
                <span>{summarizeMatches(run.conditions, run.otherChecks, t)}</span>
              </div>
              {run.definitionRevision !== flow.revision && <p className="text-[var(--u-color-warning-text)]">
                {t("flow.recent.changed", { previous: run.definitionRevision, current: flow.revision })}
              </p>}
            </> : <p>{t("flow.recent.edited")}</p>}
          </div>
          <div className="flex flex-wrap gap-1">
            {run && <Button size="sm" variant="secondary" aria-label={t("flow.recent.viewName", { name: flow.name })}
              onClick={() => onOpen(flow, run.id)}>{t("flow.recent.view")}</Button>}
            <Button size="sm" variant="ghost" aria-label={t("flow.recent.editName", { name: flow.name })}
              onClick={() => onOpen(flow)}>{t("flow.recent.edit")}</Button>
          </div>
        </li>
      ))}
    </ul>
    <p>{t("flow.recent.hint")}</p>
  </>;
}
