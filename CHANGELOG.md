# Changelog

This file is the user-facing change history for Unfour, following
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Semantic Versioning](https://semver.org/spec/v2.0.0.html)

## [Unreleased]

### v0.19.0 · Standard candidate

- **Returning to work.** Unfour remembers which saved API request and SSH
  connection you selected. Open recent SQL, Flows and SSH Tasks without
  running them. Review unsaved edits and active work before closing the window.
- **API Client.** Search the full workspace's redacted request history.
  Check the environment and network route before reusing a snapshot.
  OpenAPI import previews the selected server and flags missing path values.
- **Script credentials.** A session ID extracted from a Secret, used in a
  cookie and saved by the post-response script now stays out of ordinary
  workspace exports and Cloud Sync. Ordinary temporary values such as page
  numbers remain shareable. Check older script-created variables before sharing.
- **Database and editors.** Edit recent SQL offline. Undo stays with each
  query and each API script phase. A running SQL batch keeps its Stop control
  and blocks deletion of its workspace, including through Cloud Sync.
- **Flow.** See which condition matched and where the run went, separately
  from whether execution succeeded. The editor guides you through missing
  setup and protects unfinished JSON edits.
- **SSH.** Fixed missing opening prompts and stale session updates after
  switching workspaces. Session logs better protect credentials split across
  output fragments.

[Candidate release notes](docs/release/v0.19.0-release-notes.md) ·
[Preparation and RC checks](docs/testing/releases/v0.19.0.md)

## [0.18.0] - 2026-12-18

[Release Notes](docs/release/v0.18.0-release-notes.md) ·
[GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.18.0) ·
[Final release verification](docs/testing/releases/v0.18.0.md)

- **API Client.** Hover over a variable or press Alt+↓ to see its value,
  source and overrides before scripts run. The local preview reveals Secret
  values too. You can save a request while offline, and opening history no
  longer loads every current-format request body to build the list.
- **Sharing and privacy.** History, exports, MCP and Cloud Sync better protect
  credentials in URLs, custom auth fields, repeated parameters and scripts.
  Dynamic scripts and variable references survive exchange. Local editors
  explain which saved values can remain unencrypted in SQLite.
- **Database and Redis.** Inspect the SQL used to browse a table. Edits keep
  the exact table and row identity, even for padded names and large SQLite
  keys. If the connection target changes, copy the draft SQL for review.
  Redis shows whether this device allows writes on the selected connection.
- **Flow.** Follow runs with consistent status badges, local times and elapsed
  time. A run keeps its starting variables across probes and preserves a
  confirmed result when optional history or log access stalls.
- **SSH.** Search and use the menu in the intended split pane. Session logs
  and exports exclude terminal input. Transfers check for incomplete files
  before replacement and report uncertain outcomes so you can check before
  retrying.
- **Cloud Sync.** Pausing stops pending sends. Conflict choices apply to
  the version you reviewed. Large folder and environment deletions stay
  together across retries, with recovery guidance when a group exceeds
  the service limit.
- **Linux.** Fixed a permission error that could prevent the x64 AppImage
  from opening for users outside the launcher's owning group.

## [0.17.0] - 2026-12-04

Standard stable release.
[Release Notes](docs/release/v0.17.0-release-notes.md) ·
[GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.17.0) ·
[Final release verification](docs/testing/releases/v0.17.0.md)

### Added and improved

- **Flow canvas.** Follow condition branches through shared successors, insert a
  step on a connection, or highlight just the selected node's immediate neighbors.
  Open a step to edit its configuration or inspect its most recent recorded run.
- **Flow variables and checks.** Search upstream fields by name or path, visit
  the source and return to the same field with your draft intact. Wait Until
  shows what each probe observed, including checks in progress and errors.
  Recorded samples and run highlights respect the definition that produced them.
- **API and SQL diagnostics.** See which phase of an API request sent through
  terminal curl took the most time. Expand a SQL history row to read the query,
  inspect its context and copy the recorded error without opening a query tab.
- **SSH Tasks.** Turn on live progress for a command step to watch downloads
  such as `docker pull` update in place and see how long the step has been
  running. In the run dialog, background bastion checks now keep the value,
  focus and position of the parameter you are editing.
- **DeepSeek Harness.** Configure an initialized DSH profile from Settings → MCP.
  Settings recognizes effective profile and global registrations and identifies
  disabled entries or Manager conflicts before writing.
- **Encrypted backups.** New backups accept matching passwords of eight or more
  characters. Existing backups open with their original passwords. Workspace
  import and export retain the formats shipped in v0.16.0.

## [0.16.0] - 2026-12-02

Standard stable release.
[Release Notes](docs/release/v0.16.0-release-notes.md) ·
[GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.16.0) ·
[Preparation and RC checklist](docs/archive/releases/v0.16.0-release-preparation-2026-12-02.md)

### Added

- Upload files with ZMODEM over the SSH terminal where you are already logged
  in, including saved SSH connections and temporary bastion sessions. Drop
  files onto an empty shell prompt, or run `rz` on the host and choose the files.
- Reorder top-level API collections by dragging them or choosing **Move up**
  or **Move down**. The workspace remembers the order after restart and
  preserves it when you export and import the workspace.

### Improved

- Switching between desktop modules reuses recently loaded lists and editors.
  Switching themes takes less time on the measured Windows development PC
  (31.58 GiB RAM, 16 logical processors, WebView2). Performance on a real
  4 GB Windows bastion over RDP still needs verification.
  [Performance measurements](docs/archive/testing/windows-bastion-performance-round2-2026-12-01.md)

### Fixed

- The API request bar shows a labeled **Save** button even in a compact window.
- Returning to a temporary SSH terminal restores its screen, including output
  received while viewing another module.
- Cloud Sync shows a loading state until it reads the service setting, so
  opening Settings no longer briefly shows syncing as paused.

### Compatibility

**Workspaces containing API collections export as V5, which v0.15.1 cannot
import, and v0.16.0 continues to import V1–V4.**

## [0.15.1] - 2026-11-30

Standard stable release.
[GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.15.1)

### Added

- Paste a cURL command into the URL field of a blank API request to preview
  it and fill the current tab. Import a workspace bundle from the empty
  workbench or the New Workspace form.
- Search the current workspace's SQL history by query text, including older
  queries. Filter environment variables by name while editing.

### Improved

- The API Collections sidebar starts with request history collapsed and
  remembers whether you expand it.
- SSH task logs preserve step boundaries when reopened from history. Live
  output and step status stay in sync as the run progresses.

### Fixed

- Open SecureCRT sessions from AccessClient when it supplies a leading
  `/S <session>` or a trailing `/TITLEBAR <title>`.
- Show the parameters from the executed request's redacted snapshot in the
  API response view. Sensitive headers and query values stay masked.
- Switch between SQL and Redis while creating a connection. Pending connection
  tests and saves keep the database editor from accepting conflicting actions.
  The SSH connection editor also stays open after a failed test so you can
  correct the settings.
- Keep Save and validation feedback visible while scrolling long environment
  variable lists.
- Import shared workspaces and restore backups containing only API or
  variable secrets without waiting for the system credential lock. Backups
  that restore SSH, database or Redis credentials still acquire the lock.

## [0.15.0] - 2026-11-19

Standard stable release.
[Release Notes](docs/release/v0.15.0-release-notes.md) ·
[GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.15.0) ·
[final release verification](docs/testing/releases/v0.15.0.md)

### Added

- Open a temporary SSH terminal from supported Xshell and SecureCRT Windows
  launch arguments used by QizhiTech AccessClient in a JumpServer workflow.
  Choose the workspace when prompted. Unsupported arguments get redacted
  diagnostics. To reconnect after a disconnect, launch again from the bastion.
- Run command-only SSH Tasks or supported HTTP requests via curl on an already
  logged-in, idle POSIX shell. Explicitly select and confirm the live terminal
  for each run or send. Detect terminal transport, curl and extra SSH channels
  separately. [Bastion setup and modes](docs/user/USER_GUIDE.md#temporary-bastion-sessions-v0150)
- Route API, standalone Redis, PostgreSQL, openGauss and MySQL through a saved
  SSH jump host. Where TCP forwarding is allowed, a live temporary session can
  also route API, Redis, network SQL and a separate SSH target in this window.
- Browse standalone Redis keys, values and TTLs in Database. Enable local writes
  per saved connection for reviewed String, Hash, expiry and single-key edits.
  Read-only Redis checks are available in Flow and MCP.
- Page, filter and sort returned SQL rows without rerunning the query. Copy cell
  selections as raw TSV or copy/export the current view across pages or all
  returned rows as TSV, CSV or JSON as appropriate.

### Improved

- Eligible small terminal-curl requests use fewer upload confirmations after a
  successful capability check on the same shell. Other supported requests use
  the conservative transfer. Timing shows preparation, transfer, curl and
  terminal recovery separately.
- Refine the shared workspace frame and document tabs. Preserve the restart
  prompt for an installed update across a WebView reload.

### Fixed

- On restart, reopen the last selected API request when it is a saved request,
  using its saved definition. Other tabs, unsaved edits and previous responses
  are outside recovery.
- Keep keyboard focus in the SSH terminal after accepting a history suggestion.
- Preserve confirmed results through follow-up or terminal recovery failures.
  Stop Tasks and Flows when remote execution cannot be confirmed and surface the
  unknown outcome. Keep terminal input isolated until recovery is confirmed.
- Mask secret environment and workspace variables in MCP output and redact API
  diagnostics using the executed request. Bind authorization, confirmation and
  execution to the relevant workspace and request snapshot.
- Harden ordinary SSH SFTP transfers, interrupted Task history, PostgreSQL
  table export and credential handling during bastion launch and restart.

## [0.14.0] - 2026-11-09

Standard stable release after v0.13.0.
[Release Notes](docs/release/v0.14.0-release-notes.md) ·
[GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.14.0) ·
[release verification](docs/testing/releases/v0.14.0.md)

### Added

- **MCP resource management** — 15 new tools for creating/renaming workspaces,
  organizing API folders and moving/duplicating requests, managing Saved SQL,
  and discovering database catalogs. Workspace creation preserves the active
  selection and inherits its authorizing workspace's environment and MCP policy.
  Saved SQL updates/deletes use revision checks; reads expose masked diagnostics.

### Improved

- **C2 workbench** — Updated light/dark workbench surfaces, navigation, focus
  and compact layouts across API, Database, SSH, Flow and Settings; refined API
  tabs and reduced accidental text selection while dragging workbench controls.
- **SSH Task logs** — Pause automatic following while reading earlier output,
  preserve the reading position across modules, and explicitly resume following.

### Fixed

- Show API errors and Retry in Request, Tests and Console tabs; retry the current
  edited request. Show command-level database failures in Messages as well as
  Results, and clear stale failure feedback after successful execution.
- Protect unsaved Flow drafts, including invalid JSON and hidden editors, before
  switching, creating or deleting workspaces. Keep pending lifecycle dialogs
  open and prevent repeated submission. This is leave confirmation, not autosave
  or crash recovery.
- Serialize environment changes within a workspace and block Send/Retry/API
  keyboard send until switching completes. Use the last successful activation;
  failed activation retains the previously confirmed environment and shows an error.
- Normalize loaded, dragged and saved layout dimensions to valid integer pixels.
- Repair existing MCP SSH `write_file` / `patch_file` operations. Writes use SFTP;
  replacing an existing file requires the server's POSIX rename extension. Patch
  requires remote Python 3. Inline input is bounded to 4 MiB and patch files to
  16 MiB. Append can partially complete; inspect remote state before retrying
  after interruption. See the Release Notes for metadata and support limits.

## [0.13.0] - 2026-11-07

Standard stable release after `v0.12.0`. See the
[Release Notes](docs/release/v0.13.0-release-notes.md) and
[final release verification](docs/testing/releases/v0.13.0.md).
CI, four-platform RC and formal publication passed on the same tagged source.
Remaining native installation/update and live-service checks without evidence
remain **NOT VERIFIED**; the recorded Windows native checks used RC artifacts.

### Added

- **cURL import** — Preview supported cURL commands and open them as unsaved
  API request tabs without sending a request. Mask sensitive preview fields;
  reject unsupported shell syntax, file inputs and request shapes rather than
  silently approximating them.
- **Database and SSH sidebar search** — Filter already-loaded Database tree
  names without fetching schemas, and SSH connections by name, host, username
  or port. Preserve selection and restore normal expansion when clearing search.
- **SFTP text preview** — Read regular UTF-8 text files up to 1 MiB in a read-only
  dialog with explicit copy. Reject binary/unsupported encodings and oversized
  files; discard stale results after closing or switching sessions/workspaces.

### Fixed

- Refresh open desktop reads after local MCP and other committed database writes,
  including Cloud Sync. Guard supported editors against saving stale drafts over
  externally changed records, while retaining unsaved work for review/reload.
- Preserve useful account-login failure codes and stages, prevent authorization
  code replay, and allow fresh sign-in after startup callback-read failure.
- Keep Workspace list ordering stable when switching the active Workspace.
- Respect IME composition, consumed keyboard events and open overlays in API
  shortcuts; confirm modified tab close actions and pending Database edits.
- Improve workbench surface and editor/data-grid contrast in both themes.
- Reconcile successful SSH Task saves immediately with the list and editor;
  prevent SFTP preview dispatch during a known active transfer in that session;
  cancel terminal animation callbacks during teardown.
- Check Workspace ownership before SSH session close/cancel or history flush,
  and preserve newer terminal history after an obsolete read fails.
- Keep Workspace navigation callbacks stable when feature slots refresh, avoiding
  a workbench render loop when returning to Database after Flow execution.

## [0.12.0] - 2026-10-23

Standard stable release after `v0.11.0`. See the
[Release Notes](docs/release/v0.12.0-release-notes.md) and
[final release verification](docs/testing/releases/v0.12.0.md).
Native install/update and detailed live-service/manual checks without evidence
remain **NOT VERIFIED**. The original RC checklist retains its preparation scope.

### Added

- **Flow Definition Cloud Sync** — Add whole-definition upload, update, deletion
  and keep-local/use-remote conflict choices to the existing Pro Cloud Sync
  client. Sync names, input declarations, steps and resource references; keep
  run history, actual runtime inputs/outputs, selected environment, execution
  snapshots and credentials on the device. Definitions have a 64 KiB cloud
  payload limit and reject recognized sensitive/device-local material; use
  runtime secret inputs instead of hardcoded secrets. Arbitrary secrets hidden
  in free text cannot be reliably detected. The RC checklist records the scope
  of the user's manual confirmation separately from detailed acceptance.
- **SSH Task parameter recall and reruns** — Explicitly restore previous
  parameters or prepare a rerun from completed history/result entries. Review
  and edit the parameters before starting a new run with the current saved task;
  previous runs and logs remain under existing retention rules. Resolve variable
  sources again and require sensitive manual values to be entered again. Legacy
  runs without context use current defaults; reruns do not resume failed steps.

### Improved

- **SSH Task sensitive inputs** — Compact sensitivity locks and independent
  show/hide controls; automatically sensitive names and Secret sources stay
  locked, including after history recall and manual edits. New preparation,
  environment changes and recall start masked. Preserve dialog edits during
  recall and reject stale variable-source versions before execution.
- **Cloud Sync live views** — Refresh saved workspace data across API, SSH,
  Database, Flow and variables/environments after remote data commits, including
  the workspace switcher. Preserve drafts and in-flight reads. Failed event
  subscriptions fall back to local reads; cloud polling stays in Rust.
- **SSH Task language and recovery** — Complete shared English/Chinese task
  labels and validation feedback. Distinguish initial loading, empty, failure
  and refresh errors, with retry and compact feedback in narrow panels while
  keeping an already-loaded task list usable.
- **First-use guidance and navigation** — Add actionable Flow and Database empty,
  loading and error states, direct Database connection setup with focus return,
  a title-bar MCP entry, Flow/Settings/MCP command-palette entries, and in-place
  MCP status refresh. Align sidebar creation controls and Flow keyboard
  navigation, keep SSH connection headers visible while scrolling, and add
  localized SSH log copy/export feedback. Clarify Workspace import/export scope.

### Fixed

- **MCP and Database read-only safety** — Share dialect-aware SQL classification
  to reject wrapped writes, `SELECT INTO` and assignment PRAGMAs in read-only
  paths. Establish and verify database-native read-only constraints for MCP reads
  and read-only connections before sending user SQL. Tighten SSH diagnostic
  argument validation to reject mutating forms. These checks do not replace a
  least-privilege database/SSH account or isolate external effects of functions.
- **MCP SQL confirmation and workspace isolation** — Require a parsed outer
  UPDATE/DELETE WHERE before waiving the existing guarded confirmation; comments,
  literals and nested queries cannot supply that proof. Bind Database driver
  lookup, permission checks, confirmation and execution to one workspace snapshot
  per call, including when the active workspace changes. A WHERE proves syntax,
  not selectivity; full-access policy retains its existing confirmation bypass.
- **Completed execution results** — Preserve completed API responses, SQL/row-edit
  results, SSH/SFTP outcomes, task start/cancel handles and session/trust/history
  mutation results when subsequent local activity logging fails. Return an
  explicit warning without retrying the operation. Release opened SSH sessions
  if terminal-history persistence fails; that storage failure still reports an
  error.
- **API history and diagnostics** — Show sanitized snapshots of the built request
  rather than the editor draft, normalize executed history fields and keep
  OpenAPI history matching compatible. Require review before reusing a history
  snapshot; block redaction markers and incomplete explicit Auth. Redact
  script-generated values in console, assertions and errors, including encoded
  forms and failure paths.
- **Flow Runtime** — Default Desktop runs to the active workspace environment,
  recover that default after a failed lookup/retry, and preserve manual choices.
  Retain completed step outcomes across timeout/cancellation races; mark an
  unconfirmed in-flight outcome as uncertain without automatic retry. Improve
  encoded-credential redaction in newly persisted run history.
- **Database result limits** — Report actual client-side truncation separately
  from SQL `LIMIT`, carry engine/response-size truncation through MCP, and keep
  the displayed row cap tied to the in-flight execution.
- **SSH history and MCP feedback** — Prevent stale task output from returning
  after cleanup or workspace changes while keeping other tasks' logs. Base PROD
  risk notices on the actual saved setting paired with each independent save.
  Remove unimplemented reserved capabilities from MCP health output.

### Maintenance

- Remove unused imports and a native-feature dead-code warning; explicitly use
  the Test channel in ordinary CI while Standard verify/build stay Stable.
  Existing lint complexity/size and bundle-size advisories remain; this does
  not add a new feature or change the release workflow.

## [0.11.0] - 2026-10-10

Standard stable release after `v0.10.0`, focused on portable Workspaces,
encrypted local backups, and safer credential handling.

### Added

- **Whole-Workspace import/export** — Move variables, environments, API
  definitions, SSH/Database connection settings, SSH tasks, Saved SQL, and Flow
  definitions together. Preview before importing into a new, independent
  Workspace; resource references are remapped and existing Workspaces stay intact.
  Sharing exports remove recognized secrets and omit device paths by default.
- **Password-encrypted local backups** — Protect a Workspace export with a
  password and optionally include saved connection passwords, key passphrases,
  secret variables, and API authentication values. Restore supported secrets
  locally, with fresh OS credential-store references for SSH/Database credentials.
  Paths can be reviewed and replaced during import; referenced files are not
  embedded. This is a local backup, not sensitive-data Cloud Sync.

### Fixed

- **Workspace MCP permissions** — Edit environment type and MCP permissions
  independently, including after import. Imports default to MCP disabled and
  honor an explicit local permission choice; show effective Auto permissions
  and warn when PROD settings override its default protection.
- **API editing and authentication** — Preserve edits made while Send/save is
  pending, resolve variables before Basic/Bearer/API Key authentication, and
  respect explicit Header/Query overrides. Scrub runtime credentials and their
  encoded forms from new history and diagnostics; startup repairs recognized
  sensitive fields in older history where source values remain available.
- **OpenAPI export** — Match history using redacted request snapshots and
  materialized authentication. Invalid Auth on one request no longer aborts a
  collection export. Omit response examples when historical credential redaction
  cannot establish safe provenance, including after credential rotation.
- **Secret editing and lifecycle** — Separate reveal from preserve/replace/clear
  intent, protect shared connection credentials during edits and deletion, and
  recover interrupted credential staging. Revealing a saved connection credential
  rechecks its current ownership without holding SQLite locks during OS reads.
- **Database browsing** — Open Design Table from the sidebar correctly and
  browse pages without requiring a full row count; navigation and row ranges
  reflect whether an exact total is available.
- **MCP, Flow, and startup stability** — Keep ephemeral SQLite state through
  cancelled acquisition, including MCP-driven Flow runs, and complete history
  repair rollback before subsequent startup writes.
- **Cloud Sync secret exclusion** — Apply the existing sensitive-variable rules
  even when a Secret flag is unset; unsafe older retries stay quarantined while
  safe local changes can be repaired. Sensitive values remain excluded from
  Cloud Sync, and Flow definitions/history remain local-only.

Backups contain definitions and supported credentials, not database files,
private-key files, histories, layouts, or a complete database image. Passwords
cannot be recovered. Review scripts, SQL, and free text for hardcoded secrets
before sharing; complete erasure of already-redacted legacy history is not claimed.

## [0.10.0] - 2026-09-30

Release after `v0.9.6`, adding local runbooks and easier exchange of API
and database resources.

### Added

- **Flow V1** — Build local runbooks that combine saved API requests, SSH
  tasks, and Database queries with Condition branches and Wait Until checks.
  Use the Canvas editor, pass typed inputs and step results, and inspect run
  history with step outcomes and polling attempts. Flow V1 is local-only;
  definitions and run history are not included in Cloud Sync.
- **Flow through MCP** — Let Codex and Cursor manage and run the same local
  runbooks, cancel runs, and read paginated run history. Execution follows
  workspace safety rules and required confirmations.
- **API Collection and Environment import/export** — Exchange collections
  in Unfour, Postman, and OpenAPI formats, and environments in Unfour and
  Postman formats. Preview imports before applying them, keep imported names
  distinct, and download exports directly. Environment secret values are left
  empty; review arbitrary scripts and free-form content before sharing exports.
- **Database table export** — Export one table's structure, data, or both;
  use SQL for structure and SQL, CSV, or JSON for data. MCP exports also
  support selected columns, filters, and row limits, with confirmation before
  exporting data without a limit.

### Fixed

- **openGauss support** — Improve server detection, catalog and table
  browsing, auto-increment column recognition, index metadata, native table
  DDL, and structure/data exports through PostgreSQL-protocol connections.
- **SQL execution context** — Keep the selected database and schema when
  opening queries, running scripts, and reopening history. Schema discovery
  no longer silently changes the execution context.
- **Saved SQL context** — Save and restore the query's database and schema,
  and group saved queries under the appropriate database in the sidebar.
- **Flow run safety and feedback** — Validate resource and variable references
  before execution, run the confirmed definition revision, and keep secrets
  redacted in persisted outputs and diagnostics. Show clearer validation,
  failure, cancellation, and history feedback.

## [0.9.6] - 2026-09-14

Maintenance release following the `v0.9.5` source tag, focused on MCP
diagnostics and long-running call control, plus Database, API, SSH, and
Workspace polish.

### Added

- **MCP diagnostics** — Add workspace-scoped database query history, database
  and SSH connection metadata updates/deletes, SSH connection tests and stored
  host fingerprint reads, with safe result schemas and guarded delete confirmation.

### Fixed

- **MCP long-running calls** — Keep stdio control messages responsive during
  tool execution, accept client cancellation, propagate it to execution where
  supported, and enforce a 120-second MCP safety deadline even when an API HTTP
  timeout is disabled. Bound queued calls and shutdown cleanup.
- **SQL draft close protection** — Closing a Query tab with unsaved user SQL
  asks for confirmation instead of discarding the draft. Empty or unmodified
  SQL still closes immediately.
- **Dangerous SQL confirmation** — Run shortcuts and Run buttons no longer
  confirm a pending dangerous run. Confirmation happens only from the dedicated
  Confirm run action.
- **Saved SQL open and save** — Opening saved SQL from the sidebar does not
  replace the current editor. Successful saves update the tab baseline; failed
  saves keep the draft dirty. Deleting saved SQL asks for confirmation.
- **API save and history feedback** — History shows loading, error, and retry
  states. The save dialog reports failures in place, keeps the entered name,
  and only marks a request saved after a successful write.
- **API save pending** — Repeat submits while creating a collection or folder
  are ignored, and the dialog stays blocked until the pending save finishes.
- **SSH batch close** — Close All, Close Others, and close-to-left/right ask
  once and disconnect only the confirmed sessions. Single-session close stays
  independent.
- **Workspace labels** — Truncated workspace names show in full on hover.
  Workspace safety-tier and variable-environment wording is clearer, and delete
  now states that local API, SSH, and Database resources are removed.

## [0.9.5] - 2026-09-12

Maintenance release following the `v0.9.4` source tag, focused on Database SQL
script execution, Cloud Sync defaults for new accounts, and workbench
navigation.

### Added

- **About-page feedback** — Add GitHub Discussions and issue links on the About
  page so early users can send feedback or report bugs without extra in-app UI.

### Changed

- **Database SQL script execution** — Run a SQL editor script as one command-bus
  call on one physical connection. Whole-script safety preflight runs first,
  execution stops at the first error, and each statement keeps its source range
  and outcome. SQL is no longer rewritten with LIMIT or dispatched by guessing
  whether it returns rows. Stop prevents later statements and waits for the
  current statement to finish.
- **Workbench navigation** — Keep unsaved editor drafts when switching modules
  or layout, and simplify the workbench chrome around the command palette and
  module activity bar.
- **SQL editor run actions** — Replace the implicit Run / current-statement
  action with adjacent Run All and Run Selected toolbar buttons. Run All always
  executes the full editor script, including when text is selected. Run Selected
  executes only the highlighted SQL and stays disabled when nothing is
  selected. `Ctrl+Enter` / `Cmd+Enter` now runs All;
  `Ctrl+Shift+Enter` / `Cmd+Shift+Enter` runs the selection.

### Fixed

- **Cloud Sync for new accounts** — First account activation on a device turns
  Global Sync on. Existing preferences, including a previously chosen Off
  setting, stay unchanged.
- **SQL confirmation identity** — Run All and Run Selected confirmation stays
  bound to the confirmed script after remount or schema auto-fill, does not
  fall back to another run mode, and confirmation prompts are no longer shown
  as execution failures.
- **Database credential references** — Saving a connection after rotating
  credentials into the current workspace keeps the current credential
  reference instead of submitting a stale blank-password reference.

## [0.9.4] - 2026-09-07

Feature release following the `v0.9.3` source tag, focused on multipart API
requests and Cloud Sync Protocol 5 compatibility.

### Added

- **Multipart form-data requests** — Add ordered text and file fields,
  duplicate keys, empty values, disabled rows, file picking, streamed uploads,
  and request-body history that preserves the actual body kind. File paths
  remain transient bindings and are not persisted or synchronized.
- **Cloud Sync Protocol 5 foundations** — Freeze the Protocol 5 client and add
  entity registry and reader-revision tracking for safer remote reconciliation.

### Fixed

- **Cloud Sync compatibility and apply safety** — Close Protocol 5 compatibility
  gaps, fail closed when remote changes cannot be applied completely, preserve
  local intent for replay, and resolve workspace delete tombstones that are
  already equivalent to local state.

## [0.9.3] - 2026-09-04

Maintenance release following the `v0.9.2` source tag, focused on API request
execution control and Cloud Sync reliability.

### Added

- **API request execution control** — Add a global desktop timeout, per-request
  overrides, and `0` for no timeout. Stop cancels the in-flight request and
  shows a cancelled state without writing history. Saved timeouts are included
  in Cloud Sync and collection import/export.

### Changed

- **MCP request timeouts** — Omitted `timeoutMs` uses a 60,000 ms safety
  default, `timeoutMs: 0` is unlimited, and positive values are used as given
  instead of being silently capped at 60 seconds.
- **Desktop Settings layout** — Combine Account and Cloud Sync under Account &
  Sync, keep Privacy with General, place Updates on About, and show the
  Stable/Test channel on the About page.

### Fixed

- **Cloud Sync after sign-in** — Expired sessions no longer permanently block
  pending changes. Sign in again to resume sync; the UI shows Sign-in required
  when the session has expired, or Cloud Sync plan required when the account
  no longer includes it, and keeps local work.
- **Cloud Sync ownership and pending changes** — Each local workspace keeps one
  cloud owner, pending changes survive sign-out or paused access, older
  workspaces upload previously unsynced API requests, and retrying a blocked
  API request sends the current local request.
- **Cloud Sync errors and diagnostics** — Distinguish temporary server,
  protocol, and rejected-request failures more clearly, show last push/pull,
  retry time, and server request details in diagnostics, and retry due work
  without waiting for the next periodic cycle.
- **API request naming and history** — Rename a request from the editor, keep a
  clear name on tabs, and show the saved name or a readable path in history.

## [0.9.2] - 2026-09-02

Maintenance and feature release following the `v0.9.1` source tag, focused on
MCP execution semantics, privacy-preserving telemetry, and workspace
usability.

### Added

- **Anonymous active-install telemetry** — Stable Desktop builds can record one
  privacy-preserving `app_active` event per installation per UTC day, with a
  first-run notice, Privacy settings, an independent OS-keychain installation
  ID, and no account, workspace, or feature-usage fields. Test/dev builds keep
  network telemetry disabled.
- **MCP environment-variable tools** — Add
  `unfour.api.set_environment_variable` and
  `unfour.api.delete_environment_variable` through the command bus, including
  empty values, metadata-preserving updates, sensitive-value masking, and
  policy confirmation for guarded deletes.
- **Store and product release assets** — Add the exact 300x300 Microsoft Store
  listing icon and refresh product screenshots, including Workspace
  Environments.

### Changed

- **MCP environment overrides and scripted replay** — `environmentId` now
  selects the environment for the entire request-variable and pre/post-script
  lifecycle without changing the Desktop active environment. Saved request
  replay runs through the shared command-bus script path, and scripted replay
  is treated as a write for read-only policy purposes.
- **Fail-closed MCP policy** — Every registered tool now has an explicit
  capability and risk classification; unknown or unclassified tools are
  denied, and destructive API request, collection, environment, and variable
  deletes are classified explicitly.
- **Per-module sidebar layout** — API, SSH, and Database sidebars now have
  independent defaults, bounds, and persisted widths, with compatibility for
  the legacy single-width layout.

### Fixed

- **Cursor MCP on Windows** — One-click Cursor configuration wraps sidecar
  paths that contain spaces (for example `D:\Program Files\Unfour\unfour-mcp.exe`)
  in `cmd.exe /c`, matching how Cursor still launches stdio servers.
- **Telemetry lifecycle and failure handling** — Delay the first stable-build
  attempt until after the notice grace period, cancel it immediately on opt-out,
  avoid aggressive retries or redirect following, and record a successful day
  only after a 2xx response.

## [0.9.1] - 2026-08-31

Maintenance release following `v0.9.0`, focused on release hardening, runtime
verification, and maintainability.

### Added

- **Public download manifest** — Publish a separate `stable/downloads.json`
  manifest for website and Download Worker installer links.
- **Coding-agent runtime guidance** — Document the real Codex and Cursor MCP
  verification journey and the troubleshooting loop around Unfour.

### Changed

- **Cloud Sync structure** — Split repository, reconciliation, and worker
  responsibilities into focused modules without changing package ownership.
- **Linux AppImage baseline** — Pin the Standard x86_64 build to Ubuntu 22.04
  and isolate its native Rust cache from older runner builds.
- **Release evidence and product messaging** — Clarify release limits,
  distribution support, and the backend-troubleshooting positioning.

### Fixed

- **Frontend lifecycle handling** — Harden account, Cloud Sync, update, API,
  Database, SSH, and shared UI hook lifecycles and remove related lint issues.
- **Safety regression coverage** — Expand account, database, SSH task,
  command-bus, Cloud Sync, and MCP coverage for high-risk execution paths and
  transactional rollback behavior.

## [0.9.0] - 2026-08-29

Released after `v0.8.0`, adding account-gated Cloud Sync, unified desktop and
MCP runtimes, and signed in-app updates with multi-channel distribution. An
active Pro subscription unlocks Cloud Sync in the same Unfour application.

### Added

- **Account and billing** — Add GitHub browser sign-in with PKCE and
  `unfour://auth/callback`, OS-keychain desktop sessions, account and
  entitlement state, and checkout/account-portal actions.
- **Cloud Sync** — Add local-first synchronization unlocked by an active Pro
  subscription for workspaces,
  API collections/folders/requests, environments and variables, SSH tasks, and
  SSH/Database connection definitions, with outbox retries, snapshots,
  tombstones, remote-workspace download, conflict resolution, and recovery.
- **Unified desktop and MCP runtime** — Share storage, command-bus setup,
  account context, and Cloud Sync initialization between the Tauri desktop and
  standalone `unfour-mcp` process, while retaining an ephemeral registry mode
  for CI and protocol smoke tests.
- **MCP client setup** — Add one-click Codex and Cursor configuration from
  Settings, including platform-aware sidecar/Store alias commands and safe
  preservation or backup of existing configuration.
- **Signed in-app updates and Store distribution** — Add in-app updates backed
  by signed updater artifacts for Standard builds and a separately
  contract-tested Windows x64 MSIX path managed by Microsoft Store.
- **Release candidate automation** — Add a reusable Standard build workflow for
  Windows x64, macOS arm64/x64, and Linux x64 AppImage candidates, with
  canonical artifacts, signatures, release checksums, and contract coverage.

### Changed

- **Distribution and release authority** — Split `standard` and
  `microsoft-store` at build time. Standard publishes NSIS, macOS, and Linux
  AppImage artifacts through GitHub/R2 and owns the Unfour updater, while Store
  builds disable the internal updater and use the Microsoft Store update path.
- **Release publication flow** — Resolve tags to exact commits, build once,
  reuse identical staged bytes for GitHub and R2, and promote
  `stable/latest.json` only after immutable artifacts and checksums pass.
  Production signing and publication secrets are read from the GitHub
  `production` Environment.
- **Local data profiles** — Keep Stable, Test, and Dev product roots isolated
  while desktop and MCP share the same resolver; preserve historical Community
  and Cloud Sync migration data.

### Fixed

- **MCP process lifecycle** — Handle EOF, broken stdout, and termination
  readiness cleanly, and avoid shutting down the Tokio runtime from an async
  context.
- **Windows Store and MSIX integration** — Use the stable `unfour-mcp.exe`
  execution alias and invoke PowerShell 7 for MSIX tooling.
- **Release artifact staging** — Correct the updater host, macOS updater
  artifacts, Linux publication to AppImage only, and stable updater promotion
  ordering.

### Security

- **Credential and sync isolation** — Keep account sessions in the OS keychain;
  keep secrets, credential references, local paths, and runtime history out of
  Cloud Sync payloads; and preserve workspace ownership and local-secret
  boundaries during external applies.
- **Artifact trust and Store boundaries** — Keep updater private keys and R2
  credentials out of tracked files, require signed Standard updater artifacts,
  and prevent Store builds from registering or invoking the internal updater.

### Verification notes

- **Verified real-environment journeys** — Recorded successful Windows install, launch,
  uninstall, and previous-Stable-to-new-Stable update; macOS arm64/x64 install
  and run; GitHub browser OAuth and Desktop callback/login; Creem Test checkout,
  webhook, entitlement, and billing portal; PostgreSQL and MySQL; SSH Terminal,
  SFTP, and SSH Tasks; and real Codex and Cursor MCP initialization, discovery,
  tool calls, and Unfour data/tool access.
- **Scoped follow-up verification** — Historical live multi-device Cloud Sync
  evidence exists, but the v0.9.0 unified-client multi-device regression
  remains `NOT VERIFIED` and will include single-device coverage. The first real
  Creem Production end-to-end transaction, MCP prod policy/confirmation,
  Linux AppImage runtime, real Microsoft Store/MSIX, and macOS Gatekeeper trust
  journeys also remain `NOT VERIFIED` without reducing the completed platform
  and Test-environment results.

## [0.8.0] - 2026-08-26

### Changed

- **Faster desktop startup** — Load feature modules on demand and pause
  inactive SSH and Database queries while preserving previously opened work.

### Fixed

- **Database query compatibility** — Improve PostgreSQL and MySQL/MariaDB
  execution for selected catalogs and commands that require the simple query
  protocol, including session, transaction, DDL, and `SHOW` statements.

## [0.7.0] - 2026-08-23

Feature release adding the connection sync-domain foundation for SSH and
database connections, while separating device-local saves from cloud-visible
mutations.

### Added

- **Connection sync-domain foundation** — Add revisioned connection snapshots,
  tombstones, external apply, shared domain contracts, workspace ownership
  validation, and command-bus transaction integration for SSH and Database
  connections. This is a local foundation for optional edition sync and does
  not enable a hosted sync service by itself.
- **Connection domain coverage** — Add command-bus coverage for local and
  external create, update, delete, no-op, workspace-boundary, and
  credential-cleanup flows.

### Changed

- **Device-local connection saves** — Keep local-only configuration and
  credential-reference changes out of cloud mutation streams while still
  allowing local activity to be recorded.
- **Connection CRUD paths** — Separate shared connection fields from
  device-local state for SSH and Database persistence, so revisions and sync
  status advance only when shared fields change.

### Security

- **Workspace-scoped connection handling** — Reject cross-workspace connection
  operations and keep credential references device-local, preserving compatible
  local credentials when external connection data is applied.

## [0.6.0] - 2026-08-21

Feature release adding the SSH task domain foundation for optional edition sync
and expanding MCP registry and response contracts, with workspace and
credential-scope hardening.

### Added

- **SSH task sync-domain foundation** — Add revisioned task and task-step
  snapshots, tombstones, external apply, workspace-delete cascade handling,
  and local-storage migrations. This is a local command-bus foundation and
  does not enable hosted sync by itself.
- **Connection-aware task entities** — Include connection context when
  listing SSH task entities so task-domain consumers can resolve their owning
  connection.
- **Ephemeral MCP registry mode** — Support an in-memory registry for MCP
  processes that should not persist registry state, with container packaging
  and registry smoke coverage.

### Changed

- **MCP response contracts** — Keep `structuredContent` aligned with declared
  `outputSchema` values and pass catalog context through `db.query_readonly`.
- **Workspace deletion consistency** — Cascade soft-delete tombstones to live
  API, Workspace, and SSH task children while preserving the caller-provided
  deletion timestamp.
- **SSH task persistence and transfer paths** — Preserve step-position and
  paging metadata and keep literal transfer paths device-local.
- **SSH terminal suggestions and history** — Stabilize command tracking and
  suggestion behavior.

### Fixed

- **Linux MCP build** — Enable the required Tokio macros so `unfour-mcp` builds
  on Linux.

### Security

- **Workspace-scoped database credentials** — Keep connection passwords and
  credential references scoped to the current workspace.

## [0.5.0] - 2026-08-18

Feature release adding persistent SSH command history and history-aware MCP and
terminal workflows, while extending the API domain foundation for optional
edition sync.

### Added

- **SSH command history and suggestions** — Persist workspace- and
  connection-scoped commands after remote echo, retain a bounded local history,
  and show prefix-based suggestions while typing at detected shell prompts.
  Arrow keys continue to reach the remote shell whenever the suggestion popup
  is closed.
- **MCP SSH history inspection** — Add the read-only
  `unfour.ssh.list_history` tool with workspace, connection, text, time-range,
  and result-limit filters so an agent can inspect recent commands and draft a
  reusable SSH task for explicit user confirmation.
- **API sync-domain coverage** — Add revisioned snapshots and external-apply
  handling for API collections, folders, and saved requests. This extends the
  local command-bus foundation for optional edition sync; it does not enable a
  hosted sync service by itself.

### Changed

- **Terminal history interaction** — Suggestions use an explicit popup:
  Up/Down selects an item, Tab or click inserts it, Escape dismisses it, and
  Enter always submits the user's current line.
- **Development hooks** — Install lefthook during `pnpm install` and format
  staged Rust and TypeScript files before commits.
- **Module responsibility splits** — Split oversized SSH task, MCP task,
  Workspace external-apply, Database controller, SSH Terminal, and API domain
  modules into focused files without changing their package ownership.

### Fixed

- **API external apply resilience** — Make collection, folder, and request
  apply behavior more robust around missing parents, rollback, OpenAPI import,
  and locally preserved redacted values.

### Security

- **History and API snapshot redaction** — Exclude password-prompt input and
  conservatively redact sensitive SSH commands. Redact credentials in API
  auth, headers, query parameters, URLs, JSON bodies, and form bodies while
  preserving existing local secrets when redacted snapshots are applied.

## [0.4.0] - 2026-08-11

Feature release extending the local MCP workflow with workspace variables and
SSH task automation.

### Added

- **MCP workspace variables and SSH tasks** — Add policy-aware workspace-global
  variable CRUD and complete SSH task management, execution, run inspection,
  cancellation, and cleanup tools over the existing command bus, including
  confirmation handshakes and LLM-facing masking.

### Changed

- **SSH Task workflow** — Add manual ordering and drag-and-drop task reordering,
  workspace/environment variable defaults, bounded live event handling, and
  cached run transcripts for more stable task execution.
- **Release and storage contracts** — Harden Stable/Test channel handling,
  release identity checks, and CI packaging safeguards for the NSIS sidecar
  lifecycle.

### Security

- **SSH task secret handling** — Mark task inputs as secret when requested and
  redact them from task output, errors, persisted logs, and MCP responses.

## [0.3.0] - 2026-07-30

Release candidate adding API request scripting and the transactional Workspace
domain foundation for future sync, together with desktop reliability and
workflow improvements.

### Added

- **API request scripts** — Save and run JavaScript before a request and after
  its response. Pre-request scripts can adjust the outgoing request and work
  with workspace or environment variables; post-response scripts can inspect
  responses, record tests, and write to a dedicated Console. Script status,
  timing, test results, and errors are shown in the response panel, and script
  definitions survive request persistence and OpenAPI import/export.
- **Transactional Workspace domain foundation** — Add revisioned Workspace,
  variable, and environment mutations; snapshots and tombstones; external
  apply support; and transaction-scoped hooks for edition-level sync
  composition. This is the local domain foundation and does not by itself
  enable a hosted sync service.
- **Isolated storage profiles** — Support stable, development, and test data
  roots, plus an explicit absolute data-directory override, while preserving
  the existing `~/.unfour` layout for stable installations without migration.
- **SSH terminal clipboard menu** — Add right-click actions for Copy, Paste,
  Paste Selected Text, and Select All, with platform-appropriate shortcuts.

### Changed

- **Workspace mutation consistency** — Route Workspace, variable, and
  environment writes through one transactional command path shared by desktop
  and MCP adapters. Active Workspace/environment selection, last-opened time,
  and default Workspace remain device-local preferences rather than sync
  mutations.
- **Edition extension surfaces** — Add app-shell hooks for Workspace actions,
  decorations, and variable decorations so edition-specific sync UI can
  integrate without moving business logic into the shell.

### Fixed

- **Windows installer with running MCP clients** — Detect and stop the
  `unfour-mcp` sidecar during NSIS install or uninstall, avoiding a stalled file
  replacement when an MCP client still holds the executable.
- **Database row actions** — Keep the row delete action visible when table
  editing becomes available after the initial grid layout.

## [0.2.0] - 2026-07-22

Minor release focused on SSH file transfer and task automation, shared workspace
variables, and multi-statement Database execution.

### Added

- **SSH SFTP remote files** — Browse remote directories, transfer files, and manage
  remote paths from a dedicated Files panel with context menus, multi-select, and
  drag-and-drop upload. The SSH sidebar adds Connections / Files / Tasks modes.
- **SSH Task automation** — Create and run multi-step SSH tasks (command, upload,
  download) with workspace-scoped templates, local path bindings, run history,
  streamed transcripts, and Save / Run editor UX. Run placeholders can prefill
  from the active workspace environment; executed commands are echoed in the run
  output.
- **Shared workspace variables** — Promote API environments to workspace-scoped
  variables with title-bar active-environment switching and a dedicated
  Environments editor (including dirty-leave confirmation). API request
  resolution overlays workspace defaults.
- **Database multi-statement Run** — Split editor SQL on semicolons and run
  Current / All statements sequentially, showing multiple result sets as
  sub-tabs.

### Fixed

- **Database table preview** — Stabilize table preview loading and remove
  placeholder loading rows that could flash incorrect grid content.

### Changed

- **API environments ownership** — Environment CRUD and storage move out of the
  API Client path into shared workspace variables; API Client consumes the
  shared workspace active environment.

### Docs

- Updated architecture docs for workspace variables package boundaries, data
  storage, and project structure.
- Updated SSH Terminal and API Client package docs for the new surfaces.

## [0.1.2] - 2026-07-20

Feature and reliability release focused on API interoperability, Database row
editing, and MCP/SSH stability.

### Added

- **OpenAPI collection export** — Export API collections as OpenAPI 3.1 from the
  collection toolbar, with shared dialog and tree actions in the API Client.
- **OpenAPI YAML import** — Import OpenAPI YAML into API collections through the
  http-engine OpenAPI import path.
- **Database table row editing** — Edit table rows with confirmation gating,
  optimistic concurrency checks, and bind-parameter SQL updates.
- **MCP API environment CRUD** — Manage API environments through MCP tools over
  the command bus.
- **Named secret operations** — Secret store supports named secret read/write
  helpers for credential-reference workflows.
- **Data grid UX** — Column resizing and JSON preview improvements in the shared
  data table / Database table grid.

### Fixed

- **SSH failed sessions** — Failed SSH session tabs and connection errors are
  preserved instead of being discarded silently.
- **MCP idle shutdown** — Idle shutdown is disabled by default so long-lived MCP
  clients are not interrupted unexpectedly.

### Changed

- **Database workspace controller** — Split Database page orchestration into
  dedicated hooks and connection/tree helpers while preserving existing query
  and schema flows.

### Refactored

- Split oversized backend modules into focused directories across
  `database-engine`, `http-engine` (api_client), `ssh-engine`,
  `unfour-command-bus`, and `unfour-mcp` tool handlers. Behavior is unchanged
  aside from the features listed above.
- Removed obsolete workspace implementation leftovers from the earlier
  workspace boundary cleanup.

### Docs

- Updated README screenshots and product overview copy for the current desktop
  modules.
- Documented MCP environment tools and idle-shutdown default in MCP docs.

## [0.1.1] - 2026-07-13

Maintenance and polish release following the 0.1.0 public launch.

### Added

- **Desktop extension slots** — The app shell now exposes module mount surfaces
  and extension slots (`packages/app-shell/src/extensions.ts`), enabling future
  pluggable desktop features without touching core layout code.
- **Release `core_commit` identity** — App system info and the About panel now
  surface the built `core_commit`, and the Community release identity config is
  unified across the build pipeline (`release.yml`, `build.rs`, `app.rs`).
- **Generic deep-link runtime support** — Deep links now resolve at runtime
  without hardcoded scheme handling.
- **i18n resource loading** — Extended the shared i18n provider to load
  additional resource bundles and added provider tests.

### Changed

- **Windows distribution** — The build now packages only the NSIS installer and
  drops the MSI requirement, simplifying the upgrade story (see
  `docs/release/distribution.md`).

### Fixed

- **Settings dialog** — Enlarged the settings window and removed the MCP tab
  height flash on open.

### Refactored

- **File-size discipline** — Split oversized source files into module
  directories across `unfour-core` (models), `unfour-mcp` (ssh tools),
  `workspace-engine`, `api-client`, `command-client` (types), and `packages/ui`
  (shell, tree-view). Behavior is unchanged; this improves maintainability and
  keeps the CI large-file gate green.
- **Shared styles** — Moved global styles out of `apps/desktop/src/styles.css`
  into dedicated `packages/app-shell/src/styles` modules (animations, host,
  index) and tightened the shared-token checks.

### Docs

- Marked API, SQLite, SSH, PostgreSQL, MySQL, and MCP release-verification
  checks as PASS.
- Updated README and distribution/release documentation to reflect the NSIS-only
  Windows packaging.

## [0.1.0] - 2026-07-09

First public release.

### Added

- **API Client** — Compose, send, save, and inspect HTTP requests with workspace
  environments and redacted history.
- **SSH Terminal** — Manage SSH connections and terminal sessions with split
  panes, host-key trust, and redacted log export.
- **Database** — Manage connections, browse schemas, run SQL with confirmation
  guardrails, and preview query results.
- **Workspace** — Scope requests, environments, connections, activity, tabs, and
  layout to a local workspace with unique names and per-workspace persistence.
- **Local MCP server** — Expose safe local diagnostic tools (API replay, SSH
  connection) to MCP clients over the command bus.
- **App shell & platform** — Single-instance app, settings window, structured
  local logs, centralized design tokens, and shared i18n.

### Security

- Credentials stored as references only; sensitive headers redacted in history,
  activity, and logs; keychain purged on connection delete; MCP tools reject
  forbidden write/control operations.

### Known limitations

- Signing is not yet complete; unsigned artifacts may trigger OS warnings.
- Windows distributes both NSIS `.exe` and MSI `.msi` for the same version. NSIS
  is recommended for ordinary users; MSI is available for MSI preference or
  software deployment management. Choose one format because installing both
  may create duplicate shortcuts or uninstall entries and confuse upgrades.
- Cross-format detection, automatic uninstall, and NSIS/MSI cross-upgrade are
  not implemented at this stage.
- macOS Apple Silicon and Intel packages are real-device verified, but remain
  unsigned and unnotarized; Gatekeeper may block them.
- Linux artifacts remain experimental/unverified until real-device smoke checks
  are complete.

[Unreleased]: https://github.com/zyqzyq/Unfour/compare/v0.18.0...HEAD
[0.18.0]: https://github.com/zyqzyq/Unfour/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/zyqzyq/Unfour/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/zyqzyq/Unfour/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/zyqzyq/Unfour/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/zyqzyq/Unfour/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/zyqzyq/Unfour/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/zyqzyq/Unfour/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/zyqzyq/Unfour/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/zyqzyq/Unfour/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/zyqzyq/Unfour/compare/v0.9.6...v0.10.0
[0.9.6]: https://github.com/zyqzyq/Unfour/releases/tag/v0.9.6
[0.9.5]: https://github.com/zyqzyq/Unfour/releases/tag/v0.9.5
[0.9.4]: https://github.com/zyqzyq/Unfour/releases/tag/v0.9.4
[0.9.3]: https://github.com/zyqzyq/Unfour/releases/tag/v0.9.3
[0.9.2]: https://github.com/zyqzyq/Unfour/releases/tag/v0.9.2
[0.9.1]: https://github.com/zyqzyq/Unfour/releases/tag/v0.9.1
[0.9.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.9.0
[0.8.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.8.0
[0.7.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.7.0
[0.6.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.6.0
[0.5.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.5.0
[0.4.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.4.0
[0.3.0-rc.1]: https://github.com/zyqzyq/Unfour/releases/tag/v0.3.0-rc.1
[0.2.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.2.0
[0.1.2]: https://github.com/zyqzyq/Unfour/releases/tag/v0.1.2
[0.1.1]: https://github.com/zyqzyq/Unfour/releases/tag/v0.1.1
[0.1.0]: https://github.com/zyqzyq/Unfour/releases/tag/v0.1.0
