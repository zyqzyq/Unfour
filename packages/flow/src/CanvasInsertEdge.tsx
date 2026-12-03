import { useContext } from "react";
import { BaseEdge, getBezierPath, type EdgeProps } from "@xyflow/react";
import { Plus } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, useI18n } from "@unfour/ui";

import { CanvasInsertion } from "./canvasInsertion";

export function CanvasInsertEdge(props: EdgeProps) {
  const { t } = useI18n();
  const { disabled, insert } = useContext(CanvasInsertion);
  const [path] = getBezierPath(props);
  const branch = props.sourceHandleId === "true" || props.sourceHandleId === "false";
  return <>
    <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} style={props.style} />
    {/* Anchor the button on the hit path itself. The two branch controls stay
        near their distinct outlets even when the paths share a destination. */}
    <foreignObject width={32} height={32} className="flow-edge-anchor" style={{
      offsetPath: `path("${path}")`, offsetDistance: branch ? "min(30%, 40px)" : "50%",
    }}>
      <div className="nodrag nopan grid h-full place-items-center" onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="flow-edge-button !h-6 !w-6 !rounded-full !p-0 shadow-[var(--u-shadow-sm)]"
              disabled={disabled} aria-label={`${t("flow.canvas.add")} · ${props.data?.description ?? props.id}`} title={t("flow.canvas.add")}>
              <Plus size={12} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {["api", "database", "redis", "ssh", "condition", "waitUntil", "wait"].map((kind) => (
              <DropdownMenuItem key={kind} onSelect={() => insert(props.id, kind)}>{t(`flow.${kind}`)}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </foreignObject>
  </>;
}
