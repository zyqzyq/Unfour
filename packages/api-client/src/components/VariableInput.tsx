import {
  useCallback, useContext, useEffect, useId, useMemo, useRef,
  useState, type ComponentProps, type RefObject,
} from "react";
import { Input, useI18n } from "@unfour/ui";
import { variableTokens } from "../model/variable-tokens";
import { VariableInputMirror } from "./VariableInputMirror";
import { VariablePreviewCard } from "./VariablePreviewCard";
import { VariablePreviewContext } from "./variable-preview-context";

type Token = ReturnType<typeof variableTokens>[number];
type Hit = { token: Token; anchor: DOMRect; keyboard: boolean; scope: object };

export function VariableInput({
  value, kind = "field", fieldKey, sensitiveField, sensitiveFieldKey, inputRef, wrapperClassName, previewEnabled = true, ...props
}: Omit<ComponentProps<typeof Input>, "value" | "ref"> & {
  value: string;
  kind?: "url" | "field";
  fieldKey?: string;
  sensitiveField?: boolean;
  sensitiveFieldKey?: string;
  previewEnabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  wrapperClassName?: string;
}) {
  const context = useContext(VariablePreviewContext);
  const { t } = useI18n();
  const localRef = useRef<HTMLInputElement>(null);
  const input = inputRef ?? localRef;
  const clip = useRef<HTMLSpanElement>(null);
  const composing = useRef(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [candidate, setHit] = useState<Hit | null>(null);
  const [ready, setReady] = useState<Hit | null>(null);
  const tipId = useId();
  const tokens = useMemo(() => variableTokens(value, kind), [value, kind]);
  const marked = !!context && previewEnabled && tokens.length > 0;
  const password = props.type === "password";
  const scope = useMemo(() => ({ context, tokens, fieldKey, sensitiveField, sensitiveFieldKey, password, marked }),
    [context, tokens, fieldKey, sensitiveField, sensitiveFieldKey, password, marked]);
  const hit = candidate?.scope === scope ? candidate : null;
  if (candidate && !hit) {
    setHit(null);
    setReady(null);
  }

  const stay = useCallback(() => clearTimeout(leaveTimer.current), []);
  const close = useCallback(() => { stay(); setHit(null); setReady(null); }, [stay]);
  function leave() {
    stay();
    leaveTimer.current = setTimeout(close, 160);
  }
  useEffect(() => stay, [stay]);
  useEffect(() => {
    if (!hit || hit.keyboard) return;
    const timer = setTimeout(() => setReady(hit), 180);
    return () => clearTimeout(timer);
  }, [hit]);
  useEffect(() => {
    if (!hit) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    const scroll = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('[role="tooltip"]'))) close();
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    document.addEventListener("visibilitychange", close);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      document.removeEventListener("visibilitychange", close);
    };
  }, [hit, close]);

  function locate(x?: number, y?: number) {
    const node = input.current, viewport = clip.current;
    if (!node || !viewport || composing.current ||
        (document.activeElement === node && node.selectionStart !== node.selectionEnd)) return close();
    if (hit && x !== undefined && y !== undefined && x >= hit.anchor.left && x < hit.anchor.right &&
        y >= hit.anchor.top && y <= hit.anchor.bottom + 3) {
      stay();
      return;
    }
    const bounds = viewport.getBoundingClientRect();
    if (x !== undefined && (x < bounds.left || x >= bounds.right)) return close();
    for (const marker of viewport.querySelectorAll<HTMLElement>("[data-variable-token]")) {
      const token = tokens[Number(marker.dataset.index)];
      const rect = marker.getBoundingClientRect();
      const left = Math.max(rect.left, bounds.left), right = Math.min(rect.right, bounds.right);
      if (right <= left) continue;
      const caret = node.selectionStart;
      const matches = x === undefined ? caret !== null && token.start <= caret && caret < token.end
        : x >= left && x < right && y !== undefined && y >= rect.top && y <= rect.bottom + 3;
      if (matches) {
        stay();
        if (hit?.token !== token || (x === undefined && !hit.keyboard)) {
          setHit({ token, scope, anchor: new DOMRect(left, rect.top, right - left, rect.height), keyboard: x === undefined });
        }
        return;
      }
    }
    if (hit) close();
  }

  const open = context && hit && (hit.keyboard || hit === ready);
  const key = hit?.token.fieldKey ?? fieldKey;
  return <span className={`relative block min-w-0 ${wrapperClassName ?? ""}`}>
    <Input {...props} ref={input} value={value}
      aria-description={marked ? t("api.variablePreview.hint") : undefined}
      aria-keyshortcuts={marked ? "Alt+ArrowDown" : undefined} aria-describedby={open ? tipId : undefined}
      onPointerMove={(event) => {
        if (marked && event.pointerType !== "touch" && !event.buttons) locate(event.clientX, event.clientY);
      }}
      onPointerLeave={() => { if (open) leave(); else if (hit) close(); }}
      onPointerDown={close} onBlur={close}
      onScroll={close}
      onCompositionStart={() => { composing.current = true; close(); }}
      onCompositionEnd={() => { composing.current = false; }}
      onKeyDown={(event) => {
        if (marked && !composing.current && !event.nativeEvent.isComposing && event.keyCode !== 229 &&
            event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key === "ArrowDown") {
          event.preventDefault();
          locate();
        } else close();
      }}
    />
    {marked && <VariableInputMirror input={input} clip={clip} value={value} tokens={tokens}
      sensitiveField={sensitiveField} password={password} close={close} />}
    {open && <VariablePreviewCard key={hit.token.start} anchor={hit.anchor} beforeScript={context.beforeScript}
      close={close} id={tipId} onEnter={stay} onLeave={leave}
      name={hit.token.key} workspaceId={context.workspaceId}
      read={() => context.read({ key: hit.token.key, fieldKey: key, sensitiveField,
        sensitiveFieldKey: kind === "url" ? context.sensitiveQueryKey : sensitiveFieldKey })} />}
  </span>;
}
