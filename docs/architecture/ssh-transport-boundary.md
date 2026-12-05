# SSH transport and session ownership

Saved SSH connections can establish a direct terminal or reach the target
through a selected temporary bastion session. A temporary session also has its
own launch, trust and PTY lifecycle. See the [launch contract](bastion-launch-contract.md)
and [shared SSH tunnel routes](shared-ssh-tunnels.md).

## Current call chain

Tauri / MCP -> CommandBus -> SshService -> native transport -> channel consumer.
Policy, confirmation and workspace environment gates remain in their existing
CommandBus / MCP paths. The transport module does not replace those checks.

| Owner | Responsibility |
| --- | --- |
| `ssh/native_transport.rs` | Shared `dial_native_connection`: client configuration, 15-second connection timeout, workspace/host/port host-key handler and sanitized connection failures. `open_authenticated_connection` composes dial/auth for terminal and diagnostics. Terminal PTY/shell creation remains a channel consumer here. |
| `ssh/native_auth.rs` | Existing password, private-key and none authentication. Transient overrides and SecretStore references retain their existing semantics. |
| `ssh/native_supervisor.rs` | Terminal reader, output batching, reconnect backoff, cancellation, health events and generation-aware handle installation. |
| `ssh/session.rs` | Public session operations, workspace-scoped teardown, history persistence and in-memory registry lifetime. |
| `ssh/sftp.rs` and children | SFTP channels cached per terminal session/generation, path validation, preview/transfer operations and transfer cancellation. |
| `task/native.rs` and step drivers | A fresh task transport using the same dial/auth capability; serial exec/upload/download steps, cached task SFTP and task-owned disconnect. |
| `ssh/diagnostic_execution.rs` | Fresh authenticated transport, validated one-shot exec, bounded output and diagnostics timeout. |

Terminal and SFTP share their saved session transport. An ordinary saved-target
Task or diagnostic owns its transport. A Task explicitly targeting a temporary
session can use its native extra channels or reserve the logged-in PTY for
command steps. The chosen mode determines its confirmation and cleanup rules.

## Teardown and workspace isolation

`detach_native_session` checks live-session ownership before setting intentional
close, signalling the supervisor or invalidating SFTP. It takes the handle while
holding the session mutex, releases that lock, then cancels transfers. Network
close/disconnect and history persistence occur outside the mutex. This preserves
lock ordering and prevents a caller in another workspace from cancelling a
transfer before the session lookup rejects it.

Failed-connect cleanup uses the same detachment and keeps its best-effort
cleanup behavior. Close/cancel still remove the in-memory entry even if final
history persistence fails. Repeated close uses the existing persisted-summary
fallback. History hydration flushes live output only for the owning workspace;
the persisted read keeps its prior workspace-scoped empty-result behavior.

Reconnection rejects a newly opened handle when the session was intentionally
closed in the meantime. Installing a replacement invalidates cached SFTP state
and cancels transfers from the previous connection. This round preserves the
existing generation and reconnect policy rather than adding a new lifecycle.

## Routes, keys and transfer ownership

For a forwarded SSH target, Rust verifies the target's pinned identity and
authenticates with the target's credentials before opening its PTY. Closing the
temporary parent invalidates its forwarding route. Its launch credential is
never reused for an independent login. The native OpenSSH private-key path can
decrypt an encrypted key with a transient passphrase or a workspace credential
reference. Agent forwarding, interactive MFA, arbitrary ProxyCommand and
general multi-hop routing require separate support.

ZMODEM uploads reserve the terminal's existing byte stream on saved and temporary
sessions. Receiver offers may span SSH messages. Ordinary terminal input resumes
after transfer completion or cancellation recovery. A customer bastion must pass
binary control bytes transparently. The [SSH integration checks](../testing/integration/ssh-and-bastion.md)
link the independent receiver fixture, PTY recovery checks and on-site evidence matrix.

See the [native transport](../../crates/ssh-engine/src/ssh/native_transport.rs)
and [key authentication](../../crates/ssh-engine/src/ssh/native_auth.rs) for the
route and authentication boundaries.
