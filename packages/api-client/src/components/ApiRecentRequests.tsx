import { PanelLeftOpen } from "lucide-react";
import type { ApiSavedRequest } from "@unfour/command-client";
import { Button, useI18n } from "@unfour/ui";
import type { ApiOpenIntent } from "../model/types";
import { MethodMeta } from "./ApiTreeLabels";

export function ApiRecentRequests({ onExpandSidebar, onOpenIntent, requests }: {
  onExpandSidebar: () => void;
  onOpenIntent: (intent: ApiOpenIntent) => void;
  requests: ApiSavedRequest[];
}) {
  const { t } = useI18n();
  const recent = [...requests]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
    .slice(0, 3);

  return (
    <div className="mx-auto flex w-full max-w-[320px] flex-col items-center gap-2">
      {recent.length > 0 && (
        <div aria-label={t("api.sidebar.recent")} className="flex w-full flex-col gap-1" role="group">
          <span className="text-center text-[12px] font-medium text-[var(--u-color-text-muted)]">
            {t("api.sidebar.recent")}
          </span>
          {recent.map((request) => (
            <Button
              className="justify-start"
              key={request.id}
              onClick={() => onOpenIntent({ kind: "saved", nonce: Date.now(), requestId: request.id })}
              size="sm"
              title={request.name}
              type="button"
              variant="ghost"
            >
              <MethodMeta method={request.method} />
              <span className="truncate text-[var(--u-color-text)]">{request.name}</span>
            </Button>
          ))}
        </div>
      )}
      <Button onClick={onExpandSidebar} size="sm" type="button" variant="outline">
        <PanelLeftOpen size={14} />
        {t("api.sidebar.show")}
      </Button>
    </div>
  );
}
