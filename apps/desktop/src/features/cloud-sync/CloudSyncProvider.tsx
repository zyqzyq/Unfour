import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { replaceEqualDeep } from "@tanstack/react-query";
import { hasActiveEntitlement, CLOUD_SYNC_ENTITLEMENT } from "../account/accountEntitlement";
import { useAccount } from "../account/useAccount";
import {
  disableCloudSync,
  enableCloudSync,
  getCloudSyncStatus,
  getGlobalSyncEnabled,
  getLocalWorkspaces,
  replaceDeadLetterWithRemote,
  retryDeadLetterCurrentLocal,
  setGlobalSyncEnabled,
  syncErrorCode,
  syncNow,
} from "./syncApi";
import type { AccountStateSnapshot } from "../account/accountTypes";
import type { CloudSyncStatus, SyncWorkspaceTarget } from "./syncTypes";
import { CloudSyncContext } from "./useCloudSync";
import { pollVisibleStatus } from "./pollVisibleStatus";

function retryBlockCode(snapshot: AccountStateSnapshot | null | undefined): string | null {
  if (!snapshot) return "cloud_sync_account_changed";
  if (snapshot.account.kind === "error") return "cloud_sync_transport_failed";
  if (snapshot.account.kind !== "signedIn") return "cloud_sync_unauthorized";
  if (!hasActiveEntitlement(snapshot.account.profile.entitlements, CLOUD_SYNC_ENTITLEMENT)) {
    return "cloud_sync_entitlement_required";
  }
  if (snapshot.syncContext.kind === "error") return snapshot.syncContext.code;
  if (snapshot.syncContext.kind !== "ready") return "cloud_sync_context_unavailable";
  return null;
}

const ACCOUNT_SERVER_ERRORS = new Set(["internal_error", "not_ready"]);
const ACCOUNT_PROTOCOL_ERRORS = new Set(["invalid_api_response", "method_not_allowed", "not_found"]);

