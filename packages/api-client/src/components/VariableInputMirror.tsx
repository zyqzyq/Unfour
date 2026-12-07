import { Fragment, useLayoutEffect, useRef, type RefObject } from "react";
import type { VariableToken } from "../model/variable-tokens";

export function VariableInputMirror({ input, clip, tokens, value, sensitiveField, password, close }: {
  input: RefObject<HTMLInputElement | null>;
  clip: RefObject<HTMLSpanElement | null>;
  tokens: VariableToken[];
  value: string;
  sensitiveField?: boolean;
  password: boolean;
  close: () => void;
}) {
  const track = useRef<HTMLSpanElement>(null);
  // The input owns editing, selection and scrolling. The clipped, inert mirror
  // supplies inline boxes for the same glyph runs without intercepting events.
  useLayoutEffect(() => {
    const node = input.current, viewport = clip.current, line = track.current;
    if (!node || !viewport || !line) return;
    let previousWidth = node.clientWidth;
    const sync = () => {
      if (node.clientWidth !== previousWidth) close();
      previousWidth = node.clientWidth;
      alignMirror(node, viewport, line, Boolean(sensitiveField && !password));
    };
    const scroll = () => { line.style.transform = `translateX(${-node.scrollLeft}px)`; };
    sync();
    node.addEventListener("scroll", scroll);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(sync);
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      node.removeEventListener("scroll", scroll);
    };
  }, [input, clip, value, sensitiveField, password, close]);

  const mirrorText = (text: string) => password ? "•".repeat(Array.from(text).length) : text;
  function literal(start: number, end: number) {
    if (start === end) return null;
    return sensitiveField && !password
      ? <span className="inline-block" data-literal-start={start} data-literal-end={end} />
      : mirrorText(value.slice(start, end));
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

function alignMirror(node: HTMLInputElement, viewport: HTMLElement, line: HTMLElement, measureLiterals: boolean) {
  const style = getComputedStyle(node);
  viewport.style.left = `calc(${style.borderLeftWidth} + ${style.paddingLeft})`;
  viewport.style.right = `calc(${style.borderRightWidth} + ${style.paddingRight})`;
  viewport.style.font = style.font;
  viewport.style.letterSpacing = style.letterSpacing;
  viewport.style.direction = style.direction;
  line.style.transform = `translateX(${-node.scrollLeft}px)`;
  // The eye button can reveal the editable template. Literal credential
  // text must still never be copied into the preview's mirror DOM.
  if (measureLiterals) {
    const measure = document.createElement("canvas").getContext("2d");
    if (!measure) return;
    measure.font = style.font;
    measure.letterSpacing = style.letterSpacing;
    for (const gap of line.querySelectorAll<HTMLElement>("[data-literal-start]")) {
      const literal = node.value.slice(Number(gap.dataset.literalStart), Number(gap.dataset.literalEnd));
      gap.style.width = `${measure.measureText(literal).width}px`;
    }
  }
}
