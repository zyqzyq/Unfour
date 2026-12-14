# API Client Scope

Own request drafts and tabs, Send, script editors and results, response display,
history, saved requests, collections, and API import/export UI.

- Use shared Workspace contracts for environments and variable resolution.
  Keep environment management and persistence with their Workspace owners.
- Preserve saved-request and history formats and variable resolution semantics
  across Send, save, and replay.
- Match backend redaction for sensitive headers and auth metadata. Multipart
  file paths are transient draft/send bindings. Never include them in saved
  definitions or history.
