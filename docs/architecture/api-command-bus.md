# API CommandBus structure

Updated on **2026-11-15 (Asia/Shanghai)** for the API command structural refactor.
The adapter call chain remains `adapter -> CommandBus -> service -> driver`.
No public method signature, database schema, Cloud Sync protocol, or MCP tool
contract changes with this split.

## Command ownership

[`api_commands.rs`](../../crates/unfour-command-bus/src/api_commands.rs) is the
private module assembly facade. Its four private child modules define inherent
`impl CommandBus` methods, so Tauri, MCP, and other callers keep using the same
`CommandBus` API without forwarding wrappers or a second command framework.

| Module under `api_commands/` | Responsibility |
| --- | --- |
| `environments.rs` | Legacy API Environment compatibility methods; preserve variable IDs, secret classification, and descriptions, and pass the existing snapshot to the checked workspace update |
| `collections.rs` | Collection and Folder CRUD, moves and ordering, checked renames, and Folder delete snapshots; orchestrate the existing API Client Service |
| `requests.rs` | Request save/update/duplicate/delete, moves and ordering, saved-request and History queries; keep request route writes inside the same domain transaction |
| `execution.rs` | Direct sends and Saved Request Replay, including replay from an already authorized snapshot; delegate to existing environment, routing, and script execution paths |

`workspace_layout` and `workspace_layout_update` delegate to the Workspace
Service in [the workspace command module](../../crates/unfour-command-bus/src/core_commands/workspace.rs).

## Existing boundaries retained

| Existing module | Responsibility retained |
| --- | --- |
| [`api_execution.rs`](../../crates/unfour-command-bus/src/api_execution.rs) | Execution registry, cancellation leases, timeout preferences and validation |
| [`api_script_commands.rs`](../../crates/unfour-command-bus/src/api_script_commands.rs) | Script execution orchestration through `send_api_request_via`, including pre/post environment commits and result preservation |
| [`api_routes.rs`](../../crates/unfour-command-bus/src/api_routes.rs) | Route selection and preview checks, SSH revision checks, and routed HTTP transport |
| [`workspace_variable_commands.rs`](../../crates/unfour-command-bus/src/workspace_variable_commands.rs) | Workspace Environment mutation, selection, variable resolution, and auth materialization used by API and other command paths |
| [`ApiClientService`](../../crates/http-engine/src/api_client.rs) | Collection/Request domain operations, revision and snapshot checks, HTTP execution, executed-request snapshots, History, and secret projections in its existing child modules |

The extraction does not move domain logic into adapters or duplicate Service
validation, workspace isolation, permission checks, or execution entry points.

## Transaction and completion contracts

Authoring commands continue through the existing
[`transaction.rs`](../../crates/unfour-command-bus/src/transaction.rs) helpers.
The order remains: begin transaction; execute the Service operation and any
request route write; derive and record `CommandActivity`; reconcile credential
references; run transactional mutation hooks; commit; perform credential garbage
cleanup. The existing no-mutation Activity policy is unchanged. Service,
Activity, credential reconciliation, or hook errors before commit roll back the
transaction. Durable Outbox intent produced by installed mutation hooks stays
atomic with the business mutation.

Routed save/update writes use the same connection as the Request mutation.
Duplicate reads the original route before duplicating and writes the copied
route before finalization. Revision checks stay in the Service; the Folder
delete-snapshot comparison stays in the CommandBus executor, using the Service
snapshot read on the same transaction connection. Activity action names,
targets, details, and mutation order are unchanged.

HTTP completion is separate from authoring transactions. Once a complete HTTP
response is available, History or completion Activity failure adds warnings and
retains the response. Post-script failure or cancellation also retains that
response and already committed environment changes. Once post-script persistence
starts, execution waits for its acknowledgement and cleanup even if cancelled;
an uncertain or already committed local outcome must not be hidden by dropping
the future or treated as a reason to resend the HTTP request.

