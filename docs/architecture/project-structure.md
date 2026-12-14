# Project Structure

This document maps the active repository structure, package responsibilities,
crate responsibilities, and frontend-to-backend call chain.

## Top-Level Layout

```text
Unfour/
  apps/
    desktop/                 thin Tauri/Vite desktop binary and entrypoint
  packages/
    api-client/              API Client frontend module
    app-shell/               global shell composition and mount slots
    command-client/          typed Tauri command wrappers and shared TS types
    database/                SQL and Redis workbench
    flow/                    local runbook Canvas, step editor, and run history
    ssh-terminal/            SSH Terminal frontend module
    ui/                      shared UI primitives and layout helpers
    workspace-core/          shared frontend workspace state
    workspace-environments/  Workspace environment and variable management UI
    workspace-local/         local workspace lifecycle and bundle import/export UI
  crates/
    unfour-core/             shared Rust models, errors, redaction helpers
    unfour-paths/            shared runtime path resolution
    unfour-diag/             structured logging and diagnostic bundles
    local-storage/           SQLite persistence and activity log
    http-engine/             API request execution and API persistence
    flow-engine/             local runbook validation, scheduling, and history
    database-engine/         database connection, schema, and query service
    redis-engine/            Redis connection, browsing, and mutation logic
    ssh-engine/              SSH connection and terminal session service
    workspace-engine/        workspace CRUD, environments, layout persistence
    secret-store/            OS keychain credential boundary
    unfour-account/          account, entitlement, and billing-session service
    unfour-telemetry/        anonymous active-installation telemetry service
    unfour-cloud-sync/       local-first Cloud Sync overlay and outbox hook
    unfour-cloud-sync-storage/ unified Cloud Sync migration chain
    unfour-app/              shared Tauri composition layer
    unfour-command-bus/      reusable Rust command entry point
    unfour-mcp/              local stdio MCP server adapter
  docs/
    agents/                  AI agent onboarding and execution protocol
    architecture/            package, storage, security, and structure docs
    mcp/                     MCP overview, tool contract, and client setup
    testing/                 test layout, manual cases and release status
      integration/           repeatable feature and performance checks
      releases/              version-specific verification evidence
    release/                 release checklist, distribution, signing
    ui/                      active design-system and interaction docs
    user/                    user-facing guide
    archive/                 retired investigations, RC handoffs and design evidence
```

## Frontend Packages

| Package | Role |
| --- | --- |
| `@unfour/app-shell` | Frontend desktop workbench composition root. Owns global shell wiring, workspace switcher, module navigation, layout slots, command palette, diagnostics actions, and mounts the API Client, SSH Terminal, Database, and Flow modules without owning their internal feature logic. |
| `@unfour/ui` | Shared UI primitives, shell helpers, states, menus, tabs, tree, data table, dialogs, and styling utilities. |
| `@unfour/command-client` | Typed Tauri `invoke` wrappers, shared frontend command types, and browser-development mock fallback. |
| `@unfour/workspace-core` | Zustand workspace store and workspace type re-exports. |
| `@unfour/workspace-environments` | Shared Workspace environment and variable management UI. Persistence and resolution remain workspace-owned. |
| `@unfour/workspace-local` | Local workspace lifecycle boundary. Owns Workspace bundle import/export UI and retains a compatibility re-export of workspace-core. |
| `@unfour/api-client` | API Client feature UI: requests, tabs, Send, request scripts, responses, history, saved requests, collections, and collection import/export. |
| `@unfour/database` | Connections, schema tree, SQL editor, query results, table preview, query history, and [Redis workbench](redis-workbench.md). |
| `@unfour/flow` | Local runbook feature UI: Canvas and step authoring, typed inputs, API/SSH/Database action references, Condition and Wait Until, run inspection, and history. Uses shared command-client/UI contracts rather than importing other feature packages. |
| `@unfour/ssh-terminal` | SSH Terminal feature UI: connections, sessions, xterm panes, split/search/clipboard/logs, host-key trust, SFTP remote files, and task automation. |
| `@unfour/desktop` | Thin desktop frontend entrypoint that mounts `@unfour/app-shell`. |

## Rust Crates

| Crate | Role |
| --- | --- |
| `unfour-core` | Foundation crate for shared models, `AppError`, redaction, and reserved AI/sync contracts. |
| `unfour-paths` | Storage-profile-aware runtime path resolution shared by the desktop app and standalone MCP server. |
| `unfour-diag` | Structured logging, log retention, correlation IDs, and diagnostic bundle export. |
| `unfour-local-storage` | SQLite setup, migrations, local persistence, and activity log. |
| `unfour-secret-store` | Credential reference service backed by OS keychain in production and in-memory storage in tests. |
| `unfour-account` | Desktop account, entitlement, hosted sign-in, and billing-session service. Construction is offline and credentials remain in the OS keychain. |
| `unfour-telemetry` | Desktop anonymous active-installation telemetry, independent random identity, global local preferences, UTC daily success gating, and best-effort HTTP transport. |
| `unfour-cloud-sync-storage` | Compatibility-aware unified migration entry point for core and historical Cloud Sync schema. |
| `unfour-cloud-sync` | Local-first Cloud Sync service, transport, background runtime, repository, and command-bus outbox hook. |
| `unfour-http-engine` | API execution after shared workspace-variable resolution, bounded request-script execution, saved requests, history, and persistence redaction. |
| `unfour-flow-engine` | Workspace-scoped local runbook validation, expressions, serial scheduling, Wait Until, cancellation, and persisted definitions/run history. Exposes the FlowExecutor port implemented by CommandBus using existing capability services. |
| `unfour-database-engine` | Database connection CRUD, schema browsing, SQL execution, table browsing, and SQL safety classification. |
| `unfour-redis-engine` | Redis connection metadata, key inspection, browsing, and typed mutations. |
| `unfour-ssh-engine` | SSH connection/session lifecycle, PTY events, host-key trust, reconnect behavior, and redacted log export. |
| `unfour-workspace-engine` | Workspace CRUD, active workspace state, workspace variables/environments, shared variable resolution, and layout persistence. |
| `unfour-app` | Shared Tauri composition layer for plugins, command-bus setup, managed `AppState`, commands, and edition-independent wiring. |
| `unfour-command-bus` | Shared command entry point used by Tauri and MCP. A later adapter must use this same entry point. |
| `unfour-mcp` | Local stdio MCP server that routes tools through the command bus. |
| `unfour` | Single Tauri desktop composition root in `apps/desktop/src-tauri`. |

