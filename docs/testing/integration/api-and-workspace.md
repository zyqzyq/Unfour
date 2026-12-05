# API Client, workspace exchange and Cloud Sync

Use a disposable local workspace, a loopback HTTP recorder and distinguishable synthetic public and secret values. Read the [API execution contract](../../architecture/api-command-bus.md), [storage model](../../architecture/data-storage.md), [bundle format](../../architecture/workspace-bundle.md) and [sync invariants](../../architecture/cloud-sync-invariants.md).

| Area | Exercise | Expected observation |
| --- | --- | --- |
| API requests and scripts | Resolve request-local, selected-environment and workspace values with overlapping keys. Include a disabled override, saved auth, a script-derived value and a loopback response echo. Fail the pre-script, then fail a post-script after HTTP completes. | The recorder sees only the intended request. Pre-script failure prevents sending. Completed responses survive post-script or history errors. Check console, assertions, activity, history and MCP text/structured results for synthetic secret leakage. |
| History and rerun | Compare the executed request snapshot with the recorder, open a historical request with embedded query parameters, then open the saved template. | Enabled rows, sent body and query reflect execution. History is a redacted, lossy snapshot. Reuse requires review of auth, variables and scripts. A historical redaction marker cannot be sent as a credential. |
| cURL and collection exchange | Preview a literal synthetic cURL command, edit or cancel it, then import into an unsaved tab. Export/import collections and environments separately, including disabled rows, a name collision, missing file bindings and redacted variable values. | No command/network execution on paste or preview. Confirmed collection imports reconstruct fresh IDs/relationships. A conflicting name is allocated in the transaction. Secret values and local files do not cross the sharing boundary. |
| Workspace bundle | Use a workspace with legacy definitions, ordered collections, saved SQL routes, Redis data and a Flow referencing saved resources. Export a sharing bundle and a password-protected backup. Cancel a native picker, import twice and try an invalid reference or wrong password. | The declared envelope matches the content. New IDs preserve internal relationships. No partial workspace after failure. New workspace starts with MCP disabled unless the local operator selects a policy. History, host trust and Cloud bindings stay local. Check backup options against the [per-field contract](../../architecture/workspace-bundle.md#encrypted-envelope-and-local-credentials). |
| Sync and credentials | With a synthetic binding, change cloud-bound data while paused, offline or signed out. Simulate an uncertain push, local secret rotation, duplicate delivery and a conflicting remote edit. Reopen the editor before and after remote commits. | Business rows and safe outbox intent commit together for one durable owner. Preserve the original retry identity. Applying an external mutation does not echo it back. A local value stays local when a remote secret projection omits its value. Refresh only after commit and preserve unsaved drafts. |

From the repository root:

```sh
pnpm exec vitest run packages/api-client/src packages/workspace-local/src
cargo test --locked -p unfour-http-engine --lib
cargo test --locked -p unfour-command-bus --lib workspace_bundle
cargo test --locked -p unfour-cloud-sync
```

Inspect the [MCP projection regressions](../../../crates/unfour-mcp/src/command_bus_adapter_tests/environment_secrets.rs) separately from [SQLite variable persistence](../../../crates/workspace-engine/src/workspace/variable_persistence.rs). A variable's `is_secret` flag controls masking and projection. Its local SQLite value may still contain plaintext, including disabled or soft-deleted rows. The [storage audit](../../archive/testing/2026-11-15-environment-secret-storage-audit.md) records the legacy data and migration problem. Masking does not establish encrypted storage. Use synthetic values for evidence.

For independent evidence, exercise packaged native file dialogs and the OS credential store, as well as hosted sync with two authorized devices. Verify offline replay, both conflict choices and client compatibility on that deployment. Keep the observed client/server versions and results in [release verification](../release-verification.md). The [historical script audit](../../archive/testing/api-script-diagnostics-redaction-2026-10-15.md), [exchange report](../../archive/testing/collection-environment-exchange.md) and [credential backup checks](../../archive/testing/secret-backup-storage.md) preserve the original fixtures and scope.
