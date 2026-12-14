# Workspace bundles and encrypted local backups

A Workspace can be exported from its switcher menu and imported as a new local
Workspace. This is a portable business definition package, not a database backup.
The desktop exports `format: "unfour-workspace"`. Workspaces with API collections use V5 to record each collection's workspace-relative `sortOrder`. Import assigns consecutive positions in source display order before remapping IDs, including when the source contains ties or gaps. V1 through V4 imports initialize collection positions by name. For workspaces without collections, saved SQL jump routes require V4, Redis connections or Redis Flow checks require V3, and ordinary desktop exports use V2. The `databaseRoutes` array identifies each SQL connection, its SSH jump and whether the jump needs review. Import remaps both IDs and preserves pending reviews. Temporary session selections remain in the desktop window.
V2 adds optional `localPaths`, `credentialRequirements`, and `apiTemplates` arrays.
The V1 base record contract below is unchanged. Cloud Sync does not consume these
local supplements or encrypted backups.
The schema is defined in `crates/unfour-command-bus/src/workspace_bundle/schema.rs`.

## Envelope and content

All arrays below are required, even when empty. Optional record fields may be
null. Top-level records and connection configurations reject unknown fields.

```json
{
  "format": "unfour-workspace",
  "version": 1,
  "workspace": { "id": "source-id", "name": "Example", "environmentType": "dev" },
  "variables": [],
  "environments": [],
  "environmentVariables": [],
  "collections": [],
  "folders": [],
  "requests": [],
  "connections": [],
  "sshTasks": [],
  "sshSteps": [],
  "savedSql": [],
  "flows": []
}
```

| Records | Portable fields |
| --- | --- |
| Workspace | ID used only as a bundle key, name, environment type |
| Variables / environment variables | Key, non-secret value or `secretRedacted` marker, secret/enabled flags, description, order, environment reference |
| Environments | Name and order |
| API collections / folders | Name, description where supported, order and parent/collection references |
| API requests | Name, method, redacted URL/auth/headers/query/body, body kind, timeout, scripts and script schema version, hierarchy references |
| Connections | SSH/DB kind, name, host/port, username, authentication method or database driver/catalog/SSL mode/read-only flag |
| SSH tasks / steps | Names, description, order, type, enabled flag, configuration version and portable configuration |
| Saved SQL | Name, SQL text, optional connection reference, catalog/schema |
| Flows | Name, input declarations, action/control-flow steps and references |

No timestamps, revision, remote IDs, sync status, tombstones, Cloud Sync bindings,
outbox, histories, activity, open tabs, layouts,
selected environment, active workspace, or host trust records enter the bundle.
Default local companion state is freshly initialized on import. MCP permissions
are not copied: the new Workspace defaults to MCP disabled. The import preview
lets the local user explicitly select `auto`, `disabled`, `read_only`, `guarded`,
or `full_access`. Only the caller's `WorkspaceBundleOptions.mcpPolicy` is used;
omitted options remain disabled, and permission fields embedded in a bundle
remain rejected by the strict portable schema. The choice is validated before
credential staging and committed inside the existing import transaction.
After import, Workspace security settings save environment type and MCP policy
independently through the existing commands. New workspaces still default to
`auto` (DEV → full access, TEST → guarded, PROD → read-only). MCP agents have no
policy-editing tools.

## Ownership and transactions

The adapter (`crates/unfour-app`) selects/saves files and calls CommandBus. It
contains no remapping, reference validation, or feature-table reads. Frontend
business state and preview live in `packages/workspace-local`. Its exchange
provider owns one shared preview for the Workspace menu, command palette,
empty workbench, and new-workspace form. Cancelling the file picker preserves
the creation form. The app shell wires the provider, entry points, and activation
callback.
The switcher groups creation/import separately from current-Workspace actions
(export, rename, security settings, and extensions such as Cloud Sync), with deletion
last. Export confirmation identifies the selected Workspace and retains that
target while the dialog is open. Import always creates and activates a new copy.
The save dialog defaults to `<Workspace-name>.unfour-workspace.json`, using the
name from the exported snapshot. Whitespace and unsafe filename characters become
hyphens; Unicode names are preserved within a bounded filename length. Empty or
Windows-reserved stems fall back to `workspace`.

CommandBus coordinates owning Workspace/API/SSH/Database/Flow services. Export
reads all live records through their services on one SQLite read transaction.
V2 local paths, templates, raw secret bindings and the export filename use that
same snapshot. Credential capture reserves the SQLite writer lock until all
referenced Keychain values are read; encryption/KDF runs after releasing it.
Application credential rotation, deletion and reclamation use the same lock.
Existing domain snapshots provide the Workspace/API/connection secret boundary.
Saved SQL and Flow have explicit caller-transaction service methods; neither is
added to the Cloud Sync domain registry.

Import follows:

