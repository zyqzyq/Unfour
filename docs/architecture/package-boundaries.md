# Package Boundaries

These boundaries govern ownership and dependency direction. A change can
span modules when each part stays with its owner.

## packages/app-shell

### Responsibility

- Own the frontend desktop workbench composition root.
- Provide global shell composition, workspace switcher wiring, module
  navigation, layout slots, command palette actions, diagnostics actions, and
  module mount points.
- Mount the API Client, SSH Terminal, Database, and Flow modules while keeping their
  internal state and business components in the owning feature packages.
- Own shell-level behavior only when it is not feature-specific.

### Forbidden

- API request execution or request state.
- SQL editing/execution or database state.
- SSH session state, terminal buffers, or terminal feature logic.
- Feature mock data.
- Feature-specific large UI components.

`packages/app-shell` may compose feature modules and pass shell props, but
feature behavior belongs in the owning package or crate.

## packages/flow and crates/flow-engine

`packages/flow` owns Flow definitions, the canvas and step editors, invocation
inputs, and the run inspector. It consumes shared command-client/UI contracts
and must not import API, SSH, or Database frontend packages.

`crates/flow-engine` owns runbook validation, scheduling, expressions, and local
run persistence. Its executor port is implemented by CommandBus using existing
capability services. Adapters must not reproduce execution logic. See
[Flow V1](flow-v1.md) for the model, execution contract, and limits.

## packages/ui

### Responsibility

- Own shared, reusable UI primitives and stateless layout helpers.
- Stay free of feature business logic.
- Export components that can be consumed by multiple modules without pulling in
  API, SSH, Database, Workspace, or app-shell behavior.

### Allowed Transitional Shape

Some shell layout primitives live in `packages/ui` while the desktop workbench
continues to stabilize. They are allowed only while they remain stateless and
feature-neutral.

### Forbidden

- Importing feature packages.
- Owning feature request, query, SSH session, or workspace business state.
- Creating feature-specific variants that belong in a feature package.

## packages/workspace-core

### Responsibility

- Own shared workspace frontend types, store, and contracts.
- Own current workspace state, active tab, sidebar collapse, selected resource
  IDs that must be globally visible, layout snapshot state, and future adapter
  contract types.
- Re-export shared workspace types from `packages/command-client`.
- Avoid local workspace lifecycle, cloud, or sync implementation details.

### Feature access

Feature packages may use `packages/workspace-core` for selected connection
and request IDs. Before sharing more state, check which modules need it and
how it follows workspace switches. Keep feature-local state with its owner.

## packages/workspace-local

### Responsibility

- Own the OSS default local workspace lifecycle boundary.
- Reserve local workspace lifecycle, recent workspace, import/export,
  persistence lifecycle, and migration behavior.
- Depend on `packages/workspace-core` for shared workspace contracts.

### Current Boundary

`packages/workspace-local` owns Workspace bundle import/export UI and retains a
compatibility re-export of `packages/workspace-core`. It uses command-client for
backend calls and UI primitives for dialogs/feedback. The shell only mounts its
menu actions and dialog. It is not a completed cloud/local provider abstraction.
See [Workspace bundle V1](workspace-bundle.md).

### Forbidden

- API request state.
- Database SQL state.
- SSH terminal state.
- App-shell orchestration.

## Cloud Sync Overlay

Cloud Sync is modeled as a local-first sync overlay, not as a
cloud-primary workspace provider. `workspace-sync` is the recommended
long-term package name because local SQLite remains the runtime source of truth
and cloud support reconciles local workspace data periodically.

The desktop composition root wires the account-gated sync overlay. Feature
packages consume shared workspace contracts and stay independent of local
lifecycle and sync implementations.

## Feature Packages

| Package | Responsibility | Forbidden |
| --- | --- | --- |
| `packages/api-client` | API Client UI: request drafts, request tabs, Send behavior, request-script editors/results, response display, history, saved requests, and collections. Workspace environment data and resolution are consumed through shared workspace contracts. | Database logic, SSH logic, global shell behavior, workspace variable management, persistence, or resolution. |
| `packages/workspace-environments` | Workspace-level variables and environments management UI, editor state, navigation guards, and frontend CRUD hooks. | API request execution, feature navigation, variable resolution, or app-shell orchestration. |
| `packages/ssh-terminal` | SSH Terminal UI: connections, sessions, terminal panes, split/search/clipboard/log UI, host-key trust UI, SFTP, task automation, and terminal-local state. | API request logic, SQL/database logic, global shell behavior. |
| `packages/database` | Connection and schema trees, SQL editor, query results, table inspector, [Redis workbench](redis-workbench.md), and database-local state. | API request logic, SSH session logic, global shell behavior. |
| `packages/command-client` | Typed Tauri command wrappers, shared frontend command types, and browser-dev mocks. | React components, feature business logic, feature state. |

