import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getSshHostFingerprint,
  resetSshHostFingerprint,
  saveSshConnection,
  testSshConnection,
  type SshConnection,
  type SshConnectionInput,
  type SshHostFingerprintInfo,
  type SshTestResult,
} from "@unfour/command-client";
import { useSshConnectionSelection } from "./useSshConnections";
import { useFeedback, useFeedbackErrorHandler, useI18n } from "@unfour/ui";
import {
  defaultSshConnectionInput,
  sshConnectionToInput,
  sshConnectionContent,
} from "../model/ssh-connection-state";
import { formatTerminalError, hostKeyMismatchMessage } from "../model/errors";
import { sshConnectionsQueryKey } from "./sshWorkspaceQueries";

/** Owns connection drafts and trust dialogs; session execution stays with orchestration. */
export function useSshConnectionManagement({
  connections,
  connectionsLoaded,
  connectMutation,
  reconnectSession,
  workspaceId,
}: {
  connections: SshConnection[];
  connectionsLoaded: boolean;
  reconnectSession: (id: string) => void;
  connectMutation: {
    context?: { connectionId: string; host: string; port: number; sourceSessionId?: string; reconnect?: boolean };
    error: unknown;
    reset: () => void;
    mutate: (request: string | { connectionId: string; sourceSessionId: string }) => void;
  };
  workspaceId: string;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const feedback = useFeedback();
  const handleError = useFeedbackErrorHandler();
  const { selectedSshConnectionId: selectedConnectionId, setSelectedSshConnection } = useSshConnectionSelection(workspaceId);
  const initializedWorkspace = useRef<string | null>(null);
  const [dialogMode, setDialogMode] = useState<"new" | "edit" | null>(null);
  const dialogOpen = dialogMode !== null;
  const editorBusy = useRef(false);
  const [trustDialogState, setTrustDialogState] = useState<{
    open: boolean;
    connectionId: string | null;
    sourceSessionId?: string;
    reconnect?: boolean;
    host: string;
    port: number;
    fingerprint: SshHostFingerprintInfo | null | undefined;
    mismatchError: string | null;
  }>({
    open: false,
    connectionId: null,
    host: "",
    port: 22,
    fingerprint: undefined,
    mismatchError: null,
  });
  const [form, setForm] = useState<SshConnectionInput>(() =>
    defaultSshConnectionInput(workspaceId),
  );
  const [tested, setTested] = useState<{ form: SshConnectionInput; result: SshTestResult } | null>(null);
  const selectedConnection = useMemo(
    () => connections.find((item) => item.id === selectedConnectionId) ?? null,
    [connections, selectedConnectionId],
  );
  const [previousSelectedConnectionId, setPreviousSelectedConnectionId] = useState(selectedConnectionId);

  useEffect(() => {
    if (selectedConnectionId === undefined || !connectionsLoaded || dialogOpen) return;
    // A missing restored ID must leave the choice to the user, even after a refetch.
    const firstLoad = initializedWorkspace.current !== workspaceId;
    initializedWorkspace.current = workspaceId;
    if (selectedConnectionId && !selectedConnection) {
      setSelectedSshConnection(null);
    } else if (firstLoad && !selectedConnectionId && connections.length) {
      setSelectedSshConnection(connections[0].id);
    }
  }, [connections, connectionsLoaded, dialogOpen, selectedConnection, selectedConnectionId, setSelectedSshConnection, workspaceId]);

  const latestFormConnection = connections.find((item) => item.id === form.id) ?? null;
  const formBaseline = form.expectedSnapshot;
  const externalChange = Boolean(formBaseline && sshConnectionContent(formBaseline) !== sshConnectionContent(latestFormConnection));
  const formDirty = Boolean(formBaseline && JSON.stringify(form) !== JSON.stringify(sshConnectionToInput(formBaseline, workspaceId)));
  if (externalChange && !formDirty && latestFormConnection) {
    setForm(sshConnectionToInput(latestFormConnection, workspaceId));
  }

  // Sync form state when the selected connection changes (render-time adjustment pattern).
  if (selectedConnectionId !== previousSelectedConnectionId) {
    setPreviousSelectedConnectionId(selectedConnectionId);
    if (selectedConnection && dialogMode !== "new") {
      setForm(sshConnectionToInput(selectedConnection, workspaceId));
    }
  }

  const saveMutation = useMutation({
    networkMode: "always",
    mutationFn: saveSshConnection,
    onError: (_error, input) => { void queryClient.invalidateQueries({ queryKey: sshConnectionsQueryKey(input.workspaceId) }); },
    onSuccess: async (connection) => {
      const queryKey = sshConnectionsQueryKey(connection.workspaceId);
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<SshConnection[]>(queryKey, (current = []) =>
        [...current.filter((item) => item.id !== connection.id), connection]);
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  // Test a connection using the dedicated test endpoint, which accepts the full
  // form payload. The backend resolves stored credentials via `credential_ref`
  // (carried on the form for saved connections) and applies `secret` as an
  // override, so a newly typed password/passphrase is honored as well. The
  // endpoint spins up and tears down its own throwaway session.
  const testMutation = useMutation({
    networkMode: "always",
    mutationFn: (input: SshConnectionInput) => testSshConnection(input),
  });
  const { reset: resetTest } = testMutation;
  const { reset: resetSave } = saveMutation;
  const resetEditorActions = useCallback(() => {
    editorBusy.current = false;
    setTested(null);
    resetTest();
    resetSave();
  }, [resetSave, resetTest]);
  // Detach per-call dialog callbacks on target changes and unmount. The save
  // mutation's cache update still runs for its original workspace.
  useLayoutEffect(() => resetEditorActions, [form.id, workspaceId, resetEditorActions]);

  const fingerprintGeneration = useRef(0);
  useLayoutEffect(() => () => { fingerprintGeneration.current++; }, [selectedConnection, workspaceId]);
  const trustedTarget = connections.find((item) => item.id === trustDialogState.connectionId
    && item.host === trustDialogState.host && item.port === trustDialogState.port);
  if (trustDialogState.open && !trustedTarget) setTrustDialogState({ ...trustDialogState, open: false });

  // Retry the exact target and route only while this dialog still owns them.
  const resetHostKeyMutation = useMutation({
    mutationFn: (input: { host: string; port: number }) =>
      resetSshHostFingerprint({ workspaceId, ...input }),
  });
  const { reset: detachReset } = resetHostKeyMutation;
  useLayoutEffect(() => detachReset, [detachReset, trustDialogState.open, trustedTarget]);

  function resetHostAndReconnect() {
    if (!trustedTarget) return;
    const { host, port, id: connectionId } = trustedTarget;
    const { sourceSessionId } = trustDialogState;
    resetHostKeyMutation.mutate({ host, port }, {
      onSuccess: (result) => {
        if (result.warnings?.includes("ACTIVITY_RECORD_FAILED")) feedback.info(t("feedback.activityRecordFailed"));
        setTrustDialogState((prev) => ({ ...prev, open: false, mismatchError: null }));
        if (sourceSessionId && trustDialogState.reconnect) {
          reconnectSession(sourceSessionId);
          return;
        }
        connectMutation.reset();
        connectMutation.mutate(sourceSessionId ? { connectionId, sourceSessionId } : connectionId);
      },
      onError: (error) => handleError(error, { key: "ssh.trust.resetFailed" }),
    });
  }

  function updateForm(patch: Partial<SshConnectionInput>) {
    if (editorBusy.current) return;
    setForm((current) => ({ ...current, ...patch, workspaceId }));
  }

  function openEditor(target: SshConnection | null) {
    fingerprintGeneration.current++;
    connectMutation.reset();
    resetEditorActions();
    if (target) setSelectedSshConnection(target.id);
    setForm(target ? sshConnectionToInput(target, workspaceId) : defaultSshConnectionInput(workspaceId));
    setDialogMode(target ? "edit" : "new");
    setTrustDialogState((prev) => ({ ...prev, open: false }));
  }

  function newConnection() {
    // A new draft doesn't replace the saved selection until it is saved.
    openEditor(null);
  }

  function finishEditorAction() {
    editorBusy.current = false;
  }

  function submitConnection(event: FormEvent) {
    event.preventDefault();
    if (!dialogOpen || editorBusy.current || externalChange) return;
    editorBusy.current = true;
    saveMutation.mutate({
      ...form,
      workspaceId,
      credentialRef: form.credentialRef?.trim() || null,
      keyPath: form.keyPath?.trim() || null,
      // Preserve the secret verbatim (passwords may contain spaces); an empty
      // field means "keep the saved password".
      secret: form.secret ? form.secret : null,
    }, {
      onSuccess: (connection) => {
        if (connection.workspaceId === workspaceId) setSelectedSshConnection(connection.id);
        setDialogMode(null);
      },
      onSettled: finishEditorAction,
    });
  }

  function testConnection() {
    if (!dialogOpen || editorBusy.current || !canTest) return;
    // Guard both actions synchronously, before the disabled fieldset is painted.
    editorBusy.current = true;
    testMutation.mutate(form, {
      onSuccess: (result) => setTested({ form, result }),
      onError: (error) => setTested({ form, result: { ok: false, message: formatTerminalError(error, t) } }),
      onSettled: finishEditorAction,
    });
  }

  function connectSelectedConnection() {
    connectMutation.reset();
    if (!selectedConnectionId || !selectedConnection) {
      newConnection();
      return;
    }

    const host = selectedConnection.host;
    const port = selectedConnection.port ?? 22;
    const generation = ++fingerprintGeneration.current;

    // Check if we already trust this host.
    getSshHostFingerprint({ workspaceId, host, port })
      .then((info) => {
        if (fingerprintGeneration.current !== generation) return;
        if (info) {
          // Already trusted — connect directly.
          connectMutation.mutate(selectedConnectionId);
        } else {
          // First trust — show confirmation dialog.
          setTrustDialogState({
            open: true,
            connectionId: selectedConnectionId,
            host,
            port,
            fingerprint: null,
            mismatchError: null,
          });
        }
      })
      .catch(() => {
        if (fingerprintGeneration.current !== generation) return;
        // If fingerprint check fails, proceed with connection anyway
        // (the backend TOFU will handle it).
        connectMutation.mutate(selectedConnectionId);
      });
  }

  function confirmTrustAndConnect() {
    if (!trustedTarget) return;
    connectMutation.reset();
    connectMutation.mutate(trustedTarget.id);
  }

  // Detect host-key mismatch errors from connect failures.
  useEffect(() => {
    const error = connectMutation.error;
    const target = connectMutation.context;
    if (!error || !target) return;
    const message = hostKeyMismatchMessage(error, target.host, target.port);
    if (message) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- surfacing mutation error as trust dialog is an external-system sync
      setTrustDialogState({
        open: true,
        ...target,
        fingerprint: undefined,
        mismatchError: message,
      });
    }
  }, [connectMutation.context, connectMutation.error]);

  function reloadForm() {
    if (editorBusy.current) return;
    if (latestFormConnection) setForm(sshConnectionToInput(latestFormConnection, workspaceId));
    else setDialogMode(null);
    resetEditorActions();
  }

  function changeDialogOpen(open: boolean) {
    if (open || editorBusy.current) return;
    setDialogMode(null);
    resetEditorActions();
  }

  const canTest =
    Boolean(form.host?.trim()) &&
    Boolean(form.username?.trim()) &&
    (form.authKind !== "private-key" || Boolean(form.keyPath?.trim())) &&
    (form.authKind !== "password" || Boolean(form.id) || Boolean(form.secret?.trim()));

  return {
    canTest,
    changeDialogOpen,
    confirmTrustAndConnect,
    connectSelectedConnection,
    dialogOpen,
    editConnection: openEditor,
    externalChange,
    form,
    newConnection,
    openConnectionSettings: (target?: SshConnection | null) => openEditor(target ?? selectedConnection),
    reloadForm,
    resetHostAndReconnect,
    resetHostKeyMutation,
    saveMutation,
    selectedConnection,
    closeTestResult: () => setTested(null),
    setTrustDialogState,
    submitConnection,
    testConnection,
    testMutation,
    testResult: tested?.form === form ? tested.result : null,
    trustDialogState,
    updateForm,
  };
}
