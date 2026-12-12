# Flow V1

Flow is a local Workspace runbook module alongside API, SSH, and Database.
It composes existing capabilities; it is not a general workflow platform.

## Ownership and call path

`packages/flow` owns the canvas editor and run inspector. It imports
shared command-client and UI contracts, never another feature package.
App-shell provides navigation, lazy mounting, and a sidebar slot only.

`command-client -> Tauri adapter -> CommandBus -> FlowService -> FlowExecutor`
is the execution path. `crates/flow-engine` owns validation, expressions,
serial scheduling, cancellation, and SQLx persistence. Its executor port has
`prepare` and `execute` methods. CommandBus implements that port using the
existing API client, SSH task service, Database query command and Redis key check. No HTTP,
SSH protocol, credential storage, or database driver was added to Flow.
The HTTP engine exposes saved-auth materialization for callers without a UI.

## Persisted model

- `flow_definitions`: stable UUID, workspace ID, revision, definition JSON,
  updated timestamp and nullable `deleted_at`. Saves and deletes require the
  loaded revision; deletes increment both stored and JSON revisions and retain
  a tombstone. Tombstones cannot be read, edited, exported, or executed.
- `flow_runs`: stable UUID, workspace ID, originating Flow ID, status,
  cancellation flag, run JSON, start timestamp, heartbeat timestamp, and
  nullable finish timestamp (`finished_at`).
- Run JSON contains its own definition revision, explicit invocation context,
  prepared resource snapshots, node records, and attempt records. Attempts
  contain resolved input, structured output, stable error code, and duration.

Deleting a definition leaves its runs and all referenced resources intact.
Workspace soft-deletion tombstones its live definitions with the same timestamp
while preserving existing tombstones. It physically purges local Flow run
snapshots, runtime inputs, outputs and status for privacy, in the same
transaction. History has no synchronization tombstones. Every lookup requires
a live workspace. In-flight runs lose their local lease and cannot recreate
purged history; already-started remote effects remain subject to cancellation
limits. Editing a definition cannot change an existing Run.

Flow definitions are included in whole-Workspace import/export. Run history is
not exported. Definitions participate in [Cloud Sync](flow-definition-cloud-sync.md)
as complete documents under the existing workspace owner, Protocol 5 Outbox,
Worker and conflict mechanism. Runs, runtime inputs/outputs and credentials
remain local. Definition save, delete, bundle import and workspace cascade emit
transaction-scoped DomainMutations; bound workspace mutations retain durable
intent even offline or signed out. Import does not create a Cloud binding.
There is no separate Flow-only exchange format. See [Workspace bundle](workspace-bundle.md).

Definition-only Cloud Sync ships in v0.12.0 Standard stable (2026-10-23).
v0.11.0 shipped Workspace exchange without Flow Cloud Sync. Detailed
deployed-server compatibility and real two-device acceptance without scenario
evidence remain **NOT VERIFIED**; see the
[v0.12.0 release verification](../testing/releases/v0.12.0.md)
and the preserved [RC checklist](../archive/releases/v0.12.0-rc-checklist.md).

## Invocation and expressions

`FlowRunInput` explicitly provides `workspaceId`, `flowId`, `environmentId`,
`inputs`, `initiator` (`human` or `mcp`), and `confirmEffects`. Optional
`secretInputNames` identifies sensitive top-level inputs with custom names.
An absent/null environment means workspace variables only, never the UI's
active environment. Required input names are declared in the definition.
Run preparation reads workspace variables and the selected environment in one
SQLite snapshot. API templates and opt-in SSH defaults use those values for the
entire run, including probes. Editing variables affects the next run. The
snapshot stays in memory and is never added to the persisted resource plan.

Inputs are lightweight definitions: `name`, `type` (`string`, `number`,
`boolean`, `json`), `required`, optional `default`, `secret`, and optional
`description`. Names must be nonblank and unique. Runtime values are checked
without coercion; absent values receive defaults before required/type validation.
JSON accepts any JSON value, including null. Explicit null defaults are retained;
an omitted default remains absent. Extra runtime keys remain accepted for V1
compatibility. Secret defaults are rejected, including defaults under known
sensitive names. Declared secret names and per-run secret names both feed
redaction, including validation-failed runs.

