# Context Map

Use the references relevant to the task. The [root rules](../../AGENTS.md)
apply throughout the repository. Local `AGENTS.md` files add domain constraints
and READMEs point to implementations and example checks.

| Question | Reference |
| --- | --- |
| Who owns a change? | [Package boundaries](../architecture/package-boundaries.md) and [project structure](../architecture/project-structure.md) |
| How do commands reach services? | [Command Bus rules](../../crates/unfour-command-bus/AGENTS.md), [crate overview](../../crates/unfour-command-bus/README.md), and the affected adapter |
| What governs credentials, redaction, permissions, and execution? | [Security model](../architecture/security-model.md) |
| How are workspace records stored and migrated? | [Data storage](../architecture/data-storage.md) and the affected migrations |
| How are sync ownership, outbox capture, and repair handled? | [Cloud Sync invariants](../architecture/cloud-sync-invariants.md) |
| Which UI rules apply? | [Design entry](../../design.md) |
| What does MCP expose and allow? | [MCP policy](../mcp/overview.md), [tools](../mcp/tools.md), and [client setup](../mcp/client-setup.md) |
| How does a feature work? | [User guide](../user/USER_GUIDE.md) |
| What needs verification? | [Execution guide](EXECUTION_PROTOCOL.md), [test layout](../testing/testing-layout.md), [feature checks](../testing/integration/README.md), and [manual scenarios](../testing/manual-test-cases.md) |
| What supports a release claim? | [Release verification](../testing/release-verification.md) and [release checklist](../release/release-checklist.md) |

When guidance and code disagree, check current implementations and tests.
Resolve relevant discrepancies or report them while preserving architecture
and security constraints. The [archive](../archive/README.md) provides historical
context only. Its workflows and results carry no current authority.
