// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { SplitPane } from "./shell";
import { clampResizablePaneSize } from "./shell-utils";

vi.mock("react-resizable-panels", () => ({
  Group: ({ children, orientation, elementRef }: { children: React.ReactNode; orientation: string; elementRef: React.Ref<HTMLDivElement> }) => (
    <div data-panel-group orientation={orientation} ref={elementRef}>{children}</div>
  ),
  Panel: ({
    children,
    className,
    defaultSize,
    minSize,
  }: {
    children: React.ReactNode;
    className?: string;
    defaultSize?: number | string;
    minSize?: number | string;
  }) => (
    <div data-default-size={defaultSize} data-min-size={minSize} data-panel className={className}>
      {children}
    </div>
  ),
  Separator: ({ "aria-label": ariaLabel, className }: { "aria-label": string; className?: string }) => (
    <div aria-label={ariaLabel} className={className} data-panel-separator role="separator" />
  ),
}));

afterEach(cleanup);

describe("clampResizablePaneSize", () => {
  it("keeps resized shell pane widths within bounds", () => {
    expect(clampResizablePaneSize(180, 220, 420, 264)).toBe(220);
    expect(clampResizablePaneSize(320, 220, 420, 264)).toBe(320);
    expect(clampResizablePaneSize(460, 220, 420, 264)).toBe(420);
  });

  it("keeps the current width when the pointer measurement is invalid", () => {
    expect(clampResizablePaneSize(Number.NaN, 220, 420, 264)).toBe(264);
  });
});

describe("SplitPane", () => {
  it("retains measured constraints while hidden and applies the next visible resize", () => {
    let width = 1000;
    let notify!: (entries: { borderBoxSize: { inlineSize: number; blockSize: number }[] }[]) => void;
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, width, 600));
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: typeof notify) { notify = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      render(<SplitPane minPaneSize={200} resizable><section>Primary</section><section>Secondary</section></SplitPane>);
      const panel = screen.getByText("Primary").closest("[data-panel]");
      expect(panel).toHaveAttribute("data-min-size", "20%");
      bounds.mockClear();
      const constraints = [];
      for (width of [0, 1000, 800]) {
        act(() => notify([{ borderBoxSize: [{ inlineSize: width, blockSize: 600 }] }]));
        constraints.push(panel?.getAttribute("data-min-size"));
      }
      expect({ constraints, layoutReads: bounds.mock.calls.length }).toEqual({
        constraints: ["20%", "20%", "25%"], layoutReads: 0,
      });
    } finally { bounds.mockRestore(); vi.unstubAllGlobals(); }
  });
  it("renders resizable panes through the panel adapter", () => {
    render(
      <SplitPane resizable>
        <section>Primary</section>
        <section>Secondary</section>
      </SplitPane>,
    );

    expect(screen.getByText("Primary").closest("[data-panel]")).not.toBeNull();
    expect(screen.getByText("Secondary").closest("[data-panel]")).not.toBeNull();
    expect(screen.getByRole("separator", { name: /Resize horizontal split/ })).toBeInTheDocument();
  });

  it("passes split ratios to the adapter as percentages", () => {
    render(
      <SplitPane defaultRatio={62} minPaneSize={220} orientation="vertical" resizable>
        <section>SQL</section>
        <section>Results</section>
      </SplitPane>,
    );

    expect(screen.getByText("SQL").closest("[data-panel]")).toHaveAttribute("data-default-size", "62%");
    expect(screen.getByText("Results").closest("[data-panel]")).toHaveAttribute("data-default-size", "38%");
    expect(screen.getByText("SQL").closest("[data-panel]")).toHaveAttribute("data-min-size", "10%");
    expect(screen.getByRole("separator", { name: /Resize vertical split/ })).toBeInTheDocument();
  });
});