Use `{"$ref":"/inputs/version"}` to preserve a JSON value's type, or
`"job=${/steps/start/body/jobId}"` to interpolate text. Paths use JSON Pointer
semantics, including `~0` and `~1` escaping. Missing paths fail the node.
Condition predicates have `left`, `op`, and `right`; operators are `eq`, `ne`,
`gt`, `ge`, `lt`, `le`, and `in`. Ordered comparisons require numbers; `in`
tests whether the resolved right-hand array contains the left-hand JSON value.
There is no expression evaluator or Script node.

Text interpolation is literal, including SQL and SSH inputs; it does not
escape or parameterize them. Only trusted values should enter command or SQL
text. Existing SSH task substitution and Database SQL safety still apply.

## Nodes and execution

The ordered step list runs serially. An omitted `next` proceeds to the next
step, a forward step ID jumps ahead, and `$end` completes successfully.
Condition selects exactly one of `ifTrue` / `ifFalse`; skipped nodes are
recorded. Branch arms should explicitly jump to their common continuation or
`$end` to avoid falling through into the other arm. Backward jumps are rejected.
The first error stops subsequent scheduling. There are no implicit retries.

Save and run preflight check references against every reachable incoming path.
A joined step can use a prior step's output only when that step ran on all
paths reaching the join. An arm that ends at `$end` never reaches the join.
Self, future and branch-only references fail with `FLOW_UNSAFE_REFERENCE`.
`/probe` is in scope only in the owning Poll or Wait Until predicates.
The actual field and value type are resolved at runtime.

| Node | Reference / arguments | Output |
| --- | --- | --- |
| API Request | Saved request ID; optional `url`, `body`, legacy `headers`/`query` replacements or `headersPatch`/`queryPatch` | `status`, `headers`, JSON-or-text `body`, `durationMs`, `historyId` |
| SSH Task | Task ID, explicit connection ID, `inputs` object, opt-in `workspaceDefaults` | `runId`, `status`, timestamps, redacted `log`, `logTruncated` |
| Database Query | Connection ID; `sql`, optional `catalog`, `schema`, `limit` | Existing Database query result, including columns and rows |
| Redis key check | Redis connection ID, exact UTF-8 `key`, optional Hash `field` and expected string `equals` | `exists`, `keyType`, `pttlMs`, `matched`. Supported as an action or a read-only probe. |
| Condition | Predicate and forward destinations | `matched` |
| Wait Until | Probe, success/failure predicates, fixed interval, total timeout, optional attempt limit and probe error policy | `result`, `attempts`, `elapsedMs` |
| Legacy Poll | Existing probe/predicate/interval/attempt limit | Original matching probe output, preserving old reference paths |
| Wait | Duration shorter than node timeout | `waitedMs` |

All referenced resources, including unchosen branches, are checked before any
node executes. Missing references produce a persisted `validationFailed` Run.
Resource identity is checked again before execution; changes fail explicitly.
API execution uses its prepared request. SSH and Database retain their owning
services' resource lookup semantics, with a small check-to-execution race if a
resource is edited concurrently. Resource locks/versioned execution are future
work, not a claim of transactional isolation across services.

HTTP status >= 400 produces a typed HTTP status error. Actions and legacy Poll
fail immediately. Wait Until applies its probe error policy. Failed HTTP attempts
can retain bounded, redacted response diagnostics as described below.
Each completed HTTP response attempts to record an `api.send_request` activity
with the method, status, run ID and step ID, targeting its history ID when available.
After a timeout or cancellation, the first second of the two-second grace
window allows optional API history and completion activity to finish normally.
The remaining time is reserved for reporting the result. A write that fails
or remains unconfirmed adds `API_HISTORY_RECORD_FAILED` or `ACTIVITY_RECORD_FAILED`
to the warnings. The HTTP result remains valid, including a confirmed error
status. This limit also covers activity for database writes and SSH task launch
or cancellation. A stalled SSH log lookup after observing the terminal task
status preserves that outcome and can add `FLOW_SSH_LOG_READ_FAILED`. The Flow
attempt journal remains mandatory.
Saved API scripts and multipart requests are rejected rather
than silently ignored. SSH logs are capped at 64 KiB; they are not a separate
typed stdout/stderr/exit-code tree.

### Action authoring compatibility

