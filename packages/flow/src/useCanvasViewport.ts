import { useEffect, useRef } from "react";
import type { Edge, ReactFlowInstance } from "@xyflow/react";
import type { CanvasNode } from "./canvasGraph";

// The inspector takes space from the right or bottom of the canvas. Measure
// that remaining space after the split, also when the window is resized.
export function useCanvasViewport(instance: ReactFlowInstance<CanvasNode, Edge> | null, selected: string | null) {
  const viewport = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  useEffect(() => {
    const element = viewport.current;
    if (!element || !instance || !selected) return;
    let frame = 0;
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (draggingRef.current || !element.clientWidth || !element.clientHeight) return;
        const node = instance.getNode(selected);
        if (!node?.measured?.width || !node.measured.height) return;
        const view = instance.getViewport();
        const { x, y } = node.position;
        const { width, height } = node.measured;
        const margin = 20;
        const availableZoom = Math.min((element.clientWidth - margin * 2) / width, (element.clientHeight - margin * 2) / height);
        const zoom = Math.min(Math.max(view.zoom, 1), availableZoom);
        const left = x * view.zoom + view.x;
        const top = y * view.zoom + view.y;
        if (view.zoom >= Math.min(0.9, availableZoom) && left >= margin && top >= margin &&
          left + width * view.zoom <= element.clientWidth - margin && top + height * view.zoom <= element.clientHeight - margin) return;
        void instance.setCenter(x + width / 2, y + height / 2, { zoom });
      });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(element);
    reveal();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [instance, selected]);
  return { viewport, draggingRef };
}
