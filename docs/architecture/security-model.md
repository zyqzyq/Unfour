# Security Model

This document defines sensitive-data policy for Unfour. Module guides describe
formats and behavior. The [root instructions](../../AGENTS.md) and local
instructions point here for the policy.

## Sensitive Data

Keep the source available to authorized local users and execution. Derive a
separate representation for each destination. Encryption protects stored bytes
with a key. Masking controls local visibility. Redaction removes values from a
copy. Authorization determines who can perform an action on a resource.
Revealing a field never changes its classification, saved value or permissions.

### Current boundaries

| Destination | Behavior |
| --- | --- |
| Desktop editors and execution | Preserve actual values. Sensitive inputs support reveal. Hover and Alt+↓ show resolved API variable values and sources, including Secret values, before scripts run. Saved connection reveal verifies the live binding. |
| API and Flow history | Use redacted snapshots. The current desktop executed-request snapshot is also redacted. Desktop HTTP response data and execution retain their real values. Never replay diagnostic placeholders as credentials. |
| SSH | Exclude PTY input from live and persisted session logs and exports. Redact output. Interactive command recall is separate and uses echo checks and conservative command filtering. |
| Activity, logs, errors and diagnostics | Prefer metadata such as method, status, driver, duration, IDs and stable error codes. Exclude raw payloads, connection secrets and known runtime secrets. |
| MCP | Use scoped permissions and safe copies in both result channels. No generic credential reveal. Authorized business results such as SQL rows can still contain confidential data. See [MCP tools](../mcp/tools.md#sensitive-data-masking). |
| Cloud Sync and ordinary sharing | Omit credentials, Secret values and local handles. Preserve valid references without resolving them. Review scripts, SQL and free text. See [sync invariants](cloud-sync-invariants.md) and [bundle fields](workspace-bundle.md#secrets-and-device-settings). |
| Encrypted backup | Capture only [supported fields](workspace-bundle.md#encrypted-envelope-and-local-credentials) when selected. Restore to the original storage class. Import defaults to MCP disabled and honors the local user's explicit choice. |
| Database table export | Preserve selected business data. Apply workspace, destination, scope and confirmation controls. Protect the resulting file. |

### Accepted local storage tradeoff

SSH, database and Redis connection passwords and SSH key passphrases use the
OS credential store through SecretStore. Persist references in SQLite. Keep
private-key contents, proxy credentials and account session secrets out of SQLite.

Saved API fields (including auth, headers, URL and query) and workspace or
environment variables (including Secret) retain their current SQLite storage.
Local SQL history also retains statements and can include literals. Someone
with database or backup access may read plaintext. Disabling or soft deletion
does not erase it. UI masking and encrypted file export do not change that
risk. This accepted scope does not authorize new plaintext credential stores.
See [data storage](data-storage.md#credential-boundary) for lifecycle details.

This policy applies to new writes and projections. Existing history, log
files and exports can retain earlier values. Remote echo and command output
can still contain sensitive text. Review logs before sharing them.

## Redaction

Use explicit Secret metadata, the field's role (including custom API Key
targets) and known runtime provenance before falling back to a field name.
A false flag cannot override an authentication field or credential handle.
[Core](../../crates/unfour-core/src/redaction.rs) owns shared name classification.
Ordinary metric names such as `max_tokens`, `token_count`, `password_length`
and `secret_enabled` are exempt from name inference only. The frontend mirrors
the presentation rules. Rust performs outbound checks.

Always protect `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`,
`X-API-Key` and `X-Auth-Token` in diagnostic and shared copies. Sanitize URL
query parameters and connection strings before writing structured logs.
Keep authentication, host trust and workspace scoping in the command path.

Domain services project typed structures before truncation or serialization.
Protect URL passwords, even in truncated URL-derived request names, and
sensitive query values, headers, JSON, forms and multipart text including
disabled rows. Preserve order, types, enabled state,
empty values and validated templates. Restore omitted local values by identity
and occurrence. Never use a diagnostic mask as a credential.
Keep [dynamic API script bindings](api-command-bus.md#request-history-and-exchange)
as source. Never treat a masked program as executable code. Apply the same
projection to [frozen retries](cloud-sync-invariants.md#registry-driven-initial-upload-and-repair)
before sending and check the original JSON for duplicate members.
Free-text scanning catches recognizable assignments and private-key blocks.
It cannot classify every literal or infer the origin of arbitrary script output.

### Follow-up work

A separate in-memory view of the current raw request, more granular MCP
outbound destination controls and a possible local encryption migration require
independent decisions. None is a current guarantee or prerequisite for this policy.

## Command-Bus Safety

Security-sensitive business actions must route through:

```text
adapter -> CommandBus -> service -> driver
```

Tauri commands and MCP tools are adapters. They must not duplicate domain logic
or bypass command-bus safety, workspace scoping, credential references, SQL
confirmation policy, SSH host-key policy, or redaction.

## Tauri Capabilities

Keep `apps/desktop/src-tauri/capabilities/default.json` narrow. Add permissions
only when a command or plugin requires them, and document the reason when the
change affects security posture.

## Dangerous Actions

MCP tools and Flow runs are the current AI and runbook surface. They use the
same command-bus confirmation and redaction rules as the desktop UI. Tool
policy distinguishes local reads, local writes, destructive changes, and
actions that reach external systems. See the
[MCP overview](../mcp/overview.md#safety-posture).

Apply the existing capability and risk checks for production database writes,
destructive SSH operations, exports and external calls. Record redacted
activity for high-value operations. Ordinary desktop saves and sends use their
existing user actions. Read-only access can still return data or make HTTP
requests. See the [MCP policy](../mcp/overview.md#safety-posture).

Database mutation SQL must continue to use backend safety classification and
confirmation metadata. Frontend confirmation UI is additive; it must not replace
backend checks.

MCP read-only SQL — `unfour.db.query_readonly`, `unfour.db.explain`, and
`unfour.db.execute` under a read-only or production-auto policy — runs on the
checked-out connection inside a database-enforced read-only transaction, even
when the saved connection is writable. Classification still rejects wrapped
writes before connect. The transaction does not stop every external side effect
or cross-database call; a database role without write privilege remains the
additional control. See [MCP tools](../mcp/tools.md).

## SSH Host-Key Policy

Unfour uses trust on first use (TOFU) for SSH host-key verification.

- On first connection to a host and port, the server public-key fingerprint is
  recorded locally.
- Later connections must match the stored fingerprint.
- Fingerprint mismatches are rejected and must not be accepted silently.
- Users can view and reset trusted fingerprints.
- Known-hosts import/export should preserve the same fingerprint policy.

## Current Verification Limits

Release readiness depends on platform and live-service checks. Do not report
these as passing unless they have been run for the target release:

- live SSH password and private-key workflows against a reachable SSH server;
- macOS Apple Keychain runtime behavior;
- Linux Secret Service runtime behavior;
- release package signing and installer launch behavior;
- database live checks for any driver path changed since the last verified
  release candidate.

Use the [manual scenarios](../testing/manual-test-cases.md) for procedures and the [version record](../testing/release-verification.md) for observed outcomes.
