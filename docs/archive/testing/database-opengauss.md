# openGauss runtime support verification

> Archived 2026-12-05. Completed investigation. Current reference: [Database and MCP regression baseline](../../testing/integration/database-and-mcp.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/database-opengauss.md).

## 2026-09-28 closeout for openGauss 6.0.3

The earlier 2026-09-25 section below records the initial implementation and
its evidence at that time. This closeout enables openGauss indexes and DDL;
foreign-key metadata remains disabled. No runtime architecture or persisted
connection type changed.

- `describe_table` reads openGauss index flags and ordered index expressions
  from `pg_index` plus the documented three-argument `pg_get_indexdef`.
  Table DDL comes from the server's `pg_get_tabledef(oid)`, which reconstructs
  table structure, indexes and comments. Structure-only and structure-and-data
  exports use the same table-structure path as `describe_table`.
- MCP `list_tables` accepts an optional schema. PostgreSQL/openGauss run one
  count query and one bounded listing query. The latter applies schema and
  limit before an aggregate column count, avoiding per-table column queries.
  The default order places `current_schema()` then `public` first. Unscoped
  openGauss listings exclude `dbe_perf`, `snapshot` and other documented
  internal schemas; an explicit schema can still request them. PostgreSQL
  retains its ordinary schema set.
- Internal PostgreSQL `"char"` values decode at the shared row boundary for
  query and export results. The connection-test success message uses the
  runtime detected server name while protocol remains PostgreSQL.
- MCP database adapter errors may expose a sanitized `details.reason` for
  Unfour `Unsupported` and `ReadOnly` errors. `Validation` errors expose it
  only for explicitly allowlisted safe reasons (currently
  `structure export requires SQL format`). Database driver errors
  continue through the SQLSTATE/`databaseMessage` sanitizer; arbitrary
  `Display`/`to_string` text is not returned.

