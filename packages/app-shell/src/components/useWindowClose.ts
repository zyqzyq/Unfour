import { getCurrentWindow } from "@tauri-apps/api/window";
import { useLayoutEffect, useRef } from "react";
import { useFeedbackErrorHandler } from "@unfour/ui";
import { isTauriRuntime } from "./module-helpers";

/** Both the custom title bar and OS close requests go through this listener. */
export function useWindowClose(request: (close: () => void) => void) {
  const handleError = useFeedbackErrorHandler();
  const latest = useRef({ request, handleError });
  useLayoutEffect(() => { latest.current = { request, handleError }; });
  useLayoutEffect(() => {
    if (!isTauriRuntime()) return;
    const appWindow = getCurrentWindow();
    let disposed = false;
    let closing = false;
    let unlisten: (() => void) | undefined;
    const report = (error: unknown) => latest.current.handleError(error, { key: "app.leave.closeFailed" });
    const close = () => {
      if (disposed || closing) return;
      closing = true;
      // close() would re-enter the close-requested listener.
      void appWindow.destroy().catch((error) => {
        closing = false;
        report(error);
      });
    };
    void appWindow.onCloseRequested((event) => {
      event.preventDefault();
      if (!disposed && !closing) latest.current.request(close);
    }).then((remove) => {
      if (disposed) remove();
      else unlisten = remove;
    }).catch(report);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
}