1. Read bounded UTF-8 JSON and check format/version and typed fields. V2 sharing files and encrypted envelopes allow 48 MiB on both export and import. V1 sharing files and the decrypted backup payload retain their 32 MiB limit.
2. Sanitize untrusted content with the same export security rules.
3. Validate unique IDs, reference kinds, folder ownership/cycles, and Flow graph
   and expression constraints. At most 50,000 top-level records and 128 folder
   ancestors are accepted; existing domain/Flow limits also apply.
4. Preview counts, resolved new name, exclusions, and named reconfiguration items.
   Every materializer runs inside a transaction that is explicitly rolled back;
   previews emit no transactional hooks, execute no resource actions, and persist
   no new Workspace or activity.
5. Confirming re-parses/revalidates the submitted content. A fresh ID map and one
   CommandBus transaction write every record. Existing safe domain materializers
   insert the Workspace/API/SSH/connection records; owning service methods insert
   Saved SQL and Flow. Domain mutations are local when passed to transactional
   hooks. Hook failure or any domain failure rolls back everything.

Names are resolved against current local Workspaces in the import transaction;
conflicts receive ` (Copy N)` within the existing name limit. No original record
is updated and no resource is executed. Repeated imports create independent copies.
No merge mode or caller-specified destination Workspace exists.

## Reference mapping

Entity IDs are bundle keys, never destination IDs. The importer allocates new IDs
for the Workspace, variables, environments, collections, folders, requests,
connections, tasks, task steps, Saved SQL, Flows, and multipart parts. It rewrites
only schema-defined references, not strings that happen to resemble an ID.

- Environment variable → environment.
- Folder/request → collection and parent folder. Folder ancestors must belong to
  the same collection; parents are materialized before children.
- SSH step → task. SSH task definitions do not store a selected connection.
- Saved SQL → optional Database connection.
- Flow API action/probe → API request.
- Flow Redis action/probe → Redis connection (`resourceId`). Plain exports contain connection settings only. Encrypted backups can include the saved Redis password.
- Flow SSH action → SSH task **and** SSH connection.
- Flow Database action/probe → Database connection (`resourceId`). In the current
  model SQL is in action arguments, not a Saved SQL reference.
- Flow step IDs are regenerated independently per Flow. `next`, `ifTrue`,
  `ifFalse`, `$ref: "/steps/<id>/..."`, and `${/steps/<id>/...}` interpolation are
  rewritten. `/inputs`, `/probe`, and `$end` retain their meaning. Condition,
  poll and wait-until nodes use the same dependency checks. Flow validation runs
  before and after remapping.

Missing or wrong-kind references, duplicate IDs, folder cycles, unsafe Flow
references, unknown versions and malformed records reject import atomically.
Existing broken dependencies are not silently rebound to similarly named local
resources. A bundle exported from an already broken Workspace may need its source
references repaired before it can be imported.

## Secrets and device settings

Sharing mode removes credentials and excludes device paths by default. Paths can
be included explicitly. Encrypted backup mode includes paths by default and offers
an independent switch for saved credentials. Connection DTOs remain allowlists;
local paths and credential requirement metadata travel in separate V2 fields.
SQLite endpoint/catalog fields and opaque connection configuration remain omitted.
Preview identifies specific missing fields instead of treating every connection
as requiring credentials. Retained paths begin as unchecked, with an optional
read-only check and per-path editing/prefix replacement before import.

