# Database runtime compatibility

SQL connection configuration stores the transport driver:
`sqlite`, `postgres`, or `mysql`. There is no persisted product hint, flavor,
runtime profile, dialect, or capability set. Existing connection rows, advanced
configuration JSON, domain snapshots and Cloud Sync payloads require no migration.

## Runtime model and lifecycle

`database-engine::database::RuntimeDatabaseProfile` contains:

- `detected_server_type`: `Sqlite`, `PostgreSql`, `OpenGauss`, `Mysql`, or
  `UnknownPostgresCompatible`.
- `server_version`: the unmodified server version/banner.
- `dialect`: the SQL grammar (`Sqlite`, `Postgres`, or `Mysql`). `Generic` is
  reserved for existing offline validation fallbacks.
- `capabilities`: catalog discovery, schemas, indexes, foreign keys, DDL,
  generated-column metadata, row mutation, export and explain.

These types intentionally have no serde or storage traits. `RuntimePool<DB>`
couples the existing SQLx pool to its detected profile. Pools are scoped to an
operation, as before; no connection-ID cache is introduced. Each new pool,
including a pool for a different catalog or an edited connection, probes anew.
`ScriptConnection` retains the profile with its checked-out physical connection
through the script, including user transactions. Runtime reads do not update
connection revisions, domain mutations, outbox intent, or sync snapshots.

`DatabaseService::runtime_profile` is an engine-only API for fresh facts about a
target. Connection input, MCP and Flow invocation schemas are unchanged.
`test_connection` reuses the pool's version and adds optional transient `protocol`
and `detectedServer` result fields for UI display; these never enter saved
connections, domain snapshots, or Cloud Sync.

PostgreSQL pools run `SELECT version()`. Detection checks the leading PostgreSQL
product/release, not a substring; known fork markers override an embedded upstream
banner. Unrecognized banners resolve to `UnknownPostgresCompatible`. SQLite and
MySQL use `sqlite_version()` and `VERSION()` respectively.

Connection failure is an error: the pool is not created and no profile is
returned. After connect succeeds, the version probe is a separate, bounded
query (`SERVER_VERSION_PROBE_TIMEOUT` in `pools.rs`). It is not retried.

- Detection SQL error: degraded fallback. Diagnostics record
  `database_server_detection_degraded`.
- Detection timeout: the same degraded fallback. The timeout is not a
  connection failure.
- `server_version = None` means the probe was unavailable or failed. It does
  not mean the connection failed.

PostgreSQL probe failure or timeout resolves to `UnknownPostgresCompatible`
with conservative capabilities. MySQL probe failure or timeout stays `Mysql`
with the MySQL baseline capabilities. Diagnostic fields carry the driver and
a stable reason only; they do not include passwords, DSNs, or secrets.

