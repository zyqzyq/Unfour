# Documentation archive

Use the [context map](../agents/START_HERE.md) for current architecture, the [test index](../testing/integration/README.md) for reproducible checks and [release verification](../testing/release-verification.md) for version-specific outcomes and outstanding acceptance. The [December 2026 migration ledger](project/document-migration-2026-12-05.md) lists the original path, title, disposition and destination of every document and documentation attachment in the reviewed tree.

| Historical material | Where to look | Current reference |
| --- | --- | --- |
| Release preparation, RC checks and operator handoff | [Release archive](releases/). Records identify the artifact and revision actually tested. | [Versioned evidence](../testing/release-verification.md) and [operator checklist](../release/release-checklist.md) |
| Bastion handoff, PTY, curl, terminal recovery, SSH Tasks and ZMODEM | [Bastion field notes](testing/bastion-field-observation.md) and [ZMODEM interoperability](testing/ssh-zmodem-upload.md) | [SSH and bastion checks](../testing/integration/ssh-and-bastion.md) |
| Flow iterations, runtime and historical revisions | [V1 implementation record](testing/flow-v1.md) and [editor before/after](testing/flow-editor-preview/README.md) | [Flow contract](../architecture/flow-v1.md) and [regressions](../testing/integration/flow.md) |
| API, environment, workspace and cloud investigations | [Execution snapshot](testing/api-execution-snapshot-history-2026-10-15.md) and [secret-storage audit](testing/2026-11-15-environment-secret-storage-audit.md) | [API and workspace checks](../testing/integration/api-and-workspace.md) |
| Database drivers, execution/export and MCP audits | [openGauss evidence](testing/database-opengauss.md) and [DSH on Windows](testing/dsh-mcp-windows-2026-12-03.md) | [Database and MCP checks](../testing/integration/database-and-mcp.md) |
| Visual experiments, desktop interactions and performance | [Early UI specifications](ui/), [C2 adoption](testing/ui-c2-final-2026-11-08.md), [archived galleries](testing/artifacts/) and [Round 2 measurements](testing/windows-bastion-performance-round2-2026-12-01.md) | [UI design](../../design.md) and [desktop baselines and raw evidence](../testing/integration/desktop-performance.md) |
| Superseded agent notes, engineering reviews and package status | [Agent notes](agents/), [engineering reviews](engineering/) and [project history](project/) | [Project structure](../architecture/project-structure.md) and [execution protocol](../agents/EXECUTION_PROTOCOL.md) |

## Reading and maintaining a record

The date in an archive notice records the move. Dates, SHAs, test counts and environment descriptions inside the report describe the original work. “Current” and “remaining” in the historical body refer to that checkpoint. For example, a previously successful Windows upgrade and an untested release artifact can both be accurate for their respective builds. Compare the artifact and the scenario before carrying a conclusion forward.

Four bastion reports cite twelve build-local ZIP, executable, hash or QA files
under `target/` that were absent from the source tree at consolidation. Their
paths and recorded checksums are retained in the [capability probe](testing/bastion-capability-probe-2026-11-16.md),
[curl timing](testing/bastion-curl-latency-2026-11-18.md), [TCP task](testing/bastion-task-tcp-2026-11-16.md)
and [terminal task](testing/bastion-terminal-task-2026-11-17.md) reports. Recovering
the original downloads requires locating an operator copy with a matching hash.

When archiving, keep the title, verification scope, original outcomes, evidence and limitations. Record why and when the document was retired, link the current owner and keep a path to the original revision. Keep original samples with their hashes. An original local-only output path documents provenance; it supplies no downloadable backup. If moving an attachment outside Git, verify the backup's access and checksum first. For duplicate images, retain the surviving bytes and repoint viewers before removing a redundant copy.
