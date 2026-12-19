import { responseCookies } from "./response-tab-helpers";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Ban, Check, Clock3, Copy, HardDrive, Send } from "lucide-react";
import { Button, IconButton, useI18n } from "@unfour/ui";
import { formatByteSize } from "../request-utils";
import {
  deriveTabResponseState,
  type ApiRequestTab,
} from "../model/request-tabs";
import type { ResponseTab } from "../model/types";
import { CompactTabs } from "./api-tab-layout";
import { ScriptConsoleView, ScriptTestsView } from "./ScriptResults";
import {
  KeyValueReadout,
  RequestSnapshot,
  ResponseBodyView,
  ResponsePaneState,
  ResponseFailureState,
  PostResponseStatus,
  ResponseStatus,
  ResponseSendNotice,
  ResponseTiming,
  SendingState,
} from "./response-tab-views";

export function ResponseTabs({
  idleContent,
  onOpenAuthSettings,
  onResponseTabChange,
  onRetry,
  tab,
}: {
  idleContent?: ReactNode;
  onOpenAuthSettings: () => void;
  onResponseTabChange: (tab: ResponseTab) => void;
  onRetry: () => void;
  tab: ApiRequestTab;
}) {
  const { t } = useI18n();
  const responseState = deriveTabResponseState(tab);
  const body = tab.response?.body;
  const bodyBytes = useMemo(() => body ? new TextEncoder().encode(body).length : 0, [body]);
  const execution = tab.execution;
  const showResponseTabs =
    tab.sending || Boolean(tab.response) || Boolean(tab.lastRequest) || Boolean(execution);
  const canRetry = Boolean(tab.draft.url.trim()) && !tab.sending;
  const scriptTestCount = execution
    ? execution.preRequest.tests.length + execution.postResponse.tests.length
    : 0;
  const consoleCount = execution
    ? execution.preRequest.console.length + execution.postResponse.console.length
    : 0;
  const isScriptTab = tab.responseTab === "tests" || tab.responseTab === "console";

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--u-color-canvas)]">
      <div className="flex min-h-[var(--u-size-tabbar)] shrink-0 flex-wrap items-center gap-2 border-b border-[var(--u-color-border)] bg-[var(--u-color-surface)] px-3 py-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--u-color-text-muted)]">
          {t("api.response.title")}
        </span>
        <ResponseStatus response={tab.response} state={responseState} />
        <PostResponseStatus result={execution?.postResponse} />
        {tab.response && (
          <div className="ml-auto flex items-center gap-2 font-mono text-[11px] text-[var(--u-color-text-muted)]">
            <span className="flex items-center gap-1.5 rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] bg-[var(--u-color-canvas)] px-2 py-1">
              <Clock3 aria-hidden="true" size={11} />
              {tab.response.durationMs}ms
            </span>
            <span className="flex items-center gap-1.5 rounded-[var(--u-radius-sm)] border border-[var(--u-color-border)] bg-[var(--u-color-canvas)] px-2 py-1">
              <HardDrive aria-hidden="true" size={11} />
              {formatByteSize(bodyBytes)}
            </span>
            <CopyResponseBody key={`${tab.id}:${tab.response.historyId}`} body={tab.response.body} />
          </div>
        )}
      </div>
      {showResponseTabs && (
        <CompactTabs
          active={tab.responseTab}
          className="h-[38px] border-b bg-[var(--u-color-canvas)]"
          items={[
            { id: "body", label: t("api.response.tabs.body") },
            {
              id: "headers",
              label: t("api.response.tabs.headers"),
              meta: tab.response?.headers.length ?? 0,
            },
            {
              id: "cookies",
              label: t("api.response.tabs.cookies"),
              meta: responseCookies(tab.response).length,
            },
            { id: "timing", label: t("api.response.tabs.timing") },
            { id: "request", label: t("api.response.tabs.request") },
            { id: "tests", label: t("api.response.tabs.tests"), meta: scriptTestCount },
            { id: "console", label: t("api.response.tabs.console"), meta: consoleCount },
          ]}
          onChange={onResponseTabChange}
        />
      )}
      <ResponseSendNotice tab={tab} canRetry={canRetry} onRetry={onRetry} />
      <div className="min-h-0 flex-1 select-text overflow-hidden bg-[var(--u-color-canvas)]">
        <ExecutionProgress
          cancelledMessage={tab.sendErrorCode === "API_CANCELLED" ? tab.sendError : null}
          isScriptTab={isScriptTab}
          responseState={responseState}
          responseTab={tab.responseTab}
        />
        {responseState === "idle" && tab.responseTab !== "request" && !isScriptTab && (
          <IdleResponse canRetry={canRetry} onRetry={onRetry}>{idleContent}</IdleResponse>
        )}
        {(responseState === "network" ||
          responseState === "timeout" ||
          responseState === "failed") &&
          tab.responseTab !== "request" && !isScriptTab && (
          <ResponseFailureState canRetry={canRetry} onRetry={onRetry} responseState={responseState} sendError={tab.sendError} />
        )}
        {(responseState === "pre-script-error" || responseState === "pre-script-timeout") &&
          !isScriptTab &&
          tab.responseTab !== "request" && (
            <ResponsePaneState
              description={
                execution?.preRequest.error?.message ?? t("api.scripts.unknownError")
              }
              icon={<AlertCircle size={24} />}
              title={
                responseState === "pre-script-timeout"
                  ? t("api.scripts.preTimeoutTitle")
                  : t("api.scripts.preErrorTitle")
              }
              tone="error"
            >
              <Button
                disabled={!canRetry}
                onClick={onRetry}
                size="sm"
                type="button"
                variant="outline"
              >
                {t("api.response.retry")}
              </Button>
            </ResponsePaneState>
          )}
        {responseState !== "sending" && responseState !== "cancelling" && tab.responseTab === "request" && (
          <RequestSnapshot request={tab.lastRequest} />
        )}
        {responseState !== "sending" &&
          !tab.sendError &&
          tab.responseTab === "body" && (
            <ResponseBodyView
              bodyBytes={bodyBytes}
              onOpenAuthSettings={onOpenAuthSettings}
              response={tab.response}
            />
          )}
        {!tab.sendError && tab.responseTab === "headers" && (
          <KeyValueReadout
            emptyLabel={t("api.response.noHeaders")}
            items={tab.response?.headers ?? []}
          />
        )}
        {!tab.sendError && tab.responseTab === "cookies" && (
          <KeyValueReadout
            emptyLabel={t("api.response.noCookies")}
            items={responseCookies(tab.response)}
          />
        )}
        {!tab.sendError && tab.responseTab === "timing" && (
          <ResponseTiming bodyBytes={bodyBytes} response={tab.response} />
        )}
        {execution && tab.responseTab === "tests" && (
          <ScriptTestsView post={execution.postResponse} pre={execution.preRequest} />
        )}
        {execution && tab.responseTab === "console" && (
          <ScriptConsoleView post={execution.postResponse} pre={execution.preRequest} />
        )}
      </div>
    </section>
  );
}

