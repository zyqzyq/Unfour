import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, Upload } from "lucide-react";
import { importApiCollection, previewApiCollectionImport, type OpenApiImportTarget } from "@unfour/command-client";
import {
  useFeedback,
  useFeedbackErrorHandler,
  useI18n,
  Button, Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle, IconButton,
} from "@unfour/ui";

export function ApiCollectionToolbarActions({
  createPending,
  onCreate,
  workspaceId,
  onImported,
}: {
  createPending: boolean;
  onCreate: () => void;
  workspaceId: string;
  onImported: (id: string) => void;
}) {
  const { t } = useI18n();
  const feedback = useFeedback();
  const handleError = useFeedbackErrorHandler();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Awaited<ReturnType<typeof previewApiCollectionImport>>>(null);
  const previewMutation = useMutation({
    mutationFn: () => previewApiCollectionImport(workspaceId),
    onSuccess: setPending,
    onError: (error) => handleError(error, { key: "feedback.api.collectionImportFailed" }),
  });
  const importMutation = useMutation({
    mutationFn: () => importApiCollection(workspaceId, pending?.content ?? ""),
    onSuccess: (result) => {
      if (!result.imported || !result.collection) {
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["api-collections", workspaceId] });
      queryClient.invalidateQueries({
        queryKey: ["api-collection-folders", workspaceId],
      });
      queryClient.invalidateQueries({ queryKey: ["api-saved", workspaceId] });
      onImported(result.collection.id);
      setPending(null);
      feedback.success(
        t("api.collection.importSuccess", {
          folderCount: result.folderCount,
          name: result.collection.name,
          requestCount: result.requestCount,
        }),
      );
    },
    onError: (error) =>
      handleError(error, { key: "feedback.api.collectionImportFailed" }),
  });

  return (
    <div className="flex items-center gap-0.5">
      <IconButton
        label={t("api.collection.import")}
        size="compact"
        disabled={importMutation.isPending || previewMutation.isPending}
        onClick={() => previewMutation.mutate()}
      >
        <Upload size={14} />
      </IconButton>
      <Dialog open={pending !== null} onOpenChange={(open) => !open && !importMutation.isPending && setPending(null)}>
        <DialogContent title={t("exchange.preview")}>
          <DialogHeader><DialogTitle>{t("exchange.preview")}</DialogTitle></DialogHeader>
          <DialogBody>
            <p>{t(`exchange.collection.${pending?.preview.format ?? "unfour"}`)} · {pending?.preview.name}</p>
            {pending?.preview.conflict && <p>{t("exchange.collectionTargetName", { name: pending.preview.targetName })}</p>}
            <p>{t("exchange.counts", { folders: pending?.preview.folderCount ?? 0, requests: pending?.preview.requestCount ?? 0, scripts: pending?.preview.scriptCount ?? 0 })}</p>
            <p>{t("exchange.variables")}: {pending?.preview.variables.join(", ") || t("exchange.none")}</p>
            {!!pending?.preview.targets?.length && <ImportTargets targets={pending.preview.targets} />}
            <ul className="max-h-48 overflow-auto text-[12px] text-[var(--u-color-text-muted)]">
              {pending?.preview.warnings.map((warning) => <li key={warning}>{t(`exchange.warnings.${warning}`)}</li>)}
            </ul>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" disabled={importMutation.isPending} onClick={() => setPending(null)}>{t("api.save.cancel")}</Button>
            <Button disabled={importMutation.isPending} onClick={() => importMutation.mutate()}>{t("exchange.import")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <IconButton
        label={t("api.collection.new")}
        size="compact"
        disabled={createPending}
        onClick={onCreate}
      >
        <Plus size={14} />
      </IconButton>
    </div>
  );
}

function ImportTargets({ targets }: { targets: OpenApiImportTarget[] }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(100);
  return (
    <section className="my-3 space-y-1">
      <h3 className="font-medium">{t("exchange.targets.title")}</h3>
      <ul className="max-h-52 divide-y divide-[var(--u-color-border)] overflow-auto rounded-[var(--u-radius-md)] border border-[var(--u-color-border)] text-[12px]">
        {targets.slice(0, visible).map((target, index) => (
          <li key={index} className="space-y-0.5 px-2.5 py-2 [overflow-wrap:anywhere]">
            <p className="font-mono">{target.method} {target.path}</p>
            <p>
              <span className="text-[var(--u-color-text-muted)]">{t(`exchange.targets.source.${target.source}`)} · </span>
              {target.origin ?? <span className="text-[var(--u-color-warning-text)]">{t("exchange.targets.unresolved")}</span>}
            </p>
            <div className="text-[var(--u-color-warning-text)] empty:hidden">
              {target.source === "original" && target.serverCount > 0 && <p>{t("exchange.targets.override")}</p>}
              {target.source !== "original" && target.serverCount > 1 && <p>{t("exchange.targets.multiple", { count: target.serverCount })}</p>}
              {target.pathParameters.length > 0 && <p>{t("exchange.targets.parameters", { names: target.pathParameters.join(", ") })}</p>}
              {target.reviewScripts && <p>{t("exchange.targets.scripts")}</p>}
              {target.reviewAuth && <p>{t("exchange.targets.auth")}</p>}
            </div>
          </li>
        ))}
        {visible < targets.length && (
          <li className="p-1">
            <Button type="button" variant="ghost" size="sm" onClick={() => setVisible(visible + 100)}>
              {t("exchange.targets.more")}
            </Button>
          </li>
        )}
      </ul>
    </section>
  );
}
