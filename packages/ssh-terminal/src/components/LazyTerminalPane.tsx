import { lazy, Suspense, useState, type ComponentProps } from "react";
import { LoadingState } from "@unfour/ui";

const TerminalPane = lazy(() => import("./TerminalPane").then((module) => ({ default: module.TerminalPane })));

/** Load xterm on the first visible pane and retain its parser and scrollback on hide. */
export function LazyTerminalPane(props: ComponentProps<typeof TerminalPane>) {
  const visible = props.paintActive !== false;
  const [opened, setOpened] = useState(visible);
  if (!opened && !visible) return null;
  if (!opened) setOpened(true);
  return <Suspense fallback={<LoadingState className="min-h-0 flex-1" />}>
    <TerminalPane {...props} />
  </Suspense>;
}
