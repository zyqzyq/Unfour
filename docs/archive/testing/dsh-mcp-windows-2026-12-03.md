# DSH MCP on Windows, 2026-12-03

> Archived 2026-12-05. Completed investigation. Current reference: [Database and MCP regression baseline](../../testing/integration/database-and-mcp.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/dsh-mcp-windows-2026-12-03.md).

Each run used the DSH host's bundled `@deepseek-ai/dsh-mcp-client` and an installed
Unfour sidecar. A temporary observer in the host enumerated the DSH tool registry
and called the discovered health tool with `{}`. No model account was needed.

| DSH host | Windows Standard | Microsoft Store/MSIX |
| --- | --- | --- |
| Web, published `@deepseek-ai/dsh@0.2.2-rc.5` | Passed with explicit `--patch` and again after a `web` profile restart | Passed with explicit `--patch` and again after a `web` profile restart |
| Desktop, installed `0.2.2-rc.3` | Passed after a `desktop` profile restart | Passed after a `desktop` profile restart |

Standard launched `D:\Program Files\Unfour\unfour-mcp.exe` directly. Store
launched the `unfour-mcp.exe` execution alias. On Desktop the alias resolved
to the installed Unfour MSIX package. All six runs discovered 88 Unfour tools.
The DSH name for `unfour.system.health` was
`mcp__unfour__unfour_system_health_64db91507bce`. It returned
`commandBusReady: true`, `storageReady: true`, and `source: "command-bus"`.

For the profile restarts, the production Rust configuration function wrote and
inspected the selected profile in an isolated `DSH_HOME`. Each host restarted
without a `--patch` override. Desktop used a separate Electron data directory
and the ephemeral Unfour storage mode. Web used local SQLite.

During review, Web rc.5 was run again with ephemeral storage on both Windows
distributions. The Standard fixture included Chinese comments, an explicit
`!!str` value and a `!!js` expression. The writer preserved the original
bytes in the backup and a second configuration left both files unchanged.
Both profiles again exposed 88 tools and passed the health check after restart.

The Unfour Settings interaction was exercised in React tests. Automated
fixtures also cover custom and multiple profiles, missing profiles and files,
tagged YAML, backups, repeat writes, conflicts, malformed documents, and
concurrent file changes. Codex and Cursor were covered by configuration
regression tests. Desktop `0.2.2-rc.5` was not installed on the test machine.
