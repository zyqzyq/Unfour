# Unfour Repository Instructions

Unfour is a desktop developer workbench built with Tauri 2, React, TypeScript,
and Rust.

## Scope and judgment

- Choose the implementation within the user's scope. Fix root causes across
  packages or crates as needed. Refactor nearby code when it makes the change
  clearer, safer, or easier to test. Preserve uncommitted work and skip
  unrelated cleanup.
- Apply local `AGENTS.md` rules in each directory you change and respect
  [package boundaries](docs/architecture/package-boundaries.md). Local guidance
  cannot expand authorization or override architecture and security rules.
- Check existing authorization for destructive changes and external side
  effects. Ask only when permission or essential information is missing.
- Add dependencies only when needed for the task and document why.
- Verify the affected behavior and distinguish observed results from gaps.
  See the [context map](docs/agents/START_HERE.md) and
  [execution guide](docs/agents/EXECUTION_PROTOCOL.md) as needed.

## Architecture and security invariants

- Keep feature state, components, and business logic in their owning packages
  or crates. `packages/app-shell` handles global layout, navigation, routes,
  and module composition only. Keep feature mocks, request execution, SQL
  editing and execution, and SSH session state out of the shell.
- `packages/ui` owns reusable, feature-neutral primitives without business logic
  or feature imports. Feature packages must not depend on app-shell, other
  features, workspace-local, or workspace-sync.
- Shared frontend contracts come from `packages/command-client`,
  `packages/workspace-core`, and `packages/ui`. Keep shared workspace state in
  `workspace-core`. Reserve `packages/workspace-local` for local lifecycle,
  persistence, import/export, recent workspaces, and migration concerns.
- React/TypeScript handles interaction and calls the backend through
  `@unfour/command-client`. Rust enforces execution and security boundaries.
  Business actions follow `adapter -> CommandBus -> service -> driver`.
  Tauri and MCP adapters must not duplicate domain logic or bypass permission,
  capability, or confirmation checks.
- `apps/desktop/src-tauri` owns desktop wiring, `crates/unfour-app` owns shared
  Tauri composition, and domain crates own their capabilities.
- Every persisted business record carries `workspace_id`, except truly global
  app configuration.
- Follow the [security model](docs/architecture/security-model.md) for
  sensitive data, including accepted storage tradeoffs. Keep connection
  credentials in SecretStore. Preserve authorized local viewing and execution.
  Redact sharing and diagnostic copies without altering source records.
  Do not introduce new plaintext credential storage.
- Cloud-bound local mutations retain durable outbox intent in the business
  transaction regardless of login, active account, entitlement, pause, offline,
  or worker state. Each local workspace has at most one durable Cloud Sync
  owner `(account_id, cloud_workspace_id)`. Mutations and repair resolve that
  owner and never fan out across historical bindings. Fail closed on ambiguous
  ownership.

## UI and language

- New user-visible frontend copy uses the shared i18n provider/hook and locale
  keys. Do not create package-local translation systems. MCP tool names,
  schemas, command names/keys, event names, request metadata keys, and stable
  error codes stay English. Localize only UI-facing messages.
  Internal engineering and agent docs need translation only when requested.
- Unfour's UI style is fixed. Its only design authorities are
  [design.md](design.md), [design-system.md](docs/ui/design-system.md), and
  [interaction-guidelines.md](docs/ui/interaction-guidelines.md).
  Use the relevant sections for UI work. Do not introduce a competing design system.
