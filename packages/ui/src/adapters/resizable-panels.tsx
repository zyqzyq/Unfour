import * as React from "react";
import { Panel, Group, Separator } from "react-resizable-panels";
import { cn } from "../utils";

export function ResizableSplitPane({
  children,
  className,
  defaultRatio,
  minPaneSize,
  onRatioChange,
  orientation,
}: {
  children: [React.ReactNode, React.ReactNode];
  className?: string;
  defaultRatio: number;
  minPaneSize: number;
  /** Optional controlled callback — receives the new ratio (0-100) on every resize. */
  onRatioChange?: (ratio: number) => void;
  orientation: "horizontal" | "vertical";
}) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const [totalSize, setTotalSize] = React.useState(0);
  const minSizePercent = totalSize > 0 ? Math.min((minPaneSize / totalSize) * 100, 45) : 10;
  const firstPaneSize = Math.min(Math.max(defaultRatio, minSizePercent), 100 - minSizePercent);
  const secondPaneSize = 100 - firstPaneSize;

  React.useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === "undefined") {
      return;
    }

    const updateSize = (size: number) => {
      // A kept-alive module has no box while hidden. Its last real constraints
      // still apply when the user returns to an unchanged workbench.
      if (size > 0) setTotalSize(size);
    };
    const measure = () => {
      const bounds = host.getBoundingClientRect();
      updateSize(orientation === "horizontal" ? bounds.width : bounds.height);
    };
    measure();
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize?.[0];
      if (box) updateSize(orientation === "horizontal" ? box.inlineSize : box.blockSize);
      else measure();
    });
    observer.observe(host, { box: "border-box" });
    return () => observer.disconnect();
  }, [orientation]);

  const handleDoubleClick = React.useCallback(() => {
    // Double-click resets to the default ratio
    onRatioChange?.(defaultRatio);
  }, [defaultRatio, onRatioChange]);

  return (
    <Group
      className={cn(
        "flex min-h-0 min-w-0 flex-1",
        orientation === "vertical" && "flex-col",
        className,
      )}
      orientation={orientation}
      elementRef={hostRef}
    >
      <Panel
        className="flex min-h-0 min-w-0"
        collapsible
        defaultSize={`${firstPaneSize}%`}
        minSize={`${minSizePercent}%`}
      >
        {children[0]}
      </Panel>
      <Separator
        aria-label={`Resize ${orientation === "horizontal" ? "horizontal" : "vertical"} split (double-click to reset)`}
        className={cn(
          "shrink-0 bg-[var(--u-color-border)] hover:bg-[var(--u-color-focus)] transition-colors duration-150",
          orientation === "horizontal" ? "w-px cursor-col-resize" : "h-px cursor-row-resize",
        )}
        onDoubleClick={handleDoubleClick}
      />
      <Panel
        className="flex min-h-0 min-w-0"
        collapsible
        defaultSize={`${secondPaneSize}%`}
        minSize={`${minSizePercent}%`}
      >
        {children[1]}
      </Panel>
    </Group>
  );
}
