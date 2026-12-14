# API Client, workspace exchange and Cloud Sync

Use a disposable local workspace, a loopback HTTP recorder and distinguishable synthetic public and secret values. Read the [API execution contract](../../architecture/api-command-bus.md), [storage model](../../architecture/data-storage.md), [bundle format](../../architecture/workspace-bundle.md) and [sync invariants](../../architecture/cloud-sync-invariants.md).

| Area | Exercise | Expected observation |
| --- | --- | --- |
| API requests and scripts | Resolve request-local, selected-environment and workspace values with overlapping keys. Include a disabled override, saved auth, a script-derived value and a loopback response echo. Fail the pre-script, then fail a post-script after HTTP completes. | The recorder sees only the intended request. Pre-script failure prevents sending. Completed responses survive post-script or history errors. Check console, assertions, activity, history and MCP text/structured results for synthetic secret leakage. |
| History and rerun | Compare the executed request snapshot with the recorder, open a historical request with embedded query parameters, then open the saved template. | Enabled rows, sent body and query reflect execution. History is a redacted, lossy snapshot. Reuse requires review of auth, variables and scripts. A historical redaction marker cannot be sent as a credential. |
| cURL and collection exchange | Preview a literal synthetic cURL command, edit or cancel it, then import into an unsaved tab. Export/import collections and environments separately, including disabled rows, a name collision, missing file bindings and redacted variable values. | No command/network execution on paste or preview. Confirmed collection imports reconstruct fresh IDs/relationships. A conflicting name is allocated in the transaction. Secret values and local files do not cross the sharing boundary. |
| Workspace bundle | Use a workspace with legacy definitions, ordered collections, saved SQL routes, Redis data and a Flow referencing saved resources. Export a sharing bundle and a password-protected backup. Cancel a native picker, import twice and try an invalid reference or wrong password. | The declared envelope matches the content. New IDs preserve internal relationships. No partial workspace after failure. New workspace starts with MCP disabled unless the local operator selects a policy. History, host trust and Cloud bindings stay local. Check backup options against the [per-field contract](../../architecture/workspace-bundle.md#encrypted-envelope-and-local-credentials). |
| Sync and credentials | With a synthetic binding, change cloud-bound data while paused, offline or signed out. Simulate an uncertain push, local secret rotation, duplicate delivery and a conflicting remote edit. Reopen the editor before and after remote commits. | Business rows and safe outbox intent commit together for one durable owner. Preserve the original retry identity. Applying an external mutation does not echo it back. A local value stays local when a remote secret projection omits its value. Refresh only after commit and preserve unsaved drafts. |
| Large sync deletions | Rename only the parent on B. On A delete an environment with 200 variables or a collection with two nested folders and 198 requests. Let B finish a pull between A's Push transactions. Reopen A, sync an intentional leaf deletion from B, accept it on A, then retry the remaining tree after an unknown result. | The 201 pending deletions survive together. Independent work reaches B. The remaining 200 operations retry as one identical request. Keep Local on B retains the renamed parent and every remaining child. |

From the repository root:

```sh
pnpm exec vitest run packages/api-client/src packages/workspace-local/src
cargo test --locked -p unfour-http-engine --lib
cargo test --locked -p unfour-command-bus --lib workspace_bundle
cargo test --locked -p unfour-mcp -p unfour-core -p unfour-ssh-engine --lib outbound_safety
cargo test --locked -p unfour-cloud-sync
```

The [exchange tests](../../../crates/unfour-command-bus/src/workspace_bundle/outbound_tests.rs)
compare plain sharing, encrypted restore and external apply with the saved local
request. The [MCP regression](../../../crates/unfour-mcp/src/command_bus_adapter_tests/saved_request_safety.rs)
checks both tool result channels before and after an edit. The
[outbox tests](../../../crates/unfour-cloud-sync/tests/outbox/variable_secrets.rs)
cover variables captured in the transaction and API payloads derived from
domain snapshots.

The [two-client worker regression](../../../crates/unfour-cloud-sync/tests/worker/wire_recovery/large_deletes.rs)
uses separate SQLite clients and a mock transport. Before the fix, replaying
the actual 50- and 151-operation Push requests separately left 150 of 200
variables after the first pull and still 150 after Keep Local. The fixed
test also pauses the second Push of independent work while B pulls the first.
It restarts both the deletion and Keep Local restoration after a lost response,
with the parent retry scheduled later than the child retries. The scheduler
must wait for the parent and reuse the original operations.
The [parent conflict cases](../../../crates/unfour-cloud-sync/tests/worker/wire_recovery/large_deletes/parent_conflicts.rs)
let B upload its rename while A's deletion is held. Using the cloud version on
A must restore the entire tree or leave the review and all 201 intents intact.
Keeping A's local deletion leaves it queued with the size warning.
The [lost-response case](../../../crates/unfour-cloud-sync/tests/worker/wire_recovery/delete_batches.rs)
checks a single 200-operation Push whose server cascade spans two Changes pages.

Inspect the [MCP projection regressions](../../../crates/unfour-mcp/src/command_bus_adapter_tests/environment_secrets.rs) separately from [SQLite variable persistence](../../../crates/workspace-engine/src/workspace/variable_persistence.rs). A variable's `is_secret` flag controls masking and projection. Its local SQLite value may still contain plaintext, including disabled or soft-deleted rows. The [storage audit](../../archive/testing/2026-11-15-environment-secret-storage-audit.md) records the legacy data and migration problem. Masking does not establish encrypted storage. Use synthetic values for evidence.

For independent evidence, exercise packaged native file dialogs and the OS credential store, as well as hosted sync with two authorized devices. Verify offline replay, both conflict choices and client compatibility on that deployment. Keep the observed client/server versions and results in [release verification](../release-verification.md). The [historical script audit](../../archive/testing/api-script-diagnostics-redaction-2026-10-15.md), [exchange report](../../archive/testing/collection-environment-exchange.md) and [credential backup checks](../../archive/testing/secret-backup-storage.md) preserve the original fixtures and scope.
