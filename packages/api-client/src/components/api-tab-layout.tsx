import type { ReactNode } from "react";
import { cn } from "@unfour/ui";

export function CompactTabs<T extends string>({
  active,
  className,
  items,
  onChange,
}: {
  active: T;
  className?: string;
  items: Array<{ id: T; label: string; meta?: number }>;
  onChange: (tab: T) => void;
}) {
  return (
    <div
      className={cn(
        "flex h-[var(--u-size-tabbar)] shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--u-color-border)] bg-[var(--u-color-canvas)] px-3",
        className,
      )}
    >
      {items.map((item) => (
        <button
          aria-pressed={active === item.id}
          className={cn(
            "relative flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--u-radius-md)] px-2 text-[12px] font-medium text-[var(--u-color-text-muted)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--u-color-focus)]",
            active === item.id
              ? "bg-[var(--u-color-primary-soft)] text-[var(--u-color-primary)]"
              : "hover:bg-[var(--u-color-surface-hover)] hover:text-[var(--u-color-text)]",
          )}
          key={item.id}
          onClick={() => onChange(item.id)}
          type="button"
        >
          <span className="truncate">{item.label}</span>
          {typeof item.meta === "number" && item.meta > 0 && (
            <span className="min-w-4 rounded-[var(--u-radius-sm)] bg-[color:color-mix(in_srgb,currentColor_9%,transparent)] px-1 text-center text-[10px] leading-4">
              {item.meta}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export function PaneScroll({ children }: { children: ReactNode }) {
  return <div className="h-full min-h-0 overflow-auto p-4">{children}</div>;
}
