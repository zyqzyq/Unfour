# Flow integration checks

Read [Flow V1](../../architecture/flow-v1.md) for the definition, run and attempt formats, [Flow Cloud Sync](../../architecture/flow-definition-cloud-sync.md) for portable definitions and [MCP tools](../../mcp/tools.md#flow-v1) for client confirmation. Use a disposable workspace with saved resources and observable synthetic outputs.

| Area | Exercise | Expected observation |
| --- | --- | --- |
| Routing and joins | Build a Condition with two forward arms and an explicit common successor. Run both outcomes and a branch that ends early. Try a self-reference, backward jump and a reference to a value defined on only one incoming path. | One arm runs, unreachable steps are skipped, the join runs once on each path that reaches it. Validation rejects unsafe references before executing a side effect. |
| Typed values and resource resolution | Pass a full JSON Pointer reference and a text interpolation, including escaped keys, missing keys, null and an explicitly selected variable environment. Try a missing resource on the unchosen arm. | Full references preserve type, text substitutions are literal. Preparation validates resources in both arms. Enabled values from the selected environment override workspace values. |
| Wait Until and legacy Poll | Start a job once and count starts at a loopback endpoint. Return pending, then ready from GET. Make both failure and success predicates true. Exercise a typed transient error with both policies, a permanent error, cancellation, total timeout and an attempt cap. Load a historical Poll definition. | Every probe observes fresh state. Failure wins ties. Only an opted-in transient probe error retries. Ordinary actions never replay. Legacy Poll retains its original predicate and output shape. |
| Safe history and revision pinning | Start revision A, edit the definition to revision B, then inspect the old run and choose Run again. Include a synthetic secret copied through HTTP and an HTTP error body. | History uses A's recorded steps/attempts. Run again confirms the current saved revision; stale confirmation requires review. Redacted diagnostics can survive failed attempts within size limits. Verify no raw secret in run JSON or returned views. |
| Cancellation and uncertainty | Interrupt an in-flight action before and after dispatch, simulate a lost result, then inspect history after a stale lease. | A confirmed outcome survives the bounded grace period. Unconfirmed external effects are uncertain. Recovery marks stale runs interrupted and does not execute the action again. |
| Interchange and sync | Round-trip a definition with saved API, SSH, database and Redis references in a supported bundle. Apply a remote edit while a local draft and a recorded run exist. | Definitions retain resource references under the owning workspace and optimistic revision rules. Run inputs, outputs, history and device-local access stay local. |

From the repository root:

```sh
pnpm exec vitest run packages/flow/src
cargo test --locked -p unfour-flow-engine
cargo test --locked -p unfour-command-bus --features ssh-native --lib flow_
```

The [native bridge fixture](../../../crates/unfour-command-bus/src/lib_tests/flow_native.rs) combines loopback HTTP/SSH and SQLite. The SSH peer returns a deterministic transcript. [Canvas and inspector browser suites](../../../apps/desktop/tests/smoke/) exercise the editing and history UI. For packaged-client behavior, a real SSH shell, deployed sync compatibility or two-device conflicts, record the specific environment and scenario in the [version verification](../release-verification.md). Original evidence includes the [end-to-end flow](../../archive/testing/flow-v1.md), [Wait Until](../../archive/testing/flow-wait-until.md), [history summaries](../../archive/testing/flow-history-summary.md) and [MCP revision confirmation](../../archive/testing/flow-mcp-v1.md).