The dedicated API, SSH and Database inspectors keep the existing `FlowAction`
and engine expression model. Text fields insert `${/inputs/...}` or
`${/steps/...}` at the cursor; full `$ref` objects, complex values and raw
arguments remain in Advanced. Opening an existing definition does not migrate it.

API `headers` and `query` retain whole-group replacement, including empty arrays.
New edits use optional `headersPatch` and `queryPatch` arrays of
`{key, value, enabled}`. Header patches match case-insensitively, replace all
matching rows, and append enabled values; disabled patches remove matching rows.
Query patches match case-sensitively and consume original occurrences in order:
patching `tag=c` over `tag=a&tag=b` produces `tag=c&tag=b`. A disabled patch removes
one occurrence, further same-key patches consume subsequent occurrences, and
extra enabled patches append. Unmatched rows and duplicate values retain their
order. Query patches optionally carry `occurrence`, a nonnegative zero-based
index among original rows with the same exact key. This targets a duplicate
independently (including when earlier patches are removed). Patches without it
retain sequential consumption semantics; the editor freezes those targets when
editing. Header patches do not accept occurrence. Legacy whole-group replacements
are unchanged.

After Flow interpolation, overrides/patches merge into the saved request, then
URL, headers, query, body and auth resolve against the selected Flow environment,
then auth is materialized and the request is sent. Save and run preflight share
patch structure, empty-key and replacement/patch conflict validation; dynamic
references are revalidated after resolution. Removing a patch restores inheritance.
Before any side effect, the CommandBus checks statically known variable tokens
on the effective request after replacements and patches. A missing token makes
the run `validationFailed`. Tokens built by Flow expressions are deferred to
execution. A runtime-generated patch key can replace any row, so that group is
also deferred. The actual request is resolved again against the same snapshot.
The body remains a string using the saved body kind; JSON formatting is
explicit, and form bodies retain URL-encoded text. Interpolation stays literal
and does not add URL/SQL/shell escaping. Multipart remains unsupported in V1.

SSH input names come from `detectedInputs` on the task detail, filled by the owning
engine's scanner over enabled template fields. The Flow editor does not scan
templates itself. On first Task selection, the UI copies only `defaultConnectionId` into
the action if no connection was chosen. It never uses `lastUsedConnectionId`.
Existing selections are not rebound. New selections opt into
`arguments.workspaceDefaults: true`; legacy definitions without this flag keep
explicit-input-only behavior. Defaults match names case-insensitively, with the
Flow Run's explicitly selected environment overriding enabled workspace values.
Explicit `inputs` win, including an explicitly empty value (which fails required
input validation). Default values are not copied into definitions or resource
snapshots. Missing literal inputs fail preflight before any action executes;
dynamic references are checked again after resolution.
SSH secret flags follow the effective Workspace/Environment `isSecret` metadata,
Flow secret input values and sensitive input names. Ordinary version/service/path
inputs remain visible in logs. Explicit inputs override default values and their
metadata; values derived from Flow secrets remain secret even under another name.

Failed SSH actions retain `runId`, `errorMessage`, `log` and `logTruncated`;
HTTP failures retain status, body, headers, duration and history ID in attempt and
step output. Diagnostics are redacted before truncation, with each large payload
field limited to 32 KiB serialized and `diagnosticsTruncated` indicating clipping.
Existing 256 KiB attempt and 4 MiB history limits still apply. Failures stop normal
actions; Wait Until retains its existing typed transient-error retry policy.


Database SQL is a required multiline field. CommandBus validates required SQL
and a single statement on save and run preflight with the owning database
engine's dialect-aware splitter. The engine checks resolved SQL again before
execution. Dynamic `$ref` SQL cannot be fully checked until it resolves. Flow
does not bind execution to Saved SQL IDs.

## Wait Until

New definitions use `kind: "waitUntil"`. Each check executes a fresh probe;
on a successful response it evaluates `failureWhen` first, then `successWhen`.
A matching failure condition ends with `FLOW_FAILURE_CONDITION`, even if both
conditions match. A successful condition returns:

```json
{"result":{"status":200,"body":{"state":"success"}},"attempts":8,"elapsedMs":35210}
```

Later nodes use `{"$ref":"/steps/waitDeployment/result/body/state"}`. The
existing JSON Pointer reference syntax remains unchanged.