Feature packages call the backend through `packages/command-client` and
reuse `packages/ui` primitives where possible.

## Rust Boundaries

| Crate | Responsibility | Forbidden |
| --- | --- | --- |
| `crates/unfour-core` | Shared Rust models, error/result types, redaction helpers, reserved AI/sync contracts. | Tauri adapter logic, UI behavior. |
| `crates/unfour-paths` | Storage-profile-aware runtime path resolution shared by desktop and MCP processes. | Feature execution, UI behavior. |
| `crates/unfour-diag` | Structured diagnostics, file logging, log retention, correlation IDs, and diagnostic bundle export. | Feature business execution, raw secret persistence. |
| `crates/local-storage` | SQLite migrations, local database access, and local activity logging. | Acting as a credential store. See the [accepted storage scope](security-model.md#accepted-local-storage-tradeoff). |
| `crates/secret-store` | Credential reference management backed by OS keychain or test memory store. | SQLite plaintext secret persistence. |
| `crates/unfour-account` | Account sign-in, desktop-session credential storage, entitlement refresh, and validated billing-session URLs. | Tauri UI behavior, SQLite plaintext session storage. |
| `crates/unfour-telemetry` | Desktop anonymous active-installation telemetry, account-independent installation identity, UTC daily gating, local telemetry preferences, and best-effort transport. | Account identity, workspace or feature analytics, Tauri UI behavior, Cloud Sync. |
| `crates/unfour-cloud-sync-storage` | Unified compatibility migration chain for core and Cloud Sync schema. | Sync transport or UI behavior. |
| `crates/unfour-cloud-sync` | Local-first reconciliation, transport, sync repository/runtime, and transactional outbox hook. | Tauri UI behavior, replacing local SQLite as runtime source of truth. |
| `crates/http-engine` | API request execution after workspace-variable resolution, bounded request-script runtime, saved requests, history, and redaction persistence. | Workspace variable persistence/resolution, UI state, database query execution, SSH sessions. |
| `crates/database-engine` | Database connection CRUD, schema browsing, query execution, browse-table behavior, SQL safety classification. | API request execution, SSH sessions. |
| `crates/redis-engine` | Redis connection metadata, protocol, key inspection, browsing, and typed mutations. | SQL execution, SSH session management, UI state. |
| `crates/ssh-engine` | SSH connection/session service, terminal events, host-key handling, reconnect, log export. | API request execution, SQL execution. |
| `crates/workspace-engine` | Workspace CRUD, active workspace state, workspace variables/environments, shared variable resolution, and layout persistence. | Feature-specific execution. |
| `crates/unfour-command-bus` | Reusable Rust command entry point for Tauri and MCP adapters. A later adapter must use this same entry point. | UI components, duplicated domain logic. |
| `crates/unfour-mcp` | Local stdio MCP server adapter over the command bus. | Bypassing command-bus safety, redaction, or tool policy. |

`apps/desktop/src-tauri` is the single Tauri desktop composition root. It owns
account/sync adapters and startup ordering; shared core Tauri composition lives
in `crates/unfour-app`.

## Dependency Direction

- `apps/desktop` mounts `packages/app-shell`. The shell composes feature
  packages and the Workspace bundle UI from `packages/workspace-local`.
- Feature packages (API Client, Database, SSH Terminal, Flow, and Workspace
  Environments) and `packages/workspace-local` use only `packages/ui`,
  `packages/command-client`, and `packages/workspace-core` for shared frontend
  contracts.
- Features must not depend on each other, `packages/app-shell`,
  `packages/workspace-local`, or a future `packages/workspace-sync`.
  Shared packages must not import features.

## Command-Bus Rule

UI, MCP, and future adapters share the Rust execution path.

```text
adapter -> CommandBus -> service -> driver
```

Keep domain logic in services and engines. Adapters must not reimplement it.

Keep the command bus in Rust. A frontend command bus or a separate
`extension-contracts` member would change this architecture. Only introduce
either when explicitly in scope and review the resulting dependencies.
