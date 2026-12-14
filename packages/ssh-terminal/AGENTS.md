# SSH Terminal Scope

Own connection forms and trees, sessions, terminal panes, split, search,
clipboard, logs, host-key trust UI, SFTP, and SSH task UI.

- Connection selection may use `@unfour/workspace-core`. Keep terminal
  and session UI state local to this feature and scoped to its workspace.
- Keep PTY input out of session logs per the [security model](../../docs/architecture/security-model.md).
  Preserve terminal output redaction, host-key trust prompts, and rejection of
  mismatched keys. Verification stays in the [SSH backend](../../docs/architecture/ssh-transport-boundary.md).
