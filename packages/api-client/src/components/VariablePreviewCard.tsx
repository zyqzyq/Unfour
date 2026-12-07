import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { WorkspaceVariablePreview } from "@unfour/command-client";
import { Popover, PopoverAnchor, PopoverContent, useI18n } from "@unfour/ui";

export function VariablePreviewCard({ anchor, beforeScript, close, id, name, onEnter, onLeave, read, workspaceId }: {
  anchor: DOMRect;
  beforeScript: boolean;
  close: () => void;
  id: string;
  name: string;
  read: () => Promise<WorkspaceVariablePreview>;
  workspaceId: string;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const { t } = useI18n();
  const session = useId();
  // Each opening reads a fresh snapshot. The desktop's existing cross-process
  // change clock can also refresh an open card without caching draft secrets.
  const [binding, setBinding] = useState<WorkspaceVariablePreview>();
  const query = useQuery({
    queryKey: ["api-variable-preview", workspaceId, session],
    queryFn: async ({ signal }) => {
      const result = await read();
      if (!signal.aborted) setBinding(result);
      // The shared query cache tracks invalidation only. Plaintext belongs to this card.
      return null;
    },
    meta: { cloudSyncWorkspaceId: workspaceId, localDataDomains: ["environments", "workspace-variables"] },
    gcTime: 0,
    retry: false,
    networkMode: "always",
  });
  const data = query.isSuccess && !query.isFetching ? binding : undefined;
  const source = data?.source === "environment"
    ? t("api.variablePreview.environment", { name: data.environmentName ?? "" })
    : data?.source && t(`api.variablePreview.${data.source}`);
  return <Popover open onOpenChange={(open) => { if (!open) close(); }}>
    <PopoverAnchor virtualRef={{ current: { getBoundingClientRect: () => anchor } }} />
    <PopoverContent align="start" side="bottom" collisionPadding={8} id={id} role="tooltip"
      className="w-max max-w-[min(26rem,calc(100vw-1rem))] space-y-1 px-3 py-2"
      onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}
      onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="break-all font-mono font-semibold">{name}</span>
        {source && <span className="break-words text-[var(--u-color-text-muted)]">{source}</span>}
      </div>
      <div className="max-h-[35vh] overflow-auto whitespace-pre-wrap break-all font-mono">
        {data ? data.state === "value" ? data.value : t(`api.variablePreview.${data.state}`)
          : t(query.isError ? "api.variablePreview.failed" : "api.variablePreview.loading")}
      </div>
      {data?.source && data.overriddenScopes?.map(scope =>
        <p className="text-[var(--u-color-text-muted)]" key={scope}>{t(`api.variablePreview.overrides.${scope}`)}</p>)}
      {beforeScript && <p className="text-[var(--u-color-text-muted)]">{t("api.variablePreview.beforeScript")}</p>}
    </PopoverContent>
  </Popover>;
}
