# Execution and Completion

## Autonomy and scope

Within the requested scope, choose the approach, sequence, and tools that fit
the code. Check for overlapping user changes and preserve them. Reversible
local edits, checks, and related refactors need no per-module approval.

Keep public contracts and stored data compatible unless the task requires a
change. Update affected producers, consumers, tests, and documentation
together. Protect existing records through compatibility handling or migration.

Material scope expansion, destructive changes to user data, production
operations, and external side effects need authorization. Continue independent
work while waiting for any missing permission or information. Product
permissions and confirmations still apply. Use isolated fixtures for mutating
checks and verify the target before touching real services or data.

## Choose verification by impact

Review the diff for scope and whitespace (`git diff --check`, with `--cached`
for staged edits). Exercise the changed behavior and any explicit acceptance
criteria. Broaden checks for shared contracts, higher risk, failures, or
unresolved uncertainty. For releases, follow the [release checklist](../release/release-checklist.md).

Choose checks that fit the impact. The examples below use the repository
root, its [package scripts](../../package.json), and the [Cargo workspace](../../Cargo.toml).
See the [test layout](../testing/testing-layout.md) and [feature checks](../testing/integration/README.md)
for targeted suites.

| Change | Relevant evidence |
| --- | --- |
| Documentation or instructions | Check links, anchors, paths, and consistency with related rules. Prose alone needs no application build. |
| Configuration | Validate syntax and exercise the affected consumer. |
| TypeScript or React | Targeted tests (`pnpm exec vitest run <test-path>`), lint (`pnpm exec eslint <files>`), and type checks when relevant (`pnpm --filter @unfour/desktop exec tsc --noEmit`). |
| UI | Inspect affected states where possible and test changed interactions. Use `pnpm run check:tokens` for shared tokens. |
| Frontend dependencies, exports or bundling | Check affected consumers and use `pnpm run build` to verify integration. |
| Rust | Use `cargo fmt -p <crate> --check` and `cargo test -p <crate>`. For compilation use `cargo check -p <crate>` with affected features, e.g. `pnpm run check:rust:ssh` for native SSH. |
| Shared commands or interfaces | Check both sides, affected adapters, and downstream consumers. |
| SQLite or persistence | Exercise compatibility on disposable data. For migrations run `pnpm run check:migrations` and affected migration tests. |
| Large source files | Extract by responsibility where useful. See the [size checker](../../scripts/check-large-files.mjs) and `pnpm run check:large-files`. |

Cover changed behavior with meaningful tests. Avoid tests that merely repeat
copy or styling. Fix failures caused by the change and rerun affected checks.
Never hide errors, weaken safeguards, or bypass type checks to get a passing
result.

## Completion and reporting

Complete the requested work, including any required run or inspection.
Summarize the result, material decisions, and evidence. Say what passed,
what failed (including unrelated failures), and which relevant checks were
skipped and why. Explain remaining risks. A missing or failed required check
means the task is incomplete.

Limit claims to the path and environment actually exercised. Mocks cannot
establish native UI, real SSH, database engine, or live-service behavior.
Verify those paths in an authorized environment or mark them unverified.
Use [versioned evidence](../testing/release-verification.md) for release claims.

Commit only when asked, using Conventional Commits. Include only task changes,
exclude generated output unless requested, and report the commit hash.
Committing, pushing, and publishing each require their own authorization.