## Execution paths remain distinct

- Direct send selects the environment, resolves variables and auth, resolves the
  desktop timeout, selects routes, sends HTTP, then records completion Activity.
- Plain Saved Request Replay checks the requested workspace, builds the saved
  input with `mcp_timeout` (60 seconds by default), resolves environment and
  secrets, selects the saved route, then sends HTTP. It does not gain a new
  completion Activity call through this refactor.
- Scripted replay uses the supplied saved definition and delegates to the
  existing script path. An already authorized snapshot is not replaced by a
  fresh request read. The script path registers cancellation before preparation,
  fixes the environment and route, runs and commits a successful pre-script,
  resolves the final request and secrets, sends HTTP, completes the post phase,
  then records Activity. Pre-script failure prevents HTTP execution.

Runtime secrets and derived script values continue to reach the intended wire
request while snapshots, History, diagnostics, and Activity use the existing safe
projections. Completion Activity obtains the method from the sanitized executed
snapshot. Cancellation cleanup, timeout defaults, warning codes, and the order
of these paths are compatibility constraints, not consolidation opportunities.

Before substituting variables, the script path reads the credential fields of
the request **after** the pre-request script. It keeps the effective temporary
and environment bindings in these templates for both commits. For example,
`Cookie: sid={{part}}` protects the value of `part` even when neither the
original login JSON nor the full cookie appears in the variable being saved.
For headers assembled inside JavaScript, the host also checks explicit
temporary writes for whole strings from the original enabled Secret JSON.
The write markers expire after each phase. An explicit same-value write
can correct a legacy public flag. Diagnostic masking alone does not make an
ordinary temporary value Secret. Arbitrary transformations can lose provenance.
Mark destinations that hold credentials as Secret before sharing.

## Request history and exchange

The HTTP engine derives the optional executed-request snapshot from the built
request. Older responses may have no snapshot. History readers accept both
legacy URL-embedded query parameters and the separately recorded query rows.
A history entry omits auth, script state and original variable bindings.
Reusing it requires review. A saved-template rerun resolves the current saved
definition and selected environment. Execution rejects redaction placeholders.

The [security model](security-model.md) distinguishes local editing and
execution from diagnostic and portable copies. Project saved request URLs,
including legacy URL-derived names, before truncating a list preview.
A name generated from an earlier URL can survive a URL or method edit.
Apply the request's current Auth query target to that embedded URL as well.
The 120-character limit can cut off a password before `@host`. For capped
method-and-URL names, including copies, hide the incomplete authority when
it resembles user information. Preserve ordinary titles, host ports, IPv6
literals and unrelated query parameters.
For redacted rows, match headers case-insensitively and query/form names
case-sensitively. Consume every occurrence in order, including disabled rows
and references. Multipart text uses its stable part ID. Redacted external
values can recover a matching local value. A new device needs its own secrets.

HTTP uses Tree-sitter's JavaScript grammar to distinguish assignment targets,
lookup keys and literal values without executing scripts. Preserve the exact
source of dynamic bindings, including comments, guards and calls such as
`pm.environment.set('token', pm.response.json().access_token);`.
If a script contains a recognized hardcoded credential,
sync and workspace bundles carry the existing redaction marker for that
whole script. Collection exports omit the unavailable script. When reading
a marker, including a legacy masked line, keep the complete local program
or leave a new slot empty. A complete remote edit replaces the script.
An explicit null still removes it. Pre-request and post-response slots
are independent.

Collection and environment exchange have separate preview and commit steps.
Preview uses the same decoder as import. Commit validates again, allocates IDs
and resolves copy-name conflicts inside the business transaction. Collection
imports preserve request and folder relationships. An environment import
creates a new environment. It preserves the secret flag for a redacted variable
and imports its value as empty. Multipart file bindings must be reselected
locally. See the [API/workspace integration checks](../testing/integration/api-and-workspace.md).