## Frontend Dependency Shape

```text
@unfour/ui                 no @unfour package dependencies
@unfour/command-client     no feature dependencies

@unfour/app-shell          -> api-client, database, ssh-terminal, flow,
                              command-client, workspace-core,
                              workspace-environments, workspace-local, ui
@unfour/workspace-core     -> command-client
@unfour/workspace-environments -> command-client, ui
@unfour/workspace-local    -> workspace-core, command-client, ui

@unfour/api-client         -> command-client, ui
@unfour/database           -> command-client, ui, workspace-core
@unfour/flow               -> command-client, ui
@unfour/ssh-terminal       -> command-client, ui, workspace-core

@unfour/desktop            -> app-shell, api-client, database, ssh-terminal,
                              command-client, workspace-core, ui
```

The desktop composition root wires Cloud Sync. See
[dependency direction](package-boundaries.md#dependency-direction) for the
rules governing shared contracts and feature isolation.

Flow is lazy-mounted by app-shell. Its frontend composes saved capability
references through command-client; it does not import API, SSH, or Database UI
internals. Flow definitions are included in whole-Workspace import/export. Run
history is not exported. Flow definitions use the owning engine's snapshot and
external-apply adapters for [Cloud Sync](flow-definition-cloud-sync.md); run
history and runtime data remain local. See [Flow V1](flow-v1.md) and
[Workspace bundle](workspace-bundle.md).

## Rust Dependency Shape

```text
unfour-core
unfour-paths

unfour-diag -> unfour-core, unfour-paths

unfour-local-storage -> unfour-core, unfour-diag, unfour-paths
unfour-secret-store -> unfour-core, unfour-diag
unfour-account -> unfour-core, unfour-secret-store
unfour-telemetry -> unfour-core, unfour-local-storage, unfour-secret-store
unfour-cloud-sync-storage -> unfour-core, unfour-local-storage
unfour-http-engine -> unfour-core, unfour-local-storage, unfour-diag
unfour-flow-engine -> unfour-core, unfour-local-storage
unfour-database-engine -> unfour-core, unfour-local-storage, unfour-diag, unfour-secret-store
unfour-redis-engine -> unfour-core
unfour-ssh-engine -> unfour-core, unfour-local-storage, unfour-diag, unfour-secret-store
unfour-workspace-engine -> unfour-core, unfour-local-storage, unfour-flow-engine

unfour-command-bus
  -> unfour-core, unfour-diag, unfour-local-storage, unfour-paths,
     unfour-secret-store
  -> http, database, redis, ssh, workspace, flow engines

unfour-app
  -> unfour-command-bus, unfour-core, unfour-diag, unfour-local-storage,
     unfour-paths, unfour-secret-store

unfour-cloud-sync
  -> unfour-command-bus, unfour-core, unfour-local-storage, unfour-secret-store
  -> http, database, redis, ssh, workspace, flow engines

unfour-mcp
  -> unfour-command-bus, unfour-cloud-sync, unfour-cloud-sync-storage,
     unfour-core, unfour-diag, unfour-paths, unfour-local-storage

unfour Tauri binary
  -> unfour-app, unfour-account, unfour-telemetry, unfour-cloud-sync,
     unfour-cloud-sync-storage, unfour-command-bus, unfour-core,
     unfour-local-storage, unfour-paths, unfour-secret-store
```

## Frontend-To-Rust Call Chain

Flow follows the same adapter-to-command-bus path. CommandBus constructs
`FlowService` from the shared local database and implements `FlowExecutor` by
reusing API, SSH task, SQL, Redis key check, and workspace-variable services.
The engine owns runbook scheduling and persistence. Tauri and MCP adapters
route Flow commands through CommandBus. See [Flow V1](flow-v1.md).

```text
React component
  -> feature hook or action
  -> @unfour/command-client function
  -> Tauri invoke(command, args) in desktop runtime
  -> Rust #[tauri::command] adapter in crates/unfour-app
  -> CommandBus method
  -> service
  -> driver or local store
```

In browser development, command-client can return mocks without exercising
Tauri or Rust. MCP tools enter the shared backend through their own adapter.

```text
MCP client
  -> unfour-mcp stdio server
  -> tool handler
  -> command-bus adapter
  -> CommandBus method
  -> service
  -> driver or local store
```

## Tauri Configuration Snapshot

The single desktop runtime lives under `apps/desktop/src-tauri`. It initializes
unified storage, account state, Cloud Sync, and the outbox hook before handing
the prepared command bus to `crates/unfour-app` for shared Tauri composition.
There is no separate Pro client runtime. See [Cargo.toml](../../Cargo.toml)
for the workspace version and [release verification](../testing/release-verification.md)
for readiness and evidence.

See also:

- `docs/architecture/package-boundaries.md`
- `docs/architecture/data-storage.md`
- `docs/architecture/diagnostics.md`
- `docs/architecture/security-model.md`