function refreshFailureCode(error: unknown): string {
  const code = syncErrorCode(error);
  if (["signed_out", "unauthorized", "desktop_session_expired"].includes(code)) {
    return "cloud_sync_unauthorized";
  }
  if (code === "entitlement_unavailable") return "cloud_sync_entitlement_required";
  if (code === "cloud_sync_account_changed") return code;
  if (code === "api_unavailable" || code === "api_timeout") return "cloud_sync_transport_failed";
  if (ACCOUNT_SERVER_ERRORS.has(code)) return "cloud_sync_server_unavailable";
  if (ACCOUNT_PROTOCOL_ERRORS.has(code)) return "cloud_sync_protocol_incompatible";
  if (code === "cloud_sync_failed") return "cloud_sync_transport_failed";
  return code.startsWith("cloud_sync_") ? code : "cloud_sync_request_rejected";
}

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const account = useAccount();
  const { refreshAccount } = account;
  const hasCloudSyncCapability = account.state.kind === "signedIn"
    && hasActiveEntitlement(account.state.profile.entitlements, CLOUD_SYNC_ENTITLEMENT);
  const available = hasCloudSyncCapability && account.syncContext.kind === "ready";
  const contextErrorCode = account.syncContext.kind === "error" ? account.syncContext.code : null;
  const [revision, setRevision] = useState(0);
  const [statuses, setStatuses] = useState<Map<string, CloudSyncStatus>>(new Map());
  const [workspaceErrors, setWorkspaceErrors] = useState<Map<string, string>>(new Map());
  const [globalEnabled, setGlobalEnabledState] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [requestErrorCode, setRequestErrorCode] = useState<string | null>(null);
  const [retryErrorCode, setRetryErrorCode] = useState<string | null>(null);
  const [enableTarget, setEnableTarget] = useState<SyncWorkspaceTarget | null>(null);
  const [detailTarget, setDetailTarget] = useState<SyncWorkspaceTarget | null>(null);
  const [cloudWorkspaceDialogOpen, setCloudWorkspaceDialogOpen] = useState(false);
  const [wasAvailable, setWasAvailable] = useState(available);
  const requestId = useRef(0);
  const fetching = useRef(false);
  const refreshOnReturn = useRef(false);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  const refreshStatus = useCallback(async function readStatus(background: boolean) {
    if (!available) {
      requestId.current += 1;
      fetching.current = false;
      setStatuses(new Map());
      setWorkspaceErrors(new Map());
      setGlobalEnabledState(null);
      setRequestErrorCode(null);
      setLoading(false);
      return;
    }
    if (background && fetching.current) return;
    const currentRequest = ++requestId.current;
    fetching.current = true;
    if (!background) {
      setLoading(true);
      setRequestErrorCode(null);
    }
    setRetryErrorCode(null);
    try {
      const [workspaceState, enabled] = await Promise.all([
        getLocalWorkspaces(),
        getGlobalSyncEnabled(),
      ]);
      if (currentRequest !== requestId.current) return;
      const results = await Promise.allSettled(
        workspaceState.workspaces.map((workspace) => getCloudSyncStatus(workspace.id)),
      );
      if (currentRequest !== requestId.current) return;
      const errors = new Map<string, string>();
      const successful = new Map<string, CloudSyncStatus>();
      workspaceState.workspaces.forEach((workspace, index) => {
        const result = results[index];
        if (result.status === "fulfilled") {
          successful.set(workspace.id, result.value);
        } else {
          errors.set(workspace.id, syncErrorCode(result.reason));
        }
      });
      setStatuses((previous) => {
        const next = new Map<string, CloudSyncStatus>();
        workspaceState.workspaces.forEach((workspace) => {
          const current = successful.get(workspace.id);
          const prior = previous.get(workspace.id);
          if (current) next.set(workspace.id, replaceEqualDeep(prior, current));
          else if (prior) next.set(workspace.id, prior);
        });
        return shareUnchangedMap(previous, next);
      });
      setWorkspaceErrors((previous) => shareUnchangedMap(previous, errors));
      setGlobalEnabledState(enabled);
      setRequestErrorCode(null);
    } catch (error) {
      if (currentRequest === requestId.current) setRequestErrorCode(syncErrorCode(error));
    } finally {
      if (currentRequest === requestId.current) {
        fetching.current = false;
        setLoading(false);
        if (refreshOnReturn.current) {
          refreshOnReturn.current = false;
          if (document.visibilityState !== "hidden") void readStatus(true);
        }
      }
    }
  }, [available]);
  const refreshNow = useCallback(() => refreshStatus(false), [refreshStatus]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- external status fetch owns its pending state; availability loss also invalidates in-flight results
    if (!available || document.visibilityState !== "hidden") void refreshNow();
    return () => {
      requestId.current += 1;
      fetching.current = false;
      refreshOnReturn.current = false;
    };
  }, [available, refreshNow, revision]);
  useEffect(() => {
    if (!available) return;
    const poll = () => { void refreshStatus(true); };
    return pollVisibleStatus(poll, () => {
      if (fetching.current) refreshOnReturn.current = true;
      else poll();
    });
  }, [available, refreshStatus]);

  // Reset before rendering children so revoked access cannot leave a dialog visible.
  if (wasAvailable !== available) {
    setWasAvailable(available);
    if (!available) {
      setEnableTarget(null);
      setDetailTarget(null);
      setCloudWorkspaceDialogOpen(false);
    }
  }

  const runAndRefresh = useCallback(async (operation: () => Promise<void>) => {
    if (!available) {
      const error = { code: contextErrorCode ?? (hasCloudSyncCapability
        ? "cloud_sync_context_unavailable"
        : "cloud_sync_entitlement_required") };
      setRetryErrorCode(null);
      setRequestErrorCode(error.code);
      throw error;
    }
    setRequestErrorCode(null);
    setRetryErrorCode(null);
    try {
      await operation();
      await refreshNow();
    } catch (error) {
      const code = syncErrorCode(error);
      setRequestErrorCode(code);
      throw error;
    }
  }, [available, contextErrorCode, hasCloudSyncCapability, refreshNow]);

  const runRecoveryAndRefresh = useCallback(async (operation: () => Promise<void>) => {
    if (!available) {
      const error = { code: contextErrorCode ?? (hasCloudSyncCapability
        ? "cloud_sync_context_unavailable"
        : "cloud_sync_entitlement_required") };
      setRetryErrorCode(null);
      setRequestErrorCode(error.code);
      throw error;
    }
    setRequestErrorCode(null);
    setRetryErrorCode(null);
    try {
      await operation();
    } catch (error) {
      setRequestErrorCode(syncErrorCode(error));
      throw error;
    } finally {
      await refreshNow();
    }
  }, [available, contextErrorCode, hasCloudSyncCapability, refreshNow]);

  const retryWorkspace = useCallback(async (workspaceId: string) => {
    let snapshot: AccountStateSnapshot | null;
    try {
      snapshot = await refreshAccount();
    } catch (error) {
      const code = refreshFailureCode(error);
      setRequestErrorCode(null);
      setRetryErrorCode(code);
      throw { code };
    }
    const blockedCode = retryBlockCode(snapshot);
    if (blockedCode) {
      setRequestErrorCode(null);
      setRetryErrorCode(blockedCode);
      throw { code: blockedCode };
    }
    setRequestErrorCode(null);
    setRetryErrorCode(null);
    try {
      await syncNow(workspaceId);
      await refreshNow();
    } catch (error) {
      const code = syncErrorCode(error);
      setRetryErrorCode(null);
      setRequestErrorCode(code);
      throw error;
    }
  }, [refreshAccount, refreshNow]);

  const errorCode = contextErrorCode ?? retryErrorCode ?? requestErrorCode;
  const visibleStatuses = useMemo(
    () => available ? statuses : new Map<string, CloudSyncStatus>(),
    [available, statuses],
  );
  const visibleWorkspaceErrors = useMemo(
    () => available ? workspaceErrors : new Map<string, string>(),
    [available, workspaceErrors],
  );

  const value = useMemo(() => ({
    cloudWorkspaceDialogOpen,
    detailTarget,
    enableTarget,
    available,
    hasCloudSyncCapability,
    errorCode,
    globalEnabled: available ? globalEnabled : null,
    loading: loading || (available && globalEnabled === null && !errorCode),
    revision,
    statuses: visibleStatuses,
    workspaceErrors: visibleWorkspaceErrors,
    closeCloudWorkspaceDialog: () => setCloudWorkspaceDialogOpen(false),
    closeDetailDialog: () => setDetailTarget(null),
    closeEnableDialog: () => setEnableTarget(null),
    enableWorkspace: (workspaceId: string) => runAndRefresh(() => enableCloudSync(workspaceId)),
    openCloudWorkspaceDialog: () => { if (available) setCloudWorkspaceDialogOpen(true); },
    openDetailDialog: (target: SyncWorkspaceTarget) => { if (available) setDetailTarget(target); },
    openEnableDialog: (target: SyncWorkspaceTarget) => { if (available) setEnableTarget(target); },
    pauseWorkspace: (workspaceId: string) => runAndRefresh(() => disableCloudSync(workspaceId)),
    refresh,
    refreshNow,
    retryDeadLetter: (workspaceId: string, operationId: string) => runRecoveryAndRefresh(() => retryDeadLetterCurrentLocal(workspaceId, operationId)),
    retryWorkspace,
    setServiceEnabled: (enabled: boolean) => runAndRefresh(() => setGlobalSyncEnabled(enabled)),
    replaceDeadLetterWithRemote: (workspaceId: string, operationId: string) => runRecoveryAndRefresh(() => replaceDeadLetterWithRemote(workspaceId, operationId)),
  }), [available, cloudWorkspaceDialogOpen, detailTarget, enableTarget, errorCode, globalEnabled, hasCloudSyncCapability, loading, refresh, refreshNow, retryWorkspace, revision, runAndRefresh, runRecoveryAndRefresh, visibleStatuses, visibleWorkspaceErrors]);
  return <CloudSyncContext.Provider value={value}>{children}</CloudSyncContext.Provider>;
}

function shareUnchangedMap<T>(previous: Map<string, T>, next: Map<string, T>) {
  if (previous.size !== next.size) return next;
  const keys = previous.keys();
  for (const [key, value] of next) {
    if (keys.next().value !== key || previous.get(key) !== value) return next;
  }
  return previous;
}