`probeErrorPolicy` defaults to `failImmediately`. `retryTransientErrors`
retries typed network/timeouts, HTTP 408/429/5xx, database pool timeouts or
transient connection I/O failures, and Redis timeout/connection errors. Permanent errors still fail fast. No diagnostic-message
parsing is used. Local history/persistence failures are never treated as probe
failures or retried. Each attempt retains its safe error code, including HTTP
status. Only a fresh successful probe output is evaluated against the predicates.

`intervalStrategy` is currently `fixed`; `intervalMs` is the delay after a
completed unsuccessful check. `timeoutMs` bounds the whole node, including
probes and waits. Optional `maxAttempts` counts all checks, including failed
probes, and defaults to no extra attempt cap. An explicit cap must be 1–1,000.
Timeout and existing history-size guards still apply when no cap is supplied.
The UI emphasizes Check every and Timeout, with the cap under Advanced.

Step history stores `startedAt`, `nextCheckAt`, attempts, and final `output`.
The inspector derives live elapsed time from the step start and shows the
latest result/error and next check. Finalization clears `nextCheckAt`.
Wait Until journals each attempt before dispatch, then writes its result and
the next check time together. Terminal results are journaled before returning.

```json
{
  "id":"waitDeployment", "name":"Wait for deployment", "kind":"waitUntil",
  "timeoutMs":60000, "intervalStrategy":"fixed", "intervalMs":1000,
  "maxAttempts":null, "probeErrorPolicy":"retryTransientErrors",
  "probe":{"capability":"api","resourceId":"saved-status-request-id","arguments":{}},
  "successWhen":{"left":{"$ref":"/probe/body/state"},"op":"eq","right":"success"},
  "failureWhen":{"left":{"$ref":"/probe/body/state"},"op":"in","right":["failed","cancelled"]}
}
```

The scope remains external state checks, not general Action Retry.

## Legacy Poll compatibility

Each attempt performs `probe -> condition -> wait -> probe`. `/probe` is
replaced with the newly returned output before testing the predicate. A Poll
never reschedules an earlier start action. For example, POST a job once in an
API step, then probe its status using the job ID:

```json
{
  "id": "poll", "name": "Wait for job", "kind": "poll",
  "timeoutMs": 30000, "intervalMs": 1000, "maxAttempts": 20,
  "probe": {
    "capability": "api", "resourceId": "saved-status-request-id",
    "arguments": {"url": "https://service/status/${/steps/start/body/jobId}"}
  },
  "predicate": {"left": {"$ref": "/probe/body/ready"}, "op": "eq", "right": true}
}
```

API probes must use GET/HEAD. Database probes require a read-only connection
and the existing SQL safety checks. SSH probes are not supported in V1.
Method/connection restrictions express a read intent; the server remains
responsible for GET semantics. Probe failures fail fast. Exhaustion records
`FLOW_MAX_ATTEMPTS`; the timeout covers all probes and waits together.

Definitions allow 1–100 steps; node timeouts are 1–3,600,000 ms, check intervals
10–60,000 ms, and attempt limits 1–1,000. Inputs are limited to 256 KiB,
prepared snapshots to 2 MiB, each output to 256 KiB, and accumulated node
history to 4 MiB. Database row limits are capped at 1,000. These are execution
guards, not a database retention policy.

## Cancellation, recovery, and sensitive values

Cancellation persists intent, stops subsequent scheduling, and signals the
active executor. HTTP aborts by dropping the request future, SSH uses task
cancellation, and Database cannot roll back a query it drops. A bounded
two-second grace lets an in-flight action finish. A result that arrives in
that window is kept: success stays success and a confirmed failure stays a
failure, including when timeout, heartbeat cancellation, and completion become
ready together. `FLOW_CANCELLED` and `FLOW_TIMEOUT` are only for steps that
stopped before an external attempt was in flight, or whose executor reported a
clean stop. An external attempt that does not report back is `failed` with
`FLOW_OUTCOME_UNCERTAIN`, so it is not recorded as a timeout or cancellation
that would be safe to retry. Run status values are unchanged. Remote effects
may already have occurred and are never described as rolled back. There is no
automatic retry.

If SSH Task history is cleared before Flow observes the task's terminal status,
Flow records `FLOW_OUTCOME_UNCERTAIN` and skips the remaining steps.

