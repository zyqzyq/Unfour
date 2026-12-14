# workspace-core

## Purpose

`@unfour/workspace-core` owns shared frontend workspace state that must be
available across modules.

## Boundaries

- Can own active workspace, active tab, sidebar collapse, workspace tabs, and
  selected resource IDs that are intentionally shared.
- Can re-export workspace types from `@unfour/command-client`.
- Should not own API request internals, Database SQL state, SSH terminal
  session state, or local persistence implementations.
- For feature access to shared state, see the
  [workspace-core boundary](../../docs/architecture/package-boundaries.md#packagesworkspace-core).

## Key Files

- `src/workspace-store.ts` - Zustand workspace store.
- `src/index.ts` - store export and workspace type re-exports.

## Current Capabilities

- Tracks active workspace/tab state.
- Tracks selected API request, Database connection, and SSH connection IDs.
- Hydrates and snapshots layout state.
- Opens workspace tabs and toggles sidebar collapse.
- Re-exports workspace variable/environment contracts and the shared resolver
  command wrapper.

## Test / Verify

Use the [verification guide](../../docs/agents/EXECUTION_PROTOCOL.md#choose-verification-by-impact)
to select checks. One example for store behavior is
`pnpm exec vitest run packages/workspace-core/src/workspace-store.test.ts`.
