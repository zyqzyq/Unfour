/** Poll the desktop display. A restored window catches up immediately. */
export function pollVisibleStatus(refresh: () => void, onResume = refresh) {
  let timer: number | undefined;
  function schedule() {
    window.clearInterval(timer);
    if (document.visibilityState !== "hidden") timer = window.setInterval(refresh, 15_000);
  }
  function visibilityChanged() {
    schedule();
    if (document.visibilityState !== "hidden") onResume();
  }
  schedule();
  document.addEventListener("visibilitychange", visibilityChanged);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", visibilityChanged);
  };
}
