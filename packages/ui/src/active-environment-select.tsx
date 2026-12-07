import { Check, ChevronDown, Settings2 } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Button } from "./button";
import { cn } from "./utils";
import { DropdownMenuContent, DropdownMenuItem } from "./menus";
import { useI18n } from "./i18n";

export type EnvironmentSelectItem = {
  id: string;
  name: string;
};

export function ActiveEnvironmentSelect({
  activeEnvironmentId,
  environments,
  description,
  onManage,
  onOpenChange,
  onSelect,
  pending = false,
}: {
  activeEnvironmentId: string | null;
  environments: EnvironmentSelectItem[];
  description?: string;
  onManage: () => void;
  onOpenChange?: (open: boolean) => void;
  onSelect: (environmentId: string | null) => void;
  pending?: boolean;
}) {
  const { t } = useI18n();
  const activeEnvironment = environments.find(
    (environment) => environment.id === activeEnvironmentId,
  );

  return (
    <DropdownMenu.Root onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <Button
          aria-label={t("variables.activeEnvironment")}
          aria-busy={pending}
          aria-description={description}
          className="max-w-[156px] justify-start gap-2 border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-2.5 font-medium shadow-none hover:bg-[var(--u-color-surface-hover)]"
          size="sm"
          title={[t("variables.environmentPrefix", {
            name: activeEnvironment?.name ?? t("variables.noEnvironment"),
          }), description].filter(Boolean).join("\n")}
          type="button"
          variant="outline"
        >
          <span
            className={cn(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              activeEnvironment
                ? "bg-[var(--u-color-primary)]"
                : "bg-[var(--u-color-text-soft)]",
            )}
          />
          <span className="min-w-0 truncate">
            {pending ? t("variables.environmentSwitching") : activeEnvironment?.name ?? t("variables.noEnvironment")}
          </span>
          <ChevronDown className="shrink-0 text-[var(--u-color-text-muted)]" size={12} />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-56 max-w-[calc(100vw-16px)] overflow-y-auto"
        sideOffset={6}
      >
        <DropdownMenu.Label className="px-2 py-1.5 text-[11px] font-semibold uppercase text-[var(--u-color-text-soft)]">
          {t("variables.environmentsGroup")}
        </DropdownMenu.Label>
        <EnvironmentItem
          active={activeEnvironmentId === null}
          label={t("variables.noEnvironment")}
          onSelect={() => onSelect(null)}
        />
        {environments.length > 0 && (
          <DropdownMenu.Separator className="my-1 h-px bg-[var(--u-color-border)]" />
        )}
        {environments.map((environment) => (
          <EnvironmentItem
            active={activeEnvironmentId === environment.id}
            key={environment.id}
            label={environment.name}
            onSelect={() => onSelect(environment.id)}
          />
        ))}
        <DropdownMenu.Separator className="my-1 h-px bg-[var(--u-color-border)]" />
        <DropdownMenuItem
          onSelect={onManage}
        >
          <Settings2 size={13} />
          {t("variables.manage")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu.Root>
  );
}

function EnvironmentItem({
  active,
  label,
  onSelect,
}: {
  active: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      aria-current={active}
      title={label}
      onSelect={onSelect}
    >
      <Check className={cn("shrink-0", active ? "text-current" : "text-transparent")} size={13} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </DropdownMenuItem>
  );
}