function IdleResponse({ canRetry, children, onRetry }: {
  canRetry: boolean;
  children?: ReactNode;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  if (children) {
    return <div className="flex h-full flex-col justify-center-safe overflow-y-auto p-3">{children}</div>;
  }
  return (
    <ResponsePaneState
      description={t("api.response.emptyDescription")}
      icon={<Send size={24} />}
      title={t("api.response.emptyTitle")}
      tone="empty"
    >
      <Button disabled={!canRetry} onClick={onRetry} size="sm" type="button" variant="outline">
        <Send size={13} />
        {t("api.actions.send")}
        <span className="ml-1 flex items-center gap-0.5">
          <kbd className="rounded border border-[var(--u-color-border)] bg-[var(--u-color-surface-muted)] px-1 text-[10px]">
            Ctrl
          </kbd>
          <kbd className="rounded border border-[var(--u-color-border)] bg-[var(--u-color-surface-muted)] px-1 text-[10px]">
            Enter
          </kbd>
        </span>
      </Button>
    </ResponsePaneState>
  );
}

function CopyResponseBody({ body }: { body: string }) {
  const { t } = useI18n();
  const writing = useRef(false);
  const [status, setStatus] = useState<"idle" | "pending" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    if (writing.current) return;
    writing.current = true;
    setStatus("pending");
    try {
      await navigator.clipboard.writeText(body);
      setStatus("copied");
    } catch {
      setStatus("failed");
    } finally {
      writing.current = false;
    }
  }

  return (
    <>
      <span role="status" className={status === "failed" ? "text-[var(--u-color-danger)]" : "sr-only"}>
        {status === "failed" && t("api.response.copyBodyFailed")}
        {status === "copied" && t("api.response.bodyCopied")}
      </span>
      <IconButton
        aria-busy={status === "pending"}
        aria-disabled={status === "pending"}
        className="aria-disabled:opacity-50"
        label={t("api.response.copyBody")}
        onClick={() => void copy()}
        size="compact"
        tooltip={status === "copied" ? t("api.response.bodyCopied") : undefined}
        tooltipAlign="end"
      >
        {status === "copied" ? <Check size={14} /> : <Copy size={14} />}
      </IconButton>
    </>
  );
}

function ExecutionProgress({
  cancelledMessage,
  isScriptTab,
  responseState,
  responseTab,
}: {
  cancelledMessage: string | null;
  isScriptTab: boolean;
  responseState: ReturnType<typeof deriveTabResponseState>;
  responseTab: ResponseTab;
}) {
  const { t } = useI18n();
  if (responseState === "sending") return <SendingState />;
  if (responseState === "cancelling") return <SendingState cancelling />;
  if (responseState !== "cancelled") return null;
  if (responseTab === "request" || isScriptTab) {
    return cancelledMessage && <p role="status" className="px-3 py-2 text-xs">{cancelledMessage}</p>;
  }
  return (
    <ResponsePaneState
      description={cancelledMessage ?? t("api.response.cancelledDescription")}
      icon={<Ban size={24} />}
      title={t("api.response.cancelledTitle")}
      tone="empty"
    />
  );
}
