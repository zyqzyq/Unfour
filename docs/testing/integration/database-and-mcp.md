# Database and MCP integration checks

Use disposable data and pin each result to the driver, server version, client and permission tier exercised. [Runtime database profiles](../../architecture/database-runtime-profile.md), [Redis](../../architecture/redis-workbench.md), the [MCP registry contracts](../../mcp/tools.md) and [client setup](../../mcp/client-setup.md) own the supported behavior.

| Boundary | Regression to exercise | Expected observation |
| --- | --- | --- |
| SQL context and history | Open a query from a catalog/table, set a schema, save SQL, run a script and switch tabs while results are pending. Reopen old history without context. Include MySQL `USE` in a script. | Saved SQL/history preserve the original connection and optional catalog/schema. Discovery cannot silently choose a schema. MySQL statement history uses the effective default after successful `USE`. Unknown legacy defaults stay unknown. |
| Exact identifiers | In an isolated SQLite file create `tasks` and `" tasks "` with matching row keys and both `state` and `" state "` columns. Browse, sort, inspect, edit and export the padded names. Repeat with distinct quoted catalog/schema names supported by the target driver. | Tree and tab selection, SQL previews and mutations must target the same object. Only the selected row changes. The grid displays the executed SQL, including bind placeholders for filters and any lookahead row. An MCP export confirmation cannot be reused after changing whitespace in a table, projection or filter identifier. |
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

## MySQL native read-only and identifier checks

Use a disposable MySQL 8.4 server bound only to `127.0.0.1` with binary
logging disabled and a read/write session default. Set `UNFOUR_TEST_MYSQL_PORT`
to its port. In an empty instance use the MySQL client to prepare the fixture.

```sql
CREATE DATABASE app;
USE app;
CREATE TABLE unfour_guard (n INT NOT NULL) ENGINE=InnoDB;
INSERT INTO unfour_guard VALUES (0);
DELIMITER //
CREATE FUNCTION unfour_try_write() RETURNS INT MODIFIES SQL DATA
BEGIN UPDATE unfour_guard SET n=n+1; RETURN 1; END//
DELIMITER ;
CREATE USER 'testuser'@'127.0.0.1';
GRANT SELECT, EXECUTE, UPDATE ON app.* TO 'testuser'@'127.0.0.1';
CREATE DATABASE ` app`;
CREATE TABLE ` app`.` tasks` (id INT PRIMARY KEY, ` state` VARCHAR(25));
INSERT INTO ` app`.` tasks` VALUES (1, 'exact');
GRANT SELECT ON ` app`.* TO 'testuser'@'127.0.0.1';
```

Run `cargo test --locked -p unfour-database-engine -p unfour-mcp --lib live_mysql_ -- --ignored --nocapture`.
The single query, script and MCP registry must allow reads with a session
default of zero. The write inside the function must fail with SQLSTATE
`25006` and leave the counter at zero. Browsing and filtered export must use
the leading spaces in the selected database, table and column. Discard the
instance after the test.

### Read-only audit, 2026-12-14

**NOT VERIFIED on live MySQL.** The server version is unknown. No disposable
server, configured `UNFOUR_TEST_MYSQL_PORT` or prior run with verifiable
server output was available. MySQL 8.4 above is the fixture requirement.
The targeted command below was **not run**. Ordinary reads, script execution,
MCP read-only calls, database rejection of the function write and an unchanged
`unfour_guard.n` still need live evidence. Record the emitted `VERSION()`
and both test results together. A listing or a protocol fixture is insufficient.

```sh
cargo test --locked -p unfour-database-engine -p unfour-mcp --lib live_mysql_read_only -- --ignored --nocapture
```

Local checks in this audit used the following commands. The first passed 16
tests and skipped three live tests, including the separate identifier test.
The second listed the engine and MCP read-only tests without executing them.

```sh
cargo test --locked -p unfour-database-engine -p unfour-mcp --lib --quiet mysql
cargo test --locked -p unfour-database-engine -p unfour-mcp --lib --quiet live_mysql_read_only -- --ignored --list
```

For release evidence use the [manual scenarios](../manual-test-cases.md) and [version verification](../release-verification.md). The [Windows DSH report](../../archive/testing/dsh-mcp-windows-2026-12-03.md) identifies installed versions and configurations. A registry fixture, protocol mock or configuration-file test alone does not exercise the installed host.