If an uncertain SSH result would exceed the history limit, the runner keeps
the error code and drops that attempt's diagnostics. It also omits the resolved
arguments if they still exceed the limit. The remaining steps stay skipped.

Running nodes heartbeat every 100 ms. Reads mark a run with a heartbeat older
than 30 seconds as `interrupted`; unfinished steps become interrupted/skipped.
There is no automatic replay after process loss, avoiding duplicate effects.

Execution values live in memory; persisted and returned Run views are redacted.
Known sensitive keys/headers and explicitly named secret inputs are removed,
including copies in outputs. Inline secrets in recognized sensitive definition
fields are rejected; references to runtime inputs are allowed. Existing
credential references remain references. Historical definitions are redacted
snapshots, not credential backups or automatically replayable payloads.
Arbitrary secrets embedded under innocuous names cannot be inferred reliably;
use `secretInputNames` and existing credential storage. Underlying capabilities
retain their own history/redaction policies. Flow passes the original private
input values, including nested leaves, to the HTTP history scrubber. This covers
custom header names and echoed response bodies without changing the request on
the wire. Older history rows cannot reliably recover the original secret labels
and are not rewritten. Clear affected local API history and rotate credentials
if an older run may have exposed them.

## Data compatibility and UI context

Definitions and full run snapshots retain JSON storage. The
`20260921000000_core_flow_run_summary.sql` SQLite migration adds
`flow_runs.finished_at` and backfills it from each old snapshot's `finishedAt`
without rewriting `run_json`. History summaries read independent columns,
including `finished_at`, without reading or decoding `run_json`.
Reading legacy `inputs: ["value"]` normalizes each name to a required JSON
input, preserving historically accepted number/boolean/object values. Saving a
definition writes the structured form under the existing revision check.
Historical Run JSON is not rewritten when a definition is edited or read.
Old runs without progress/output fields decode with null defaults. Existing
`poll` nodes keep their original execution/output contract; no reference-path
rewrite or automatic node conversion occurs. Both node variants are labeled
Wait Until in the UI, while new nodes use the richer contract above.

Run and Step statuses are enums, preserving all existing serialized values:
run `running`, `succeeded`, `failed`, `timedOut`, `cancelled`, `interrupted`,
`validationFailed`; step adds `pending`/`skipped` and excludes `validationFailed`.
The frontend uses the corresponding string unions.

Flow selection, New Flow, accepted discard, and workspace changes reset run
inputs to that definition's defaults and reset manual secret names. Editing an
input's name, type, secret flag or default, or removing it, clears its previous
run value and manual flag. Unrelated JSON extension keys and prefills survive.
Each time the desktop Run dialog opens, it snapshots the Workspace's active variable
environment, or workspace-only if none is active. Without cached environment
data, default initialization stays pending through query failures until the
first successful query/retry while the current dialog is open. It may fill the
default only if the user has not selected an environment (including
workspace-only); manual choices, resets and reopens replace the pending context.
Once initialized or manually selected, subsequent query or title-bar changes
never replace the selection. Submission is blocked while the environment is
unresolved or its query has failed. Submission explicitly passes
the selected environment and still requires confirmation. MCP's absent/null
environment continues to mean workspace-only. Run details display the recorded
`context.environmentId` as an ID, without inferring a historical name from the
current environment list. Workspace DEV/TEST/PROD is a workspace type used by
the Auto MCP policy; variable environments and explicit MCP permissions are
separate settings.
JsonField synchronizes external values while retaining invalid local edits
until reset/correction. Input definitions drive typed run fields. Run confirmation
shows the Flow/workspace/environment and masks declared/manual/known-sensitive
inputs. The editor preflights listed resource metadata for missing resources,
API scripts/multipart, GET/HEAD probes and read-only DB connections; Rust still
enforces the authoritative execution checks.

## MCP callers and current limits

CommandBus already exposes `list_flows`, `get_flow`, `save_flow`, `delete_flow`,
`run_flow`, `list_flow_runs`, `get_flow_run`, and `cancel_flow_run`.
MCP registers `unfour.flow.list`, `unfour.flow.get`, `unfour.flow.save`,
`unfour.flow.delete`, `unfour.flow.run`, `unfour.flow.cancel_run`,
`unfour.flow.list_runs`, and `unfour.flow.get_run`
through `MCP -> CommandBusAdapter -> CommandBus -> FlowService`. Desktop and
MCP use the same FlowDefinition, validation/revision semantics, engine, SQLite
records and redacted history. MCP definitions open directly in Canvas; no
adapter-specific execution or persistence model exists. Initiator is provenance,
not permission: MCP sets `initiator: mcp` itself. These tools save, run, cancel,
and query Flows. They do not generate a troubleshooting playbook.

