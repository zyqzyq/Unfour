# Risk-based regression testing

Choose a check that can observe the failure at the boundary where it matters. For each run record the revision, environment, fixture or service, expected effect, observed state and any untested paths. The [August 2026 audit](../archive/testing/risk-based-test-hardening.md) preserves its original coverage denominators, ranked findings, commands and results.

| Risk | Observable regression | Evidence boundary |
| --- | --- | --- |
| Workspace, account and credentials | Interrupt a change after staging credentials. Check workspace isolation, rollback and sign-out racing a callback. | Disposable SQLite and a memory store cover local state transitions. Exercise access denial and deep links on the installed OS. |
| Cloud Sync | Interrupt a push, restart, retry and change account during a pull. Check durable intent, owner, cursor and local state from both devices. | A protocol fixture can replay conflicts. Real account, entitlement and hosted-service acceptance need a separate run. |
| Command execution and confirmation | Change one argument after confirmation, cancel before dispatch or force a history write to fail after execution. Check call count, completed effects and returned diagnostics. | Use the owning service or CommandBus. Check authorization and native UI approval on the actual client. |
| Redaction and data movement | Use a synthetic marker. Check resolved runtime input, history, activity, diagnostics, export and MCP projections separately. | Identify every sink examined. A redacted projection gives no evidence about bytes in storage. |
| Database, SSH and HTTP | Exercise a partially completed operation, retry and disconnect. Inspect committed rows, files or responses as well as the reported error. | SQLite, loopback, scripted transports and each real server exercise different paths. Record the exact driver and server version. |
| Native application and updater | Exercise install, restart, upgrade, rejection and uninstall with the identified package. Observe user data, trust prompts and sidecar behavior. | Preserve package hashes, channel and OS. Browser smoke and build success cover different steps. |

Compare coverage only for the same instrumented source, configuration and denominator. Record ignored tests and unavailable environments separately. The [test layout](testing-layout.md) lists the runners. The [feature baselines](integration/README.md) provide targeted checks and the [manual library](manual-test-cases.md) supplies native and live scenarios. Publish version-specific outcomes in [release verification](release-verification.md).