OpenGauss catalog references: [PG_INDEX](https://docs.opengauss.org/zh/docs/6.0.0/docs/DatabaseReference/PG_INDEX.html),
[PG_INDEXES](https://docs.opengauss.org/zh/docs/6.0.0/docs/DatabaseReference/PG_INDEXES.html),
and [6.0.0 system information functions](https://docs.opengauss.org/en/docs/6.0.0/docs/SQLReference/system-information-functions.html).
The default internal-schema set follows the [openGauss schema reference](https://docs.opengauss.org/en/docs/2.1.0/docs/Developerguide/schema.html).
These document relevant metadata interfaces and schemas; they are not live-server test evidence.

Automated verification: `cargo test -p unfour-database-engine -p unfour-mcp --lib`
passed (78 and 222 tests, with the final database listing SQL change retested).
Core and command-bus suites passed (38 and 80 tests).
The loopback fixture covers index names/flags/order,
native DDL return, both structure export modes, bound list SQL, explicit
`schema=dbe_perf`, PostgreSQL listing behavior, `"char"` decoding, and the
connection message. It does not execute the new catalog SQL inside openGauss.
The earlier request reported real openGauss 6.0.3 validation of connection
test, read-only query, EXPLAIN, catalog switching, SQL/JSON/CSV data export,
columns/filters/limit and column/PK metadata. The live MCP check below adds
index, native DDL and both structure export modes for one table.

### Live MCP check on openGauss 6.0.3 (2026-09-28)

The running Unfour MCP server connected through a saved PostgreSQL-protocol
connection. `unfour.system.health` reported ready command bus and storage, and
`unfour.db.test_connection` identified openGauss 6.0.3. The saved connection
was labeled production, so this check used reads and managed exports only.

- `unfour.db.list_tables` returned 5 of 23 tables with `limit=5` in about
  0.3 seconds; an explicit `schema=public` listing returned 3 of the same 23
  with `limit=3`.
- `unfour.db.query_readonly` returned the current catalog/schema and completed
  a real table `count(*)`. `unfour.db.execute` completed a read-classified
  `SELECT 1` without confirmation. `unfour.db.explain` completed for the table
  query. A `pg_class.relkind` query decoded openGauss's internal `"char"` value
  as `r`.
- `unfour.db.describe_table` returned eight columns, a unique primary-key
  index and native DDL for `public.app_application_category_relation`. A second
  table's DDL included `SET search_path` followed by `CREATE TABLE`.
- SQL structure-only export and SQL structure-and-data export both completed.
  The latter used `id IS NULL` on a non-null primary key with `limit=1`, so
  no business rows were exported. Both files contained `CREATE TABLE`, no
  `INSERT INTO`, and reported `rowCount=0`; the generated files were removed
  after inspection.
- Fresh `cargo test -p unfour-database-engine -p unfour-mcp --lib` passed:
  78 database-engine and 222 MCP tests. The checkout remained clean before
  this evidence update.

This live check covers the observed primary-key index and table DDL, not every
openGauss index form or permission configuration. It did not execute MCP write
operations, verify row mutation on the production database, or export business
rows. Foreign-key metadata remains unsupported by the openGauss runtime profile.
The running MCP process and the local Cargo test build were checked separately;
this record does not assert their binaries are identical.

### Additional live MCP check on openGauss 6.0.3 (2026-09-28)

The later live check used the saved production connection with:

```yaml
catalog: qingqi_config
schema: public
```

The connection test returned `openGauss connection OK`. The observations below
cover reads and managed exports; no production write operation was run.

- `unfour.db.list_tables` returned 13 public user tables, with `config_info`
  first, in about 0.3 seconds.
- `unfour.db.describe_table` returned DDL for `public.config_info` and indexes
  including `config_info_pkey` and `uk_configinfo_datagrouptenant`.
- Structure-only export contained `CREATE TABLE`, comments, the primary key,
  and the unique index. Structure-and-data export included the DDL followed by
  an `INSERT INTO` for one row, selecting only `id`, `data_id`, and `group_id`.
- Filtered data export was verified for five public configuration keys:
  `application-dev.yml`, `auth`, `gateway`, `kb`, and `upms`.
- A `pg_class.relkind` query decoded PostgreSQL's internal `"char"` as `r`.
  `EXPLAIN` for `id = 1` reported an `Index Only Scan` using
  `config_info_pkey`.

These results establish the listed operations on this server, not complete
openGauss 6.0.3 certification. Expression indexes, composite primary keys,
cross-schema behavior, foreign keys, all data types, and all permission
configurations were not covered. Production row mutation remains unverified.
Foreign-key metadata remains unsupported (`capability=false`).

Date: 2026-09-25. Scope: existing PostgreSQL transport and runtime profile;
no new persisted driver, product hint, migration, Cloud Sync field, dependency,
MCP/Flow product branch, or provider framework.

## Initial implementation and compatibility policy (2026-09-25)

- Detect `openGauss` before the PostgreSQL leading banner. PostgreSQL and unknown
  detection keep their prior behavior, including probe error/timeout fallback.
- The initial profile enabled catalogs, schemas, column metadata,
  generated-column detection, row mutation and data export. Indexes, FK metadata
  and DDL were disabled at that stage; the 2026-09-28 closeout above supersedes
  the index and DDL status. Disabled optional metadata was not requested by
  `table_structure` / MCP `describe_table`.
- Use the openGauss `pg_attrdef.adgencol` generated marker and `adsrc` expression,
  basic `pg_attribute` fields, `format_type`, and `pg_constraint` primary keys.
  The initial column metadata query avoided PostgreSQL `attidentity`,
  `attgenerated`, information-schema identity/generated fields, `pg_get_expr`,
  `pg_index`, and `pg_get_indexdef`. The later index query uses the last two.
- Data-only export skips all optional structure metadata for every driver.
  Structure export still fails explicitly if DDL is unavailable.
- Catalog-scoped pools and returned table structure both use the requested
  catalog. Tests exercise `qingqi_config.public.config_info` with selected
  columns, parameterized filters, and a limit.
- The UI preset maps to `driver=postgres`. Closing/reopening discards the preset;
  existing connections initialize from the saved driver. Optional result-only
  `protocol` / `detectedServer` fields convey backend runtime facts to the UI.

Catalog references consulted:
[openGauss PG_ATTRIBUTE](https://docs.opengauss.org/en/docs/7.0.0-RC3/database_reference/pg_attribute.html),
[openGauss PG_ATTRDEF](https://docs.opengauss.org/en/docs/6.0.0/docs/DatabaseReference/pg_attrdef.html),
[earlier PG_ATTRDEF definition](https://docs.opengauss.org/en/docs/2.0.1/docs/Developerguide/pg_attrdef.html).
These references inform the SQL strategy; they are not live-server test evidence.

## Automated evidence

The loopback PostgreSQL protocol fixture returns canned metadata and data. It
records requested SQL and startup catalogs, rejects unhandled metadata requests,
and exercises actual SQLx pools, service dispatch, decoding, export file writing,
query execution and confirmed row mutation. It does **not** execute metadata SQL
inside openGauss or simulate its SQL planner, authentication, or storage engine.

Coverage:

- Case-insensitive openGauss detection and mixed PostgreSQL/openGauss banners.
- Unchanged PostgreSQL detection, unknown/GaussDB behavior, probe error/timeout.
- OpenGauss profile and three-way metadata dispatch.
- Catalog discovery, schema/table/column mapping, primary keys, openGauss
  `adsrc = 'AUTO_INCREMENT'` auto-increment columns, generated columns, and
  table structure with optional metadata unavailable. PostgreSQL `nextval` /
  identity recognition is unchanged. The MySQL driver label stays
  `MySQL / MariaDB`.
- Catalog override across metadata, query, execute, row insert/update/delete and
  data-only export; connection domain snapshot remains unchanged.
- CSV export selecting `content`, filtering `id`, and `LIMIT 1`; PostgreSQL
  data-only export also skips optional metadata despite enabled capabilities.
- UI preset save payload, reopening from driver, and protocol/detected server
  display. Existing MCP database tests cover generic describe/export contracts.

| Verification | Result |
| --- | --- |
| `cargo test -p unfour-database-engine --lib` | PASS: 71 tests |
| `cargo test -p unfour-mcp database --lib` | PASS: 60 tests |
| `pnpm exec vitest run packages/database/src/components/DatabaseConnectionDialog.test.tsx packages/database/src/hooks/useDatabaseConnectionForm.test.tsx packages/ui/src/i18n.test.ts` | PASS: 8 tests |
| ESLint on changed TS/TSX files | PASS |
| `pnpm --filter @unfour/desktop exec tsc --noEmit` | PASS |
| `pnpm run build` | PASS; Vite reports its bundle-size warning |
| `cargo fmt -p unfour-database-engine -p unfour-core -p unfour-mcp --check` | PASS |
| `git diff --check` | PASS |
| `pnpm run check:large-files` | PASS: zero blocking findings |

Initial test failures were corrected: a fixture assertion assumed one physical
connection per pool, and a UI assertion found the old MySQL/MariaDB label. Final
runs pass. The first sandboxed Vitest launch failed with esbuild `spawn EPERM`;
the authorized unsandboxed retry passed.

## Initial live-service status (2026-09-25; superseded by checks above)

This section records the initial state before the live 2026-09-28 check above.
No real openGauss endpoint was configured or used then. Real authentication/TLS,
catalog SQL and permissions, generated/serial columns, query/transaction behavior,
row mutations, exports and SQLx type decoding were **NOT VERIFIED** against
openGauss (including 5.x) at that point. The desktop view was verified by
rendered component tests and production build, not a running native desktop
session.

Before certifying a server version, use a disposable database and cover multiple
catalogs/schemas, quoted identifiers, composite primary keys, serial/generated
columns, read-only/confirmation gates, NULL and numeric/text/date/binary values,
CSV/JSON/SQL data exports and parameterized filtering. The current openGauss
profile enables indexes and DDL after the later validation; FK metadata is
still disabled.