Flow runs are conservatively classified as execution regardless of their nodes.
Workspace policy is checked before the handler: auto dev allows execution,
auto test is guarded, auto prod/read_only blocks it, and disabled blocks all
Flow tools. Explicit policy overrides retain the existing MCP semantics.
Both guarded and full_access require Flow's per-run side-effect consent via
existing MCP payload-bound confirmation. The fingerprint includes the current
saved definition/revision, workspace, environment, inputs and secret names;
changing these before retry requires a new confirmation. Only after verification
does the adapter set `confirmEffects=true`. Callers cannot supply that field or
spoof initiator. Save requires its nested workspaceId to match the workspace
whose policy was evaluated. Cancellation is also policy-checked execution and
does not undo effects. The existing engine still owns resource validation,
secret redaction, cancellation and interruption recovery.

Tool input/output schemas describe the wire contracts; successful structuredContent
contains exactly `{flows}`, `{flow}`, `{deleted, flowId}`, `{runs}`, or `{run}`.
Confirmation and
policy errors use the existing MCP error content without success structuredContent.
See [MCP tools](../mcp/tools.md) for arguments and confirmation usage.

MCP passes its confirmed revision through CommandBus to FlowService. The service
checks the revision on the same owned definition subsequently used for execution,
before resource preparation or Run creation. A mismatch returns
FLOW_CONFIRMATION_STALE and requires a new confirmation; later edits cannot
replace the pinned definition. Desktop also forwards the editor revision for execution.
Desktop and MCP deletion require `expectedRevision`; the MCP confirmation token
is bound to that same revision and the final SQL delete checks it again.
MCP flow.list uses FlowSummary (id, workspaceId, name, revision), projecting
metadata without deserializing steps/inputs; Desktop list still returns definitions.
Referenced resources retain the concurrent-edit limitations described above. MCP process exit
stops its background runs; stale leases become interrupted through shared history.
Keep the MCP connection alive while a run is active.

The UI polls the selected active Run and, while History is open, summaries
containing running Runs. `flow_runs_list` / `listFlowRuns` return at most 100
`FlowRunSummary` records (id, flowId, status, startedAt, finishedAt), with
`outcomeUncertain: true` when a failed run has error `FLOW_OUTCOME_UNCERTAIN`.
History reads these fields from independent columns without decoding `run_json`. It loads on
open; selecting an entry loads its full snapshot with `getFlowRun`. Completion
invalidates History for its next open or active refresh. The summary migration
adds `finished_at`, backfilled once from snapshots; writes and stale-run recovery
keep it equal to snapshot finishedAt. Snapshot semantics are unchanged. The
desktop history browser loads at most 100 summaries and has no pager, pruning,
or deleted-Flow history browser. MCP `unfour.flow.list_runs` pages with a
cursor; see the [tool contract](../mcp/tools.md). Retained runs remain accessible by ID through the service. Definition
drafts survive module switching but are not persisted across workspace changes
or application restarts. Browser preview supports authoring only; execution
requires the desktop backend and is never simulated as success.

Parallelism, Sub-flow, arbitrary loops, Script, Scheduler, Webhook, LLM/Agent,
Plugin, Team/RBAC, automatic resume, and synchronization of Flow run history or
runtime data are outside V1. Definition-only Cloud Sync is implemented in the
current client under the [separate sync contract](flow-definition-cloud-sync.md).

Flow diagnostics use resolved auth configuration as credential provenance,
including custom API-key names in headers/query and Basic credentials. SSH
preflight retains unresolved bindings so sensitive input reference fields
remain secret after expression resolution. Frontend and backend Flow name
checks normalize separators and recognize common secret-bearing names such as
`DEPLOY_TOKEN`, `DB_PASSWORD`, `apiKey`, and `privateKey`. Ordinary bindings
remain visible; this is not blanket masking of SSH inputs.

The [Flow integration checks](../testing/integration/flow.md) cover branch joins,
legacy definitions, revision-pinned runs and limits of loopback evidence.
