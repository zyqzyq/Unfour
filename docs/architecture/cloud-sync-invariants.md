# Cloud Sync Invariants

Cloud Sync is a local-first overlay. The local SQLite database remains the
source of truth for local work, while the Cloud Sync tables record the durable
intent needed to publish a bound workspace later.

## Durable local intent

For every local mutation in a cloud-bound workspace, the business-row commit
and the corresponding outbox head are one transaction. This remains true when
the user is signed out, the account context is inactive, the entitlement is
not currently usable, sync is paused globally or for the workspace, the device
is offline, or the worker is stopped. Those states may prevent a network
attempt; they must not prevent durable intent capture.

The outbox destination is selected by the binding's ownership tuple:

```text
(account_id, local_workspace_id, cloud_workspace_id)
```

`cloud_sync_runtime_context.active_account_id` is only a runtime eligibility
and wake-up signal. It must never be used to decide whether a binding receives
an outbox row. This keeps an offline or signed-out edit available for the
binding that owns it without transferring ownership to another account.

## Workspace ownership invariant

A local workspace has at most one Cloud Sync owner at a time:

```text
local_workspace_id -> (account_id, cloud_workspace_id)
```

Sign-out does not remove ownership, and signing into another account does not
transfer it. Rebinding is an explicit future ownership transition; it is not
an implicit side effect of Enable. Historical duplicate bindings are retained
for data safety but are unresolved until an explicit repair/rebind flow exists.

`cloud_sync_workspace_ownership` is the authoritative runtime ownership source.
When a binding exists without its matching ownership row, runtime resolution
fails closed with an ownership invariant error; a binding is never treated as
an implicit owner. A workspace is unbound only when it has neither an ownership
row nor a Cloud Sync binding.

## Mutation routing invariant

Every local mutation resolves exactly one owner before it is captured. An
unbound workspace produces no outbox row; an ambiguous workspace fails the
mutation transaction so the business row cannot commit without durable intent.
Pause, entitlement, and active-account state only affect network eligibility
and wake-up, never the outbox destination.

## Account and pause behavior

First account activation on a device explicitly initializes Global Sync to ON.
The runtime uses INSERT OR IGNORE: all existing settings, including legacy OFF
values whose intent is unknown, are preserved. The historical SQL DEFAULT 0
remains unchanged for migration checksum compatibility; runtime activation is
the account-settings initialization boundary, not that historical SQL default.
Enable and Download never overwrite the account preference.

Global Sync ON does not bind local workspaces. Only explicit Enable or cloud
Download creates a binding and owner; unbound workspaces remain local-only and
produce no outbox. Enable captures the initial upload and immediately runs sync
when globally enabled and eligible. Download installs an enabled binding, which
participates in subsequent mutation-triggered and periodic sync.

The UI distinguishes workspace pause from global pause. A workspace pause takes
precedence in its badge; details also show the global pause when both apply.
Workspace resume and global resume are separate actions.

Bindings and outbox rows are always read and written with an explicit account
and cloud workspace scope. A mutation made while account A is inactive may
create or update A's outbox head, but it must not create B's row or become
eligible for B's worker. Re-authentication by the owning account resumes
bindings that were paused only because the account context was inactive; a
workspace explicitly paused by the user still requires an explicit resume
operation.

Global and workspace pause affect trigger/network eligibility only. They do
not discard pending, uncertain, conflict, or dead-letter history. Re-enabling
sync wakes the worker, which then processes the existing account-scoped
outbox.

## Registry-driven initial upload and repair

A new binding enumerates every entity in the Sync Entity Registry, reads its
domain snapshot through the registered adapter, canonicalizes it, and captures
the complete initial outbox in the binding transaction. No entity is onboarded
through a versioned bootstrap path.

Before pull/push, the worker also runs a generic, idempotent reconciliation
pass. It uses the same Registry enumeration and snapshot adapters, and for each
live entity with neither matching entity state nor matching outbox history for
the exact binding, captures a canonical redacted upsert into the outbox. This is
exceptional repair for corrupt/old local state or an escaped mutation hook; it
is not a normal first-sync path. The pass is generation-fenced, uses one local
SQLite transaction, preserves parent-before-child ordering, and writes no
completion marker. Running it again is safe: known state is skipped and the
outbox upsert is coalesced by its account/cloud/entity key.