V1 detection is a banner heuristic, not a proof of product identity. Additional
probes can be added here if a product reports an indistinguishable upstream banner.
Capabilities describe Unfour's supported operation set for the detected family;
they do not replace read-only settings, SQL confirmation, permissions, or server
errors. MCP read-only execution and connections marked read-only apply a
separate constraint at query time: PostgreSQL and openGauss use `BEGIN READ ONLY`,
MySQL uses `START TRANSACTION READ ONLY`, and SQLite uses `PRAGMA query_only`.
MySQL requires a successful [transaction start](https://dev.mysql.com/doc/refman/8.4/en/commit.html).
The [session default](https://dev.mysql.com/doc/refman/8.4/en/set-transaction.html)
can remain writable, and no Performance Schema permission is needed.
Product detection does not establish that constraint. The existing three
families retain their supported feature baseline.

For a saved read-only connection the desktop script runner checks the entire
batch before opening a connection, then establishes and verifies the native
constraint on the single checkout used by every statement. A failed check
prevents execution. The runner releases the constraint after the batch and
discards the checkout even on failure. Writable scripts retain their own
transaction boundaries. The separate MCP single-query flag applies only to
single queries. Native read-only transactions cannot prevent effects through
external functions or other connections, so database roles still matter.

## Dependency boundaries

| Concern | Dependency and owner |
| --- | --- |
| Connection options, pools, SQLx query/execute, transaction transport, result decoding | `driver`; `pools.rs`, `sqlite.rs`, `script_connection.rs`, existing driver helpers |
| Tokenization, splitting, safety classification, identifiers, export placeholders/literals | Typed `DatabaseDialect`; `script_parser.rs`, `sql.rs`, `export.rs` |
| Offline Flow/editor preflight | Driver maps once to a baseline dialect; validation still precedes connecting or executing |
| Connected SQL execution | Safety is checked against the runtime dialect before sending user SQL |
| PostgreSQL column/type metadata | Detected product selects SQL at `postgres_columns_sql` in `postgres.rs` |
| Catalog discovery, optional structure metadata, row mutation, export, explain | Runtime capabilities at engine operation boundaries |
| UI/MCP/Flow | Existing generic engine results and contracts; no compatible-product branches |
| Persistence and Cloud Sync | Existing connection types and snapshots, containing driver only |

Unknown PostgreSQL-compatible servers retain the PostgreSQL grammar and query
transport. Table/column browsing uses standard `information_schema` metadata,
without assuming `pg_catalog` layouts or identity/generated-column fields. The
configured catalog remains in the tree even when server catalog discovery is
unsupported. Indexes/foreign keys are empty and DDL is absent; confirmed row
editing and table export return Unsupported. Arbitrary SQL still uses the
existing safety/confirmation gates. These fallbacks do not certify an unknown
product as supported.

## openGauss support

An `openGauss` marker (case insensitive) wins over an embedded PostgreSQL banner.
GaussDB remains unidentified; no product-family preset or special transport is
introduced. Probe failures/timeouts still use the unknown-compatible fallback.

| Capability | OpenGauss policy |
| --- | --- |
| Dialect / persisted driver | `postgres` / `postgres` |
| Catalogs, schemas, columns | Enabled using the existing catalog-scoped pools |
| Query/execute, row mutation, data export | Existing PostgreSQL transport and safety gates |
| Generated columns | `pg_attrdef.adgencol` metadata |
| Indexes | Read primary and unique flags and ordered index expressions from `pg_index` with the three-argument `pg_get_indexdef` |
| DDL and structure exports | Read the table's server-generated DDL with `pg_get_tabledef(oid)` |
| Foreign-key metadata | Disabled in the openGauss profile |

`postgres_columns_sql` keeps three strategies at the PostgreSQL metadata boundary:
PostgreSQL's original SQL, openGauss catalog SQL, and the conservative standard
information-schema query for unknown products. The openGauss query uses
`pg_attribute`, `pg_class`, `pg_namespace`, `format_type`, `pg_constraint` primary
keys, and `pg_attrdef.adsrc/adgencol`. It does not reference `attidentity`,
`attgenerated`, information-schema identity/generated fields or `pg_get_expr`.
Index and DDL reads use the openGauss-specific metadata queries above.

Data-only export requests basic table metadata (existence, kind and columns),
skipping optional metadata for all drivers. Structure export still requires DDL.
Catalog overrides are honored both by the pool and returned table structure.

The connection editor offers PostgreSQL, openGauss, MySQL, SQLite. openGauss is
local editor state mapped to `driver=postgres`, discarded when the dialog closes.
Editing begins from the persisted driver; no product selection is reconstructed.
Connection results show protocol, backend-detected product and original banner.
MCP/Flow continue resolving connections by connection ID without product branches.

The [openGauss 6.0.3 verification](../archive/testing/database-opengauss.md)
records live MCP reads, observed indexes and SQL structure exports on selected
tables. Production mutations, other server versions and unobserved index forms
require their own evidence.

## Execution context and exports

The desktop captures the displayed connection revision, saved SSH route,
SQLite path and credential reference for script confirmation and row edits.
These additional device-local fields stay in desktop command arguments and
do not enter synchronization records. The desktop also tracks its temporary
route locally. A confirmed desktop write without a displayed target is
rejected. An older stamp cannot authorize a connection with a populated
device field it omitted. Replacing a file in place at the same path is
outside this configuration check.

Changing the display name preserves table edits when the execution target
can be verified as unchanged. A changed target invalidates pending SQL
confirmation. Dirty table drafts remain available as copyable SQL until the
user closes them. They cannot be submitted to the replacement target.

SQLite browse results include typed primary keys aligned with the displayed
rows. INTEGER and REAL values travel as strings with their storage class and
are bound as numbers in Rust. This preserves 64-bit integers and distinguishes
integer and text keys that display identically. A null entry in the key list
marks a row with a NULL, binary or unsupported key. Such rows cannot be
edited or deleted in the grid. Editable pages also include per-cell storage
classes. Updates compare the edited columns and deletes compare every
representable original, including NULL. Numeric predicates check the storage
class and value, and text comparisons use binary collation. Binary or lossy
placeholders are omitted from non-key comparisons. Older drafts with untyped
non-null predicates must be reloaded. Every row mutation checks
the affected count inside its own transaction before commit. Rollback requires
transactional storage, and applying several staged rows still commits each
successful row separately.

Query tabs, Saved SQL and query history retain the connection and optional
catalog/schema. The [SQL context migration](../../crates/local-storage/migrations/20260927000000_core_sql_execution_context.sql)
backfills the catalog of an existing Saved SQL or history row only when its
original connection in the same workspace has a `postgres` or `mysql` driver
and a nonblank configured database name. All other legacy catalogs and all
legacy schemas remain `NULL`, regardless of SQL text or schema discovery order.

[Query history](../../crates/database-engine/src/database/query_history.rs)
returns the stored context when listing records. When recording a new entry,
it keeps an explicit catalog. If the caller omits it, the service uses the
nonblank database configured on the same workspace's non-SQLite connection
when available. Otherwise the omitted catalog stays `NULL`. An omitted
or blank schema stays `NULL`. Schema discovery preserves the tab's selection.
A successful MySQL `USE` sets the catalog for subsequent statements in that
script. MySQL queries can still use qualified names in other databases.

Desktop and MCP share the engine's staged single-table export. Rows stream into a
temporary file beside the destination and replace the destination only on successful
completion. A complete SQLite structure-and-data SQL export reads rows and
the table's AUTOINCREMENT high-water mark from one snapshot and restores the
mark even when the table is empty. Filters, a row limit, a column subset or
exporting only structure or data omit the sequence. The export covers one
table and does not provide a database-wide backup. MCP chooses the path
under its managed exports directory. Repeatable
checks and the boundaries of live restore evidence are in the
[Database and MCP baseline](../testing/integration/database-and-mcp.md).

## Changed files

Paths below are relative to `crates/database-engine/src/` unless qualified.

| Files | Change |
| --- | --- |
| `database.rs`, `database/runtime_profile.rs` | Model, resolution, detection, capability checks, runtime pool |
| `database/pools.rs`, `database/sqlite.rs`, `database/schema.rs` | Probes and runtime lifecycle; version reuse and catalog fallback |
| `database/postgres.rs`, `database/tables.rs` | Native/standard metadata selection and optional structure capabilities |
| `database/script_parser.rs`, `database/sql.rs`, `database/queries.rs`, `database/scripts.rs`, `database/script_connection.rs` | Explicit dialect grammar/safety/quoting and script runtime profile |
| `database/row_mutations.rs`, `database/export.rs` | Capability enforcement and dialect-based export SQL |
| `database_tests/mod.rs`, `database_tests/runtime_profile.rs`, `database_tests/profile_server.rs` | Detection, protocol fixture, runtime lifecycle, standard metadata, storage/snapshot regression coverage |
| `database_tests/scripts.rs`, `database_tests/sqlite.rs` | Existing tests adapted to typed dialect/runtime pools |
| `crates/unfour-cloud-sync/src/canonical/tests.rs` | Runtime field exclusion assertions |
| `docs/architecture/database-runtime-profile.md` | Design and extension guidance |

The [original runtime-profile checks](../archive/testing/database-runtime-profile.md)
identify the fixtures and server-detection limits at the time of implementation.