Sharing keeps secret variable metadata with empty values. Bundle sanitization,
domain snapshots and Cloud Sync use the [shared classification policy](security-model.md#redaction).
Cloud Sync omits secret values using its
existing protocol. Unsafe immutable retries from an older client are parked as
dead letters; the existing current-local repair creates a fresh operation with
a safe payload, preserving the original operation's identity and payload.
Sensitive API fields use the HTTP domain projection. Pure variable references
such as `{{key}}` and `Bearer {{key}}` remain references. Existing validated
template supplements for auth, headers and query remain supported.
Request settings retain only the
supported timeout field. Multipart file bindings are currently runtime-only and
must be selected again. Files, including private keys, are never embedded. Retained
paths cover SSH private-key files, SQLite files, and SSH upload/download steps.
An omitted transfer path becomes `{{local_path}}`; the original enabled flag is
preserved, so missing inputs fail rather than silently skipping a transfer.
Native SSH tasks check all resolved transfer paths before starting any remote
command, and drivers recheck at use. SQLite still refuses to create a missing DB.

Flow secret input defaults are removed. Structured sensitive fields and recognized
sensitive lines in SQL and SSH configuration are redacted. [API scripts](api-command-bus.md#request-history-and-exchange)
with recognized hardcoded credentials are withheld as a whole. An imported
script with a redaction marker line stays unset. Definition text is
never executed by import. As with existing collection export, arbitrary literals
in free-form code cannot be classified perfectly: the UI explicitly asks users
to inspect scripts, SQL and free text for hardcoded credentials before sharing.
Redacted definitions may need editing before execution. Prefer variables and
runtime inputs for secret values.

## Encrypted envelope and local credentials

The outer format is `unfour-workspace-encrypted`, version 1. It encrypts the
versioned workspace bundle and credential bindings using AES-256-GCM. A random 256-bit data key is
wrapped with a key derived from the user password using PBKDF2-HMAC-SHA256,
600,000 iterations and a random 128-bit salt. Both operations use independent
random 96-bit nonces and version-bound AAD. Fixed versioned parameters, strict
field/length validation and authenticated decryption reject unsupported, damaged
or wrong-password input before any persistence. When creating a backup,
v0.17.0 requires at least 8 Unicode scalar values (up to 1,024 UTF-8 bytes).
Unlocking uses the original password and the envelope's fixed V1 parameters.
Supported encrypted payloads contain workspace bundle V2 through V5. Plain
workspace imports also accept V1. There is no recovery key or server-side decryption.

Optional secrets include SSH/database passwords, SSH key passphrases, Workspace
and environment secret variables, and saved API auth/header/query/URL secrets.
Body/script/SQL/Flow literal secrets remain subject to redaction; the backup is
not a byte-for-byte database image. Source connection credential handles never
become target handles. Import allocates fresh workspace-scoped Keychain references
only for SSH/database passwords and SSH key passphrases. API sensitive fields and
Workspace/environment Secret values restore to their original SQLite slots.
Explicit Secret flags stay set. Values inferred to be credentials continue to
import as Secret. Ordinary metrics keep their values and types, including
numbers and booleans in JSON bodies. Repeated parameters retain order and
enabled state. Raw URL-encoded forms keep their unresolved variable references.
Auth JSON resolves string leaves before serialization and auth materialization,
so quotes/backslashes cannot change authentication structure and Basic auth is
encoded only after variable resolution. Resolution and diagnostic/history
scrubbing use values from the same temporary SQLite read snapshot, including
request-local overrides, so concurrent edits cannot change the redaction source.
No additional persisted secret state is created. Preview returns counts, paths
and field statuses, never decrypted secret values.

Before Keychain writes, import validates all domain rows in a rollback-only
transaction. The existing metadata journal tracks `staged`, `attached` and
`garbage` connection references. Attachment and loss of the last live connection
reference are recorded in the business transaction. Keychain deletion follows
commit, with a fresh reference check under the SQLite writer lock; failed cleanup
stays durable for retry. Shared connection handles survive until their last use
disappears. Failed edits retain the old credential and reclaim only unpublished
stages. SSH/database replacements allocate fresh handles instead of overwriting
shared credentials; explicit clear removes the connection's reference.

Sharing files and backups containing only API or variable secrets use the SQLite
transaction directly. Import acquires the credential lock only when restoring
an SSH password, key passphrase, database password, or Redis password.
Staging writers hold the same per-database OS file lock before journaling through
commit or rollback cleanup. Primary startup takes that lock before reclaiming
interrupted stages and garbage. Satellite/MCP construction skips startup recovery
and its writes participate in the same lock. Process exit releases the lock; the
lock file is retained to avoid replacing a live lock inode. This prevents another
process's startup from deleting an active writer's staged credential. SQLite
writer transactions still protect backup capture and reference checks.

Pre-release test imports that stored API/variable values as Keychain
references receive no compatibility resolver, adoption or migration.
Ordinary SQLite values and V1 import keep their normal behavior. Historically
orphaned handles with neither a live connection nor journal metadata cannot be
enumerated portably. External OS credential changes cannot participate in the
SQLite lock. Slow Keychain reads may briefly delay local edits during capture.

API and variable editors hide sensitive values by default and reveal them with
local presentation state. Saved SSH/database editors fetch plaintext only on
explicit reveal; viewing never changes the edit value. Preserve, replace and
clear are distinct save intents. SQLite Secret replacement/clear remains a normal
variable edit and preserves the Secret flag. Custom API Key Auth field names
participate in the existing share/domain snapshot redaction boundary.

Save writes a temporary sibling file and persists it only after
the complete write succeeds. Cancelling or failing leaves the dialog editable.

New dependencies: `ring` provides maintained AEAD/KDF primitives, `base64` encodes
the envelope, `zeroize` clears sensitive buffers, `tempfile` protects existing
backups during replacement, and `tracing` reports pending cleanup without secrets.
These dependencies are already present in the workspace lockfile dependency graph.

## Non-goals

Selective export/import, dependency repair/rebinding, merge/conflict policies,
bundle migration between versions, file attachments with explicit portability
rules, signatures and large-bundle progress/cancellation can follow separately.
Workspace bundles add no multi-device encrypted credential sync, separate
Flow-only import/export, remote execution, or database file migration.
Flow definitions travel inside the Workspace bundle; run history does not.
v0.12.0 separately ships definition-only
[Flow Cloud Sync](flow-definition-cloud-sync.md); it does
not include runtime inputs/outputs, history or credentials. Deployed-server
compatibility and real two-device acceptance remain **NOT VERIFIED**.
