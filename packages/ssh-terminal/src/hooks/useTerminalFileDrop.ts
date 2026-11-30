import { useEffect, useState, type RefObject } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** Snapshot the transfer target before crossing the async native coordinate boundary. */
export function useTerminalFileDrop(
  host: RefObject<HTMLElement | null>,
  sessionKey: string | null,
  prepare: () => ((paths: string[]) => boolean) | null,
) {
  const [hover, setHover] = useState<"ready" | "unavailable" | null>(null);
  const [rejected, setRejected] = useState(false);
  useEffect(() => {
    if (!sessionKey) return;
    let alive = true;
    let sequence = 0;
    let clearHint: ReturnType<typeof setTimeout>;
    let unlisten: (() => void) | undefined;
    const listen = async () => {
      const appWindow = getCurrentWindow();
      const stop = await getCurrentWebview().onDragDropEvent(async ({ payload }) => {
        const eventNumber = ++sequence;
        if (!alive) return;
        if (payload.type === "leave") { setHover(null); return; }
        const drop = prepare();
        const region = host.current;
        if (!region) { setHover(null); return; }
        const inside = await hitsRegion(region, payload.position, appWindow);
        if (!alive || region !== host.current) return;
        // Native leave/over may follow the committed drop while scaleFactor
        // is pending. Those events only supersede hover feedback.
        if (eventNumber !== sequence && payload.type !== "drop") return;
        if (payload.type !== "drop") {
          setHover(inside ? (drop ? "ready" : "unavailable") : null);
          return;
        }
        setHover(null);
        if (inside && payload.paths.length && !drop?.(payload.paths)) {
          setRejected(true);
          clearTimeout(clearHint);
          clearHint = setTimeout(() => setRejected(false), 3000);
        }
      });
      if (alive) unlisten = stop;
      else stop();
    };
    void listen().catch(() => { /* Native drag/drop is unavailable in a browser. */ });
    return () => { alive = false; clearTimeout(clearHint); unlisten?.(); setHover(null); setRejected(false); };
  }, [sessionKey, host, prepare]);
  return sessionKey ? hover ?? (rejected ? "unavailable" : null) : null;
}

async function hitsRegion(region: HTMLElement, position: { x: number; y: number }, appWindow: ReturnType<typeof getCurrentWindow>) {
  let scale: number;
  try { scale = await appWindow.scaleFactor(); }
  catch { return false; }
  const x = position.x / scale;
  const y = position.y / scale;
  const rect = region.getBoundingClientRect();
  const hit = document.elementFromPoint(x, y);
  return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom && region.contains(hit);
}
