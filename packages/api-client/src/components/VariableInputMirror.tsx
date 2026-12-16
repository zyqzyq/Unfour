import { Fragment, useLayoutEffect, useRef, type RefObject } from "react";
import type { VariableToken } from "../model/variable-tokens";

export type VariableMirror = { viewport: HTMLSpanElement; syncScroll: () => boolean };

export function VariableInputMirror({ input, mirrorRef, tokens, value, password, close }: {
  input: RefObject<HTMLInputElement | null>;
  mirrorRef: RefObject<VariableMirror | null>;
  tokens: VariableToken[];
  value: string;
  password: boolean;
  close: () => void;
}) {
  const clip = useRef<HTMLSpanElement>(null);
  const track = useRef<HTMLSpanElement>(null);
  // The input owns editing, selection and scrolling. The clipped, inert mirror
  // supplies inline boxes for the same glyph runs without intercepting events.
  useLayoutEffect(() => {
    const node = input.current, viewport = clip.current, line = track.current;
    if (!node || !viewport || !line) return;
    let previousWidth = node.clientWidth;
    let scrollLeft: number | undefined;
    const syncScroll = () => {
      if (scrollLeft === node.scrollLeft) return false;
      scrollLeft = node.scrollLeft;
      line.style.transform = `translateX(${-scrollLeft}px)`;
      return true;
    };
    const sync = () => {
      if (node.clientWidth !== previousWidth) close();
      previousWidth = node.clientWidth;
      syncScroll();
      alignMirror(node, viewport, line);
    };
    // A pointer event can already have measured the new position in this frame.
    const scroll = () => { if (syncScroll()) close(); };
    sync();
    mirrorRef.current = { viewport, syncScroll };
    node.addEventListener("scroll", scroll);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(node);
    return () => {
      mirrorRef.current = null;
      observer?.disconnect();
      node.removeEventListener("scroll", scroll);
    };
  }, [input, mirrorRef, value, password, close]);

  const mirrorText = (text: string) => password ? "•".repeat(Array.from(text).length) : text;
  function literal(start: number, end: number) {
    if (start === end) return null;
    return password ? mirrorText(value.slice(start, end))
      : <span className="inline-block" data-literal-start={start} data-literal-end={end} />;
  }
  return <span aria-hidden="true" ref={clip}
    className="pointer-events-none absolute inset-y-0 flex items-center overflow-hidden text-transparent">
    <span ref={track} className="block w-max shrink-0 whitespace-pre">
      {tokens.map((token, i) => <Fragment key={token.start}>
        {literal(i === 0 ? 0 : tokens[i - 1].end, token.start)}
        <span data-variable-token={token.key} data-index={i}
          className="underline decoration-[var(--u-color-primary)] decoration-dotted underline-offset-[3px]">
          {mirrorText(value.slice(token.start, token.end))}
        </span>
      </Fragment>)}
      {literal(tokens[tokens.length - 1].end, value.length)}
    </span>
  </span>;
}

function alignMirror(node: HTMLInputElement, viewport: HTMLElement, line: HTMLElement) {
  const style = getComputedStyle(node);
  viewport.style.left = `calc(${style.borderLeftWidth} + ${style.paddingLeft})`;
  viewport.style.right = `calc(${style.borderRightWidth} + ${style.paddingRight})`;
  viewport.style.font = style.font;
  viewport.style.letterSpacing = style.letterSpacing;
  viewport.style.direction = style.direction;
  // Raw gaps can contain URL credentials or inline secrets, even before the
  // field name has been resolved. Keep only their measured widths in the DOM.
  const gaps = line.querySelectorAll<HTMLElement>("[data-literal-start]");
  if (!gaps.length) return;
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return;
  measure.font = style.font;
  measure.letterSpacing = style.letterSpacing;
  for (const gap of gaps) {
    const literal = node.value.slice(Number(gap.dataset.literalStart), Number(gap.dataset.literalEnd));
    gap.style.width = `${measure.measureText(literal).width}px`;
  }
}