The repair covers the current syncable set: Workspace, Connection,
WorkspaceVariable, WorkspaceEnvironment, WorkspaceEnvironmentVariable,
ApiCollection, ApiFolder, ApiRequest, SshTask, SshTaskStep, and FlowDefinition
(wire name `flow`). Before Pull/replay, the Flow activation path also captures
untracked definitions and tombstones so older-client edits/deletions cannot be
silently overwritten; other entities retain replay-before-repair order. Snapshot
materialization must use the same redaction boundary as ordinary outbox
capture. Secret values, credentials, private-key material, and other device
local fields must not enter canonical payloads.

Repair is allowed only when the supplied binding exactly matches the resolved
workspace owner. A historical non-owner binding is skipped, while an
ambiguous workspace fails closed with a stable ownership diagnostic; neither
case may fan out local data.

Changes and Snapshot consume one complete remote stream; ordinary entities do
not use client capability upload, multi-round negotiation, or per-client
filtering. `GET /v1/sync/protocol` declares exactly
`{"supportedProtocolVersions":[5],"features":[]}` (unknown optional envelope
fields and feature names are tolerated). `protocolVersion = 5` identifies the
common wire engine, while the Registry set remains additive. Readers preserve
raw entity names and complete remote envelopes. Unknown entities, future
payload schemas, or unsupported critical subtypes are retained with
diagnostics, advance the Changes cursor transactionally, and put the affected
workspace into compatibility waiting without partial business apply.
Snapshot staging follows the same rule while preserving page pagination and
its pinned cursor.

## Legacy paused bindings

Before account pause reasons were persisted, `sync_enabled = 0` and
`state = 'paused'` could mean either account sign-out or an explicit workspace
pause. The upgrade preserves those rows as paused, records
`cloud_sync_legacy_paused_binding_ambiguous`, and requires an explicit Enable.
This conservative behavior avoids incorrectly resuming a workspace the user
had deliberately paused. New account-context pauses carry a pause-reason row
and can resume on re-authentication.

## Post-commit UI refresh

Remote page/snapshot application, retained replay and use-remote recovery notify
the desktop only after their local business transaction commits. The
`cloud-sync://workspace-changed` event contains the affected local
`{workspaceId}` and no business payload, credentials or runtime values.

The desktop Cloud Sync composition owns one event subscription. Query owners
opt local data reads into refresh with React Query metadata
`{cloudSyncWorkspaceId: workspaceId}`; the shared command-client
`CloudSyncQueryMeta` contract and matcher define this shape. The global
workspace list uses `null` so changes to any workspace update the switcher.
The refresher identifies queries by this metadata and contains no feature
query-name mapping. Features retain ownership of their cache keys and drafts.

Active observers reread local data; inactive/disabled queries stay invalidated
until requested. An in-flight read finishes for existing callers, then is
invalidated again so its pre-commit result cannot remain current in the cache.
This also preserves imperative reads used when opening a task. Listener
readiness also refreshes registered queries to cover startup races. A failed
subscription logs a static diagnostic and polls registered local reads every
15 seconds; browser previews skip native subscription and startup rereads.

Registered reads cover Workspace names, variables/environments, API collections,
folders/saved requests, SSH connections/tasks/step details, Database connection
definitions, and Flow definitions/resource references. Duplicate observers and
imperative fetches of a registered key retain its metadata. Local run/session
history, SQL drafts/results, schema/catalog requests, credentials, layout and
execution commands are outside this refresh contract. The Rust Worker remains
the sole cloud request scheduler.

Use the [workspace and sync integration checks](../testing/integration/api-and-workspace.md).
The [original UI refresh report](../archive/testing/cloud-sync-ui-refresh.md) records
the observed cache and draft behavior.

## Command bus and MCP

All production mutable desktop and MCP command paths install
`SyncOutboxHook` through the unified storage-mode constructor. Raw storage
constructors are reserved for read-only, extension-injection, or isolated test
scenarios and must not be used as production mutable entry points. The hook is
transaction-local and performs no network I/O; the worker owns all transport
and account/entitlement eligibility decisions.

## Change review checklist

When changing Cloud Sync or a local mutating command, verify:

1. A bound workspace mutation still commits an account-scoped outbox head
   when no account is active.
2. A local workspace has at most one owner; Account A and B cannot create,
   consume, or repair one another's binding.
3. Global/workspace pause preserves the outbox and suppresses network work.
4. Re-authentication/resume runs repair before normal sync and does not move
   ownership implicitly.
5. Reconciliation is idempotent, parent ordered, generation fenced, and
   redaction safe.
6. Desktop and MCP production constructors route through the hook.
7. Unknown future entities and unsupported entity-local payloads cannot create
   dead letters or partial applies; they remain durably retained and put the
   affected workspace into compatibility waiting while cursor progress is
   based on the complete remote stream.
8. A new entity is additive and cannot become a prerequisite for interpreting
   an existing entity.
