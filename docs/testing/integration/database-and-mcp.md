# Database and MCP integration checks

Use disposable data and pin each result to the driver, server version, client and permission tier exercised. [Runtime database profiles](../../architecture/database-runtime-profile.md), [Redis](../../architecture/redis-workbench.md), the [MCP registry contracts](../../mcp/tools.md) and [client setup](../../mcp/client-setup.md) own the supported behavior.

| Boundary | Regression to exercise | Expected observation |
| --- | --- | --- |
| SQL context and history | Open a query from a catalog/table, set a schema, save SQL, run a script and switch tabs while results are pending. Reopen old history without context. Include MySQL `USE` in a script. | Saved SQL/history preserve the original connection and optional catalog/schema. Discovery cannot silently choose a schema. MySQL statement history uses the effective default after successful `USE`. Unknown legacy defaults stay unknown. |
| Server capability detection | Exercise SQLite, PostgreSQL, MySQL, openGauss and an unknown PostgreSQL-compatible banner. Bound the version probe separately from connection setup. | Gate DDL, indexes and export using the detected profile. openGauss uses PostgreSQL transport with its own metadata queries. Unknown profiles expose the documented conservative capabilities. |
| Export and restore | Export empty and populated tables, a projection and a filtered subset. Check JSON, CSV and SQL. Fail an export with an existing destination. Restore supported SQL into a disposable database. | New data replaces the destination only after complete staged output. Check row counts, quoting and generated-ID/sequence behavior on the corresponding engine. MCP uses its managed exports directory and rejects a caller-supplied path. |
| Redis | Start standalone Redis, test ACL limits, DB selection, binary keys, TTL and scan continuation; issue a desktop write with stale revision and simulate losing the EXEC reply. | Desktop writes require the local grant and confirmation. Unknown writes are never automatically replayed. Flow and MCP exact-key checks are read-only. Record RESP fixtures and actual server versions separately. |
| MCP policy and isolation | Bind a request to workspace A, switch the active workspace, and exercise each applicable permission tier against synthetic metadata, reads and controlled writes. Change an input, connection revision or recursive folder subtree after a guarded preview. | The same workspace binds policy and execution. Confirmation uses the affected content/revision and rejects stale requests. SQL classification uses the outer statement; enforced read-only applies on the actual SQL connection. Diagnostics expose safe details only. |
| MCP clients | Instantiate the installed Codex, Cursor or DSH client with an isolated profile, enumerate tools, call `unfour.system.health`, restart and repeat. For DSH record Web/Desktop, version, profile and Standard executable versus Store alias. | The selected client discovers the registry and reports command-bus/storage health. Preserve the client configuration and unrelated YAML content across repeat writes. Measure each host/distribution separately. |

From the repository root:

```sh
pnpm exec vitest run packages/database/src
cargo test --locked -p unfour-database-engine --lib
cargo test --locked -p unfour-redis-engine --lib
cargo test --locked -p unfour-mcp --lib
cargo test --locked -p unfour-mcp --test protocol_contract
```

The [PostgreSQL export regression](../../archive/testing/database-table-export.md#live-database-verification) needs a disposable PostgreSQL instance and sequence read permission. The [Redis standalone test](../../../crates/redis-engine/tests/standalone.rs) accepts `UNFOUR_TEST_REDIS_SERVER` and `UNFOUR_TEST_REDIS_CLI`; run `cargo test --locked -p unfour-redis-engine --test standalone -- --ignored` with those binaries available. Keep live MySQL export/restore separate from MySQL protocol or query checks. The [openGauss 6.0.3 report](../../archive/testing/database-opengauss.md) identifies the exact real-server read/export checks, server permissions and unsupported foreign-key metadata.

For release evidence use the [manual scenarios](../manual-test-cases.md) and [version verification](../release-verification.md). The [Windows DSH report](../../archive/testing/dsh-mcp-windows-2026-12-03.md) identifies installed versions and configurations. A registry fixture, protocol mock or configuration-file test alone does not exercise the installed host.
