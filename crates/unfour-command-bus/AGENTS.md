# Command Bus Scope

Own the shared Rust entry point for Tauri, MCP, and other adapters. Orchestrate
domain services here and keep capability logic in the owning engines. Keep
frontend packages and Tauri UI concerns out of this crate.

- Keep workspace scoping, credential references, redaction, activity-log
  safety, and `AppError` handling consistent across adapters.
- Define and enforce confirmation and capability policy before exposing a
  dangerous command. Keep trusted desktop reads separate from MCP and
  diagnostic projections per the [security model](../../docs/architecture/security-model.md).
