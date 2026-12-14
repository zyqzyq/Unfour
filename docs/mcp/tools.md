# MCP Tools

This is the tool contract for the local `unfour-mcp` server: names, inputs,
successful outputs, and tool-specific limits.

Capability boundaries, environment permissions, the confirmation handshake,
non-goals, and the troubleshooting method are defined in
[MCP Overview](overview.md). Installed-client configuration is in
[client setup](client-setup.md).

## Workspace creation and organization

`unfour.workspace.create` accepts only `name`. It is authorized against the
current workspace, which must permit MCP writes. The new workspace inherits
that workspace's environment type and MCP policy; callers cannot supply a
policy, environment override, source workspace ID, cloud binding or activation
flag. Creation leaves the global active workspace unchanged. The source's
identity, active selection and safety settings are checked again inside the
creation transaction; concurrent changes return `ROW_CONFLICT`. Use the returned
ID explicitly for subsequent calls. This does not initialize missing normal
storage or copy resources. Desktop's existing create-and-activate behavior remains.

`unfour.workspace.rename` requires `workspaceId`, `name`, and `expectedName`
from `workspace.list`. It checks the target workspace policy and rejects a
concurrent rename. Both operations return
`{workspace:{id,name,environmentType,mcpPolicy}}`. Neither tool changes the
security settings of an existing workspace.

## API organization tools

All tools below accept optional `workspaceId` (otherwise the active workspace).
IDs and targets must belong to that workspace. Folder moves stay within their
collection. Required nullable `parentFolderId` uses `null` for collection root;
omitting it is an error, preventing accidental relocation.

| Tool | Additional input | Result |
| --- | --- | --- |
| `unfour.api.list_folders` | Optional `collectionId` | `{folders: Folder[]}` |
| `unfour.api.create_folder` | `collectionId`, `parentFolderId`, `name` | `{folder: Folder}` |
| `unfour.api.rename_folder` | `folderId`, `name`, `expectedUpdatedAt` | `{folder: Folder}` |
| `unfour.api.move_folder` | `folderId`, `parentFolderId` | `{folder: Folder}` |
| `unfour.api.reorder_folders` | `collectionId`, `parentFolderId`, ordered `folderIds` | `{folders: Folder[]}` |
| `unfour.api.delete_folder` | `folderId`; optional confirmation fields | `{deleted:true,folderId}` |
| `unfour.api.move_request` | `requestId`, `collectionId`, `parentFolderId` | `{request: RequestLocation}` |
| `unfour.api.duplicate_request` | `requestId` | `{request: RequestLocation}` |

Folder has `id`, `workspaceId`, `collectionId`, `parentFolderId`, `name`,
`sortOrder`, `updatedAt`, `revision`. RequestLocation has `id`, `workspaceId`,
`collectionId`, `parentFolderId`, `name`, `revision`.

Duplicate copies the original stored request in its current collection/folder
with a fresh ID and the existing Desktop copy naming rule. It preserves full
body, authentication and scripts without returning them or sending a request.
Move preserves those fields and supports moving a request back to root.

Folder deletion recursively soft-deletes descendants and their requests.
Under guarded policy, use `confirm:true` and the returned `confirmation_text`
(or `confirmationText`). Confirmation binds the selected workspace, root and
the descendant folder/request revision snapshot. A change before confirmation
requires a new token; a change after confirmation but before the transaction
returns `ROW_CONFLICT` without deleting the newer subtree. Read-only and disabled
policies reject all these writes; folder listing remains a local read.

## Saved SQL and catalog discovery

These tools accept optional `workspaceId` and never execute saved SQL.

| Tool | Additional input | Result |
| --- | --- | --- |
| `unfour.db.list_saved_sql` | None | `{savedSql: Summary[]}` |
| `unfour.db.get_saved_sql` | `savedSqlId` | `{savedSql: Detail}` |
| `unfour.db.save_saved_sql` | Create: `name`, `sql`. Update: `savedSqlId`, `expectedRevision`; optional `name`, `sql`, `connectionId`, `catalog`, `schema` | `{savedSql: Summary}` |
| `unfour.db.delete_saved_sql` | `savedSqlId`, `expectedRevision`; optional confirmation fields | `{deleted:true,savedSqlId}` |
| `unfour.db.list_catalogs` | Saved `connectionId` | `{connectionId,catalogs:string[]}` |

Summary has `id`, `workspaceId`, `name`, nullable `connectionId`, `catalog`
and `schema`, plus `revision` and `updatedAt`. Detail adds `sql` and
`sqlRedacted`. SQL uses the same conservative, 4096-character diagnostic
projection as database history: quoted tokens/literals are masked and unsafe
dialect constructs or sensitive markers are withheld. **Never execute or save
that projection as original SQL.** Metadata-only updates omit `sql` and retain
the original server-side text. To replace SQL, supply the intended complete text.

Omitted update fields are preserved. Explicit null clears optional context,
subject to the existing engine's inference of a configured server catalog from
the selected connection. Foreign connection and snippet IDs are rejected.
Updates and deletes check revisions atomically; a stale revision returns
`SAVED_SQL_REVISION_CONFLICT`. Deletion uses guarded confirmation bound to the
workspace, snippet and revision. It deletes the snippet, not remote data.
Saved SQL retains the existing local persistence/Workspace bundle behavior;
this does not add Saved SQL to Cloud Sync.

Catalog discovery is a remote read through the existing database driver and
saved connection. It accepts no ad-hoc credentials or connection string.

## Tool names

Canonical tool names stay dotted, for example `unfour.system.health`.
`tools/list` returns only those names. `tools/call` also accepts the stable
underscore alias formed by replacing each `.` with `_`
(`unfour_system_health`). The alias is resolved to the canonical name before
policy, capability, confirmation, and result metadata. Unknown names stay
unknown; underscores are not rewritten by guessing.

## Tool Safety Annotations

Every tool in `tools/list` carries MCP behavior hints:

- `readOnlyHint`: true when the tool does not mutate local app state.
- `destructiveHint`: true for tools that can delete, overwrite, or otherwise
  make destructive changes.
- `idempotentHint`: true for repeatable reads.
- `openWorldHint`: true when the tool reaches a remote service or performs an
  external action.

Tools with `openWorldHint: true`:

- `unfour.api.send_request`
- `unfour.db.list_tables`
- `unfour.db.describe_table`
- `unfour.db.export_table`
- `unfour.db.query_readonly`
- `unfour.db.execute`
- `unfour.db.explain`
- `unfour.db.test_connection`
- `unfour.ssh.run_diagnostic`
- `unfour.ssh.test_connection`
- `unfour.ssh.exec`
- `unfour.ssh.read_file`
- `unfour.ssh.write_file`
- `unfour.ssh.patch_file`
- `unfour.ssh.list_dir`
- `unfour.ssh.run_task`
- `unfour.ssh.cancel_task_run`
- `unfour.flow.run`
- `unfour.flow.cancel_run`

Write-capable tools are checked against workspace policy at call time. The
default `auto` mapping, `CONFIRMATION_REQUIRED` handshake, and result layers
are defined in [MCP Overview](overview.md#safety-posture). Every registered
tool has an explicit capability and risk classification; an unknown or
unclassified tool is denied. `_meta.riskLevel` is advisory metadata and is not
part of `structuredContent`. Judge risk from the annotations above first;
server-side policy and confirmation remain the final control.

## Tool Reference

| Tool | Input | Behavior |
| --- | --- | --- |
| `unfour.system.health` | `{}` | Returns command-bus and storage readiness. |
| `unfour.workspace.current` | `{}` | Returns the active workspace. |
| `unfour.workspace.list` | `{}` | Lists local workspaces and marks the active one. |
| `unfour.workspace.list_variables` | `{ "workspaceId": "optional" }` | Lists workspace-global variables. Explicit secrets and sensitive keys are masked. |
| `unfour.workspace.create_variable` | `{ "workspaceId": "optional", "key": "required", "value": "required", "isSecret": "optional", "isEnabled": "optional", "description": "optional", "sortOrder": "optional" }` | Creates one workspace-global variable. Returned sensitive values are masked. |
| `unfour.workspace.update_variable` | `{ "workspaceId": "optional", "variableId": "required", "key": "required", "value": "required", "isSecret": "optional", "isEnabled": "optional", "description": "optional", "sortOrder": "optional" }` | Updates one workspace-global variable. Omitted optional fields keep their current values. |
| `unfour.workspace.replace_variables` | `{ "workspaceId": "optional", "variables": "required array" }` | Replaces the exact workspace-global variable set; omitted records are soft-deleted. |
| `unfour.workspace.delete_variable` | `{ "workspaceId": "optional", "variableId": "required", "confirm": "optional", "confirmation_text": "optional" }` | Soft-deletes one workspace-global variable; guarded policy requires confirmation. |
| `unfour.connection.list` | `{ "type": "optional" }` | Returns safe connection summaries for the active workspace. Filters are `all`, `api`, `database`, `redis`, and `ssh`. |
| `unfour.redis.check_key` | `{ "connectionId": "required", "key": "required", "field": "optional", "equals": "optional", "workspaceId": "optional" }` | Checks one exact UTF-8 key on the saved Redis connection's logical database. Returns `exists`, `keyType`, `pttlMs`, and `matched`. Supply `field` for a Hash field, and `equals` for a complete UTF-8 byte comparison. Key and field each allow 64 KiB, expected value 16 KiB. Results and Unfour diagnostics omit the key, expected value and cache contents. |
| `unfour.activity.list` | `{ "workspaceId": "optional", "limit": "optional" }` | Lists recent redacted local activity events. Default limit is 50; max is 200. |
| `unfour.api.list_collections` | `{ "workspaceId": "optional" }` | Lists API request collections derived from saved request folders. |
| `unfour.api.list_requests` | `{ "workspaceId": "optional", "collectionId": "optional" }` | Lists saved API requests with sensitive URL parameters redacted. |
| `unfour.api.get_request` | `{ "requestId": "required", "includeBody": "optional bool" }` | Returns a saved API request with sensitive headers, query params, URL params, and body fields masked. |
| `unfour.api.send_request` | `{ "requestId": "optional", "method": "optional", "url": "optional", "headers": "optional", "query": "optional", "body": "optional", "workspaceId": "optional", "environmentId": "optional", "timeoutMs": "optional" }` | Sends a saved request or an ad-hoc request and returns a masked response summary. `environmentId` is a per-call override and does not change the Desktop active environment. Saved replay executes its saved pre-request and post-response scripts. Non-read methods and scripted saved requests are blocked by prod/read-only policy. |
| `unfour.api.create_request` | `{ "workspaceId": "optional", "collectionId": "optional", "parentId": "optional", "parentFolderId": "optional", "name": "required", "method": "required", "url": "required", "headers": "optional", "query": "optional", "body": "optional", "bodyKind": "optional", "auth": "optional", "authJson": "optional" }` | Creates a saved API request in an allowed workspace. `parentFolderId` is the current folder field; `parentId` is accepted as a compatibility alias. |
| `unfour.api.update_request` | `{ "requestId": "required", "workspaceId": "optional", "collectionId": "optional", "parentId": "optional", "parentFolderId": "optional", "name": "optional", "method": "optional", "url": "optional", "headers": "optional", "query": "optional", "body": "optional", "bodyKind": "optional", "auth": "optional", "authJson": "optional" }` | Updates a saved API request. Omitted fields keep their current values. `parentFolderId` is the current folder field; `parentId` is accepted as a compatibility alias. |
| `unfour.api.delete_request` | `{ "requestId": "required", "workspaceId": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Soft-deletes a saved API request after confirmation. |
| `unfour.api.create_collection` | `{ "workspaceId": "optional", "name": "required" }` | Creates an API collection/folder. |
| `unfour.api.update_collection` | `{ "collectionId": "required", "workspaceId": "optional", "name": "required" }` | Renames an API collection/folder. |
| `unfour.api.delete_collection` | `{ "collectionId": "required", "workspaceId": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Deletes an API collection/folder after confirmation. |
| `unfour.api.list_history` | `{ "workspaceId": "optional", "limit": "optional" }` | Lists recent API request/response history. Default limit is 50; max is 200. |
| `unfour.api.get_history` | `{ "historyId": "required", "workspaceId": "optional" }` | Returns one history entry with request/response details masked. |
| `unfour.api.list_environments` | `{ "workspaceId": "optional" }` | Lists API environments and variables. Sensitive values are masked. |
| `unfour.api.create_environment` | `{ "workspaceId": "optional", "name": "required" }` | Creates an empty API environment in an allowed workspace. |
| `unfour.api.update_environment` | `{ "environmentId": "required", "workspaceId": "optional", "name": "required", "variables": "required array" }` | Updates an API environment name and variables. Sensitive values are masked in the result. |
| `unfour.api.delete_environment` | `{ "environmentId": "required", "workspaceId": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Soft-deletes an API environment; guarded policy requires confirmation. |
| `unfour.api.set_environment_variable` | `{ "environmentId": "required", "key": "required", "value": "required", "workspaceId": "optional", "enabled": "optional", "isSecret": "optional", "description": "optional" }` | Creates or updates one environment variable by key. Empty values are allowed; omitted `isSecret` and `description` preserve existing metadata. New sensitive keys are marked secret by default, and returned sensitive values are masked. |
| `unfour.api.delete_environment_variable` | `{ "environmentId": "required", "key": "required", "workspaceId": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Deletes one environment variable by key. Guarded policy requires confirmation; prod/read-only policy blocks deletion. |
| `unfour.db.create_connection` | `{ "workspaceId": "optional", "name": "required", "driver": "required", "host": "optional", "port": "optional", "database": "optional", "username": "optional", "sslMode": "optional", "sqlitePath": "optional", "credentialRef": "optional", "password": "optional", "credentialLabel": "optional", "readOnly": "optional" }` | Creates a saved database connection. If `password` is supplied, it is written to the OS credential store and only the resulting credential reference is persisted. |
| `unfour.db.list_connections` | `{ "workspaceId": "optional" }` | Lists saved database connections as safe summaries. |
| `unfour.db.update_connection` | `{ "connectionId": "required", "workspaceId": "optional", "name": "optional", "driver": "optional", "host": "optional", "port": "optional", "database": "optional", "username": "optional", "sslMode": "optional", "sqlitePath": "optional", "readOnly": "optional" }` | Updates an existing connection through the same Command Bus save path. Omitted fields and stored credentials are preserved; nullable metadata can be cleared with null. Returns only connectionId, workspaceId and source. |
| `unfour.db.delete_connection` | `{ "connectionId": "required", "workspaceId": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Soft-deletes a saved connection through Command Bus. Guarded policy requires confirmation bound to workspace, connection and current revision; prod/read_only blocks deletion. |
| `unfour.db.list_history` | `{ "workspaceId": "optional", "limit": "optional integer 1–200" }` | Lists query history for the selected workspace, default limit 50. Returns masked SQL, connectionId/name, status, rowCount, affectedRows, durationMs, executedAt and hasError. No result rows or raw error messages. |
| `unfour.db.list_tables` | `{ "connectionId": "required", "workspaceId": "optional", "catalog": "optional", "schema": "optional", "limit": "optional" }` | Lists tables and views for a saved connection. Optional `catalog` selects a database other than the connection default; optional `schema` scopes the listing. Default limit is 200; max is 500. |
| `unfour.db.export_table` | `{ "connectionId": "required", "tableName": "required", "content": "required", "format": "required", "workspaceId": "optional", "catalog": "optional", "schema": "optional", "columns": "optional string[]", "filters": "optional array of { column, op: eq|in, values: string|number|null }", "limit": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Exports one table into the managed exports directory and returns file metadata. No destination path is accepted. `content=data` or `structure-and-data` with omitted `limit` exports all matching rows only after explicit content-bound confirmation, in every permitted MCP policy tier, including read-only; repeat with `confirm=true` and the returned `confirmation_text` (or `confirmationText`). Structure-only and data exports with an explicit positive `limit` need no export-specific confirmation. Omitted `columns` selects every column; omitted `filters` selects every row. Filters are structured predicates with bound string, number, or null values, not raw SQL. `eq` with null matches SQL NULL; `in` rejects null. `columns`, `filters`, and `limit` apply to data; structure export still writes DDL. Completed managed export files have no automatic retention cleanup; failed staging files are removed. |
| `unfour.db.describe_table` | `{ "connectionId": "required", "tableName": "required", "schema": "optional", "catalog": "optional", "workspaceId": "optional" }` | Describes a table without reading table data. `table.capabilities` contains runtime metadata support flags `{ "indexes": bool, "foreignKeys": bool, "ddl": bool }`. A false flag means that metadata is unsupported by the detected runtime, so an empty `indexes` or `foreignKeys` array does not establish that the table has none. Existing `indexes`, `foreignKeys` and `ddl` fields keep their shapes. Optional `catalog` selects a database other than the connection default. |
| `unfour.db.query_readonly` | `{ "connectionId": "required", "sql": "required", "limit": "optional", "workspaceId": "optional", "catalog": "optional", "schema": "optional", "timeoutMs": "optional" }` | Executes one read-only SQL statement. Default limit is 100; max is 1000. Optional `catalog`/`schema` select the database context, matching `execute` and `explain`. |
| `unfour.db.execute` | `{ "connectionId": "required", "sql": "required", "workspaceId": "optional", "limit": "optional", "catalog": "optional", "schema": "optional", "timeoutMs": "optional", "dryRun": "optional", "transaction": "optional", "confirm": "optional", "confirmationText": "optional", "confirmation_text": "optional" }` | Executes one SQL statement when policy allows. High-risk writes such as `DELETE` without `WHERE` require confirmation. |
| `unfour.db.explain` | `{ "connectionId": "required", "sql": "required", "workspaceId": "optional", "limit": "optional", "catalog": "optional", "schema": "optional", "timeoutMs": "optional" }` | Runs `EXPLAIN` for a read-only statement or an existing explain query. |
| `unfour.db.test_connection` | `{ "connectionId": "required", "workspaceId": "optional" }` | Tests connectivity for a saved database connection and returns server metadata when available. |
| `unfour.ssh.create_connection` | `{ "workspaceId": "optional", "name": "required", "host": "required", "port": "optional", "username": "required", "authKind": "required", "keyPath": "optional", "credentialRef": "optional", "secret": "optional" }` | Creates a saved SSH connection. If `secret` is supplied for password or private-key auth, it is written to the OS credential store and only the resulting credential reference is persisted. |
| `unfour.ssh.list_connections` | `{ "workspaceId": "optional" }` | Lists saved SSH connections as safe summaries. |
| `unfour.ssh.update_connection` | `{ "connectionId": "required", "workspaceId": "optional", "name": "optional", "host": "optional", "port": "optional", "username": "optional", "authKind": "optional", "keyPath": "optional string or null" }` | Updates saved metadata through Command Bus. Omitted fields and stored credentials are preserved. Returns only connectionId, workspaceId and source. |
| `unfour.ssh.delete_connection` | `{ "connectionId": "required", "workspaceId": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Soft-deletes a saved SSH connection through Command Bus. Guarded confirmation includes workspace, connection and revision; prod/read_only blocks deletion. |
| `unfour.ssh.test_connection` | `{ "connectionId": "required", "workspaceId": "optional" }` | Tests a saved connection through Command Bus, with the existing SSH host-key checks and cleanup. Requires ssh-native. Returns ok and a safe generic message; does not return engine error text or credentials. |
| `unfour.ssh.get_host_key` | `{ "connectionId": "required", "workspaceId": "optional" }` | Reads the stored fingerprint for the saved connection's workspace/host/port. Returns known and a nullable fingerprint. Does not contact the host, reset trust or expose raw known_hosts. |
| `unfour.ssh.list_history` | `{ "workspaceId": "optional", "connectionId": "optional", "query": "optional", "since": "optional RFC 3339", "until": "optional RFC 3339", "limit": "optional" }` | Lists structured SSH command history for the selected workspace. Default limit is 50; max is 200. Sensitive commands are excluded or replaced with `[redacted command]`. Terminal buffers and session logs are never returned. |
| `unfour.ssh.run_diagnostic` | `{ "connectionId": "required", "command": "required", "workspaceId": "optional", "timeoutMs": "optional" }` | Runs a single allowlisted read-only diagnostic command on a saved SSH connection. Requires an `ssh-native` build. |
| `unfour.ssh.exec` | `{ "connectionId": "required", "command": "required", "workspaceId": "optional", "cwd": "optional", "env": "optional", "timeoutMs": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Executes one non-interactive SSH command when policy allows. High-risk commands require confirmation. |
| `unfour.ssh.read_file` | `{ "connectionId": "required", "path": "required", "workspaceId": "optional", "offset": "optional", "limit": "optional", "tailLines": "optional", "timeoutMs": "optional" }` | Reads a capped remote file slice or tail. |
| `unfour.ssh.write_file` | `{ "connectionId": "required", "path": "required", "content": "required", "workspaceId": "optional", "mode": "optional", "timeoutMs": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Writes or appends a remote file when policy allows. Test workspaces and sensitive paths require confirmation. |
| `unfour.ssh.patch_file` | `{ "connectionId": "required", "path": "required", "search": "required", "replace": "required", "workspaceId": "optional", "timeoutMs": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Applies a search/replace patch. Multiple matches, test workspaces, and sensitive paths require confirmation. |
| `unfour.ssh.list_dir` | `{ "connectionId": "required", "path": "required", "workspaceId": "optional", "limit": "optional", "timeoutMs": "optional" }` | Lists one remote directory with size and modified-time metadata. |
| `unfour.ssh.list_tasks` | `{ "workspaceId": "optional" }` | Lists saved SSH task summaries. |
| `unfour.ssh.get_task` | `{ "workspaceId": "optional", "taskId": "required" }` | Returns one task, its steps, and local binding with sensitive configuration fields masked. |
| `unfour.ssh.save_task` | `{ "workspaceId": "optional", "taskId": "optional", "name": "required", "description": "optional", "defaultConnectionId": "optional", "steps": "required array" }` | Creates or updates a task. On update, omitted `description` and `defaultConnectionId` keep their current values; pass `null` for `defaultConnectionId` to clear it. Supported step types are `command`, `upload`, and `download`. |
| `unfour.ssh.duplicate_task` | `{ "workspaceId": "optional", "taskId": "required" }` | Duplicates a saved task and its steps. |
| `unfour.ssh.reorder_tasks` | `{ "workspaceId": "optional", "taskIds": "required array" }` | Reorders the exact active task set. |
| `unfour.ssh.delete_task` | `{ "workspaceId": "optional", "taskId": "required", "confirm": "optional", "confirmation_text": "optional" }` | Soft-deletes a task; guarded policy requires confirmation. |
| `unfour.ssh.run_task` | `{ "workspaceId": "optional", "taskId": "required", "connectionId": "optional", "inputs": "optional object", "secretInputNames": "optional array", "confirm": "optional", "confirmation_text": "optional" }` | Starts a task run. Guarded policy requires confirmation; production/read-only policy blocks execution. |
| `unfour.ssh.cancel_task_run` | `{ "workspaceId": "optional", "runId": "required" }` | Cancels an active task run when execution policy allows. |
| `unfour.ssh.list_task_runs` | `{ "workspaceId": "optional", "taskId": "required" }` | Lists task run summaries without local log paths. |
| `unfour.ssh.read_task_run_log` | `{ "workspaceId": "optional", "runId": "required" }` | Reads a redacted task log capped at 128 KiB characters. |
| `unfour.ssh.clear_task_runs` | `{ "workspaceId": "optional", "taskId": "optional", "confirm": "optional", "confirmation_text": "optional" }` | Deletes task run records and local logs for one task or the workspace; guarded policy requires confirmation. |

## Workspace Variable Tools

Workspace-global variables are distinct from variables attached to an API
environment. All reads and mutation results mask values when `isSecret=true`
or the key matches the shared sensitive-key policy. The replace operation uses
the same exact-set semantics as the desktop command: variables omitted from the
submitted array are soft-deleted. For `update_variable`, and for replace items
that include an existing `id`, omitted optional fields such as `isSecret`
keep their current values instead of resetting to create defaults.

## API Client Tools

API tools inspect saved requests, history, collections, and environments through
the command bus. Write-capable API tools create, update, or delete saved
request metadata only when the workspace policy allows it.

Important limits:

- `unfour.api.send_request` can send either a saved `requestId` or an ad-hoc
  `method` plus `url`. With `requestId`, MCP authorizes and sends one
  snapshot of the saved request, including its workspace, method and scripts.
  Only `timeoutMs` and `environmentId` override replay settings. An explicit
  `workspaceId` must match the saved request's workspace.
- Saved and ad-hoc requests both use the command bus so history, masking, and
  credential handling stay in one path.
- `environmentId` selects the environment only for that call. URL, headers,
  query, body, authentication, pre-request scripts, post-response scripts, and
  `pm.environment` all use that same environment. The workspace active
  environment is never changed, and a missing/deleted/cross-workspace override
  returns an error instead of falling back.
- Saved request replay executes the saved pre-request and post-response scripts
  through the same versioned command-bus script path used by Desktop Send.
  Because scripts can mutate environment state, scripted saved requests are
  classified as writes even when their HTTP method is read-only.
- Omitted or null `timeoutMs` uses a 60,000 ms HTTP timeout. `timeoutMs: 0`
  disables the HTTP timeout; positive values are passed through to the HTTP
  layer. All MCP calls remain subject to the independent 120-second MCP safety
  deadline. See [cancellation and long calls](overview.md#cancellation-and-long-calls).
- Without `environmentId`, variables and scripts use the workspace active
  environment as before.
- Delete operations require the confirmation handshake.
- Sensitive request and response fields are masked before returning to the MCP
  client.

Example `send_request` result:

```json
{
  "ok": true,
  "status": 200,
  "statusText": "OK",
  "durationMs": 123,
  "headers": [
    { "name": "Content-Type", "value": "application/json" }
  ],
  "bodyPreview": "{\"ok\":true}",
  "bodyType": "json",
  "sizeBytes": 1024,
  "truncated": false,
  "source": "command-bus"
}
```

Example confirmation-required result:

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\"error\":{\"code\":\"CONFIRMATION_REQUIRED\",\"message\":\"This MCP tool call requires confirmation.\"},\"reason\":\"This MCP tool call requires confirmation.\",\"confirmation_text\":\"API_DELETE_REQUEST:1a2b3c4d\",\"confirmation_hint\":\"Re-run with confirm=true and the exact confirmation_text.\",\"requires_confirmation\":true}"
    }
  ],
  "_meta": {
    "tool": "unfour.api.delete_request",
    "environment": "test",
    "riskLevel": "high",
    "durationMs": 4
  },
  "isError": true
}
```

Successful tool results return the business value as `structuredContent`. That
object must match the tool `outputSchema`. Unfour call metadata such as
`environment`, `riskLevel`, and `durationMs` is returned in `_meta`, not in
`structuredContent`.

## Database Tools

Database tools operate on saved connection records. `unfour.db.create_connection`
creates those records through the command bus; it accepts structured connection
fields rather than ad-hoc connection strings, and it never returns passwords or
credential references. When `password` is provided, the command bus stores it in
the OS credential store and persists only a credential reference.

Most database tools require saved `connectionId` values. Ad-hoc connection
strings are not accepted.

Database execution failures keep the fixed safe `error.message`. When the
driver provides them, `error.details.sqlState` and
`error.details.databaseMessage` carry the SQLSTATE and server message.
Missing values are null. Passwords, tokens, secrets, and full DSNs are not
included. A tool result with `isError: true` is logged as `status=error`.

Connection updates are partial metadata updates, not upserts: missing, deleted
or cross-workspace IDs fail. Neither database nor SSH update accepts raw secrets
or credential references; existing credentials remain attached. Use Desktop for
credential rotation. Deletes preserve the existing policy distinction:
guarded requires confirmation, full_access does not, and read_only/disabled deny.
Changing the connection revision invalidates a previously returned confirmation.

Database history is capped at 200 entries. SQL literals and quoted tokens are
replaced with `?`; statements containing comments, dollar quoting or sensitive
markers are withheld entirely. SQL text is capped at 4096 characters and
`sqlRedacted` identifies masking or truncation. Only `hasError` is returned for
errors, since database error messages can echo literal values and connection
strings. This is an intentionally conservative diagnostic projection of the
existing Desktop history, not a new history recorder.

`unfour.db.query_readonly` and `unfour.db.explain` allow one statement only
when the database engine can prove it is read-only. `SELECT`, `WITH`, `SHOW`,
`DESCRIBE`, `DESC`, `EXPLAIN`, and known inspection `PRAGMA` forms qualify only
when they do not wrap a write. `SELECT INTO`, `INTO OUTFILE` / `DUMPFILE`,
assignment `PRAGMA`, data-modifying CTEs, and `EXPLAIN` of a write are rejected.
Comments do not change that classification. A statement that is not proven
read-only in every supported dialect is proven only for the saved connection's
driver; if that driver cannot be resolved, it is treated as a write.

Those two tools always execute on the same physical connection under a
database-enforced read-only constraint. `unfour.db.execute` does the same when
the resolved workspace policy is read-only, including explicit `read_only` and
`auto` on production or an unknown environment. A saved connection with
`read_only: false` does not bypass it. PostgreSQL and openGauss run
`BEGIN READ ONLY` and continue only when `transaction_read_only` is `on`. MySQL
runs `START TRANSACTION READ ONLY` and requires the server to accept it.
The session default `@@transaction_read_only` can remain off during this
transaction. SQLite sets `PRAGMA query_only` and continues
only when that pragma reads back as on. If the constraint cannot be started or
verified, the statement is not sent.

The constraint blocks ordinary writes and sequence changes such as PostgreSQL
`SELECT nextval(...)`. It does not block every effect outside that transaction:
temporary-table writes the server still allows, file or network functions,
`dblink` or foreign-data writes that use another credential, and openGauss
autonomous transactions. Use a database account that itself cannot write when
those effects matter. Multi-statement scripts are unchanged and are not this
MCP path.

`unfour.db.execute` accepts one SQL statement. In dev it can run ordinary
mutations. In test it is guarded by policy and confirmation for high-risk
statements. In prod it is blocked by read-only policy. Proven reads are not
sent with a mutation confirmation. Dev, test, guarded, and full-access
execution does not wrap statements in a read-only transaction, so ordinary
writes and `SELECT nextval(...)` keep their existing behavior. These statements
require confirmation before execution:

- `DELETE` without `WHERE`
- `UPDATE` without `WHERE`
- `DROP`, `TRUNCATE`, or `ALTER`
- wrapped writes, `SELECT INTO`, assignment `PRAGMA`, and other statements that are not proven reads
- statements whose risk cannot be classified confidently

Set `dryRun=true` to return the detected risk and execution plan without
running the statement. Query results exceeding the response cap are truncated
and marked with `"truncated": true`.

Use `catalog` and `schema` to pass database context where a driver supports it,
and `timeoutMs` to cap execution time. Confirmation can be supplied as either
`confirmationText` or `confirmation_text`; tool responses return
`confirmation_text`.

Example `query_readonly` result:

```json
{
  "ok": true,
  "connectionId": "conn-1",
  "columns": [
    { "name": "id", "dataType": "integer" },
    { "name": "email", "dataType": "varchar" }
  ],
  "rows": [
    [1, "user@example.com"]
  ],
  "rowCount": 1,
  "durationMs": 42,
  "truncated": false,
  "source": "command-bus"
}
```

## SSH Tools

SSH tools use saved SSH connections and the command bus. They are
non-interactive and require an `ssh-native` build for real remote execution.

`unfour.ssh.create_connection` creates saved SSH connection metadata. It accepts
`authKind` values `password`, `private-key`, or `none`; password auth requires
either `secret` or an existing `credentialRef`, and private-key auth requires
`keyPath`. Returned summaries never include secrets, private-key paths, or
credential references.

`unfour.ssh.list_history` reads structured command history already recorded for
the selected workspace. It defaults to the active MCP workspace, always scopes
the query to that workspace, and never returns history from another workspace.
Optional filters are `connectionId`, `query`, `since`, `until`, and `limit`.
The result is a list of commands with connection summary, `executedAt`, and
`cwd` / `exitCode` / `durationMs` when those fields were recorded. It does not
return terminal buffers or full session logs. Persisted redacted rows are
omitted; any remaining command that still matches credential markers is
replaced with `[redacted command]`.

Use history to inspect what the user recently ran, then draft a reusable SSH
Task for confirmation. Do not call `unfour.ssh.save_task` or
`unfour.ssh.run_task` unless the user explicitly asks to save or run the draft.
`unfour.ssh.save_task` already provides a safe write path when that confirmation
happens; this release does not add a separate auto-create tool.

`unfour.ssh.run_diagnostic` is gated by a strict allowlist. The leading word
must be a bare allowlisted utility, such as:

```text
df du free uptime uname hostname whoami id date ps ss netstat ip ifconfig
vmstat iostat mount stat wc ls cat tail head grep systemctl journalctl
docker podman kubectl
```

Shell metacharacters are rejected, so chaining, piping, redirection, wildcard
expansion, command substitution, and subshells are not available.

Additional restrictions:

- `systemctl` is limited to read-only subcommands such as `status`,
  `is-active`, `is-enabled`, `show`, `cat`, `list-units`, and similar reads.
- `journalctl` log-management flags are rejected.
- `docker` and `podman` are limited to read-only subcommands such as `ps`,
  `logs`, `inspect`, `images`, `version`, `info`, `stats`, `top`, `port`, and
  `diff`.
- `kubectl` is limited to read-only subcommands such as `get`, `describe`,
  `logs`, `top`, `version`, `api-resources`, `explain`, and `cluster-info`.

Captured output is line-redacted by the SSH engine. Streams are capped and the
command runs under a timeout.

`unfour.ssh.exec` allows broader one-shot commands in dev and guarded test
workspaces. Prod permits only read-only diagnostic commands. These command
families require confirmation before execution:

- `rm`, `rm -rf`, and other delete commands.
- `kill`, `reboot`, `shutdown`, and related process/power controls.
- service stop/restart commands.
- `docker rm`, `docker compose down`, `podman rm`, and `kubectl delete`.
- `curl ... | sh` or `curl ... | bash`.
- obvious writes to system paths such as `/etc`, `/usr`, or `C:\Windows`.

`unfour.ssh.read_file` returns a capped file slice. `unfour.ssh.write_file`
returns only path, mode, byte count, and command status. `unfour.ssh.patch_file`
performs search/replace without returning full file content; if the search text
matches multiple locations, it returns a confirmation request before replacing
all matches.

File mutations use typed command-bus/SSH-engine operations. `write_file` sends
UTF-8 content through SFTP on a fresh authenticated connection; it does not
require a terminal session, a local staging file, or remote Python. The single
call limit is **4 MiB (4,194,304 UTF-8 bytes)**, including for append/create.
`patch_file` sends path/search/replace through SSH stdin to a fixed Python 3
helper. Its combined search + replace limit is also 4 MiB; target and resulting
files are limited to **16 MiB**. Neither file payload consumes the ordinary
4096-character SSH command budget. Over-limit inline content returns
`SSH_FILE_CONTENT_TOO_LARGE` before remote execution. An oversized patch target
or result returns exit code 4 and `SSH_PATCH_FILE_TOO_LARGE`, with `patched=false`.

Writes accept regular files, rejecting observed symlinks and directories.
Create stages a sibling file and uses SFTP's no-replace rename, so an existing
or concurrently created destination fails. Overwriting an existing file requires
`posix-rename@openssh.com` version 1 and atomically replaces the destination after
all writes, metadata updates, optional server fsync, and close are acknowledged.
Servers without that extension return `SSH_FILE_ATOMIC_REPLACE_UNSUPPORTED`
before any file is opened for mutation. There is no backup-move fallback.
Basic owner/group/mode metadata is preserved when replacing a file; new files
start with mode 0600. Patch preserves UTF-8 bytes
and line endings, stages a sibling file, checks the original metadata again,
and replaces the target only after a complete successful write. Extended
attributes/ACLs and hard-link identity are not preserved by replacement.
Concurrent external changes still require coordination. The atomic rename
request follows [OpenSSH PROTOCOL section 4.3](https://github.com/openssh/openssh-portable/blob/master/PROTOCOL).

Timeout/cancellation can leave an uncertain remote outcome. Inspect the target
before retrying, especially append: it can partially complete and is never
automatically replayed. Before commit, failure leaves the original at its path;
during an uncertain atomic commit, the destination is either the complete old
file or the complete new file. Cancellation cannot retract a request the server
already received. Cleanup only closes handles/removes unique staging files and
never removes or renames the destination. It is best effort on disconnect;
`.unfour-inline-*` or `.unfour-patch-*` siblings may remain. No fallback to
shell-based writes is attempted if SFTP is unavailable. Atomic replacement does
not promise survival of a server/filesystem power failure.
Guarded confirmations bind to content digests, and file activity records contain
metadata/byte counts/status only, never content or stdin payloads.

SSH task metadata operations use the same task service and command-bus methods
as the desktop UI. Task execution is asynchronous and returns a run summary.
Because a saved task can contain multiple remote commands and transfers,
`unfour.ssh.run_task` requires the normal confirmation handshake under guarded
policy. Run summaries omit local log paths, and log reads are capped.

## Sensitive Data Masking

MCP results are consumed by an LLM client, so sensitive values must not leave
the local machine in usable form.

Apply the [shared security model](../architecture/security-model.md#redaction).
Saved request lists and write summaries use safe URLs and names. Detail reads
also project configured API Key targets, JSON, raw and structured forms, and
multipart text before truncation. Text and structured results use the same
safe data. A redaction marker has no recoverable diagnostic shape.

Some fields use partial-mask descriptors for troubleshooting.

```text
[mask kind=jwt scheme=Bearer len=872 fp=a1b2c3]
[mask kind=prefixed:sk len=51 fp=9f8e7d]
```

Masking applies to HTTP headers, URL query parameters, JSON request/response
body fields, activity details, connection summaries, SSH task configuration,
and SSH command history. SSH history additionally omits persisted redacted
rows and replaces any remaining credential-marker commands with
`[redacted command]`.

## Flow V1

These tools save, run, cancel, and query Flows. They do not generate a
troubleshooting playbook. See [Current Non-Goals](overview.md#current-non-goals).

All Flow tools accept optional `workspaceId` (otherwise the active workspace).
The MCP server and Desktop use the same CommandBus/FlowService and local history.
MCP FlowSummary has exactly `id`, `workspaceId`, `name`, and `revision`.
The list query projects metadata only (name from the existing JSON column);
it does not deserialize or return steps/inputs. Use flow.get for the complete
definition. Desktop list/get contracts are unchanged.

| Tool | Additional input | Successful structuredContent |
| --- | --- | --- |
| `unfour.flow.list` | None | `{ "flows": FlowSummary[] }` |
| `unfour.flow.get` | `flowId` | `{ "flow": FlowDefinition }` |
| `unfour.flow.save` | `definition: FlowDefinition` | `{ "flow": FlowDefinition }` |
| `unfour.flow.delete` | `flowId`, `expectedRevision` (positive integer from the loaded definition); optional `confirm`, `confirmation_text` (or `confirmationText`) | `{ "deleted": true, "flowId": string }` |
| `unfour.flow.run` | `flowId`; optional `environmentId`, `inputs` object, `secretInputNames` string array, `confirm`, `confirmation_text` (or `confirmationText`) | `{ "run": FlowRun }` |
| `unfour.flow.cancel_run` | `runId` | `{ "run": FlowRun }` |
| `unfour.flow.list_runs` | `flowId`; optional `limit` (1–100, default 100), `cursor` | `{ "runs": FlowRunSummary[], "nextCursor": string \| null }` |
| `unfour.flow.get_run` | `runId` | `{ "run": FlowRun }` |

Save accepts the existing FlowDefinition unchanged: `id`, `workspaceId`,
`name`, `revision`, `inputs`, `steps`. Use an empty id to create;
updates supply the last returned revision. Stale saves return
`FLOW_REVISION_CONFLICT`; reload before editing again. The nested workspaceId
must match the explicit/active workspace used for policy evaluation. Validation
and inline-secret rejection are performed by the existing FlowService.

Delete removes the saved definition through CommandBus but retains run history.
It is blocked by read-only/disabled policies. Guarded policy requires a
payload-bound confirmation tied to the current revision; a changed revision
requires a new confirmation, and a concurrent change after confirmation
returns `FLOW_REVISION_CONFLICT` without deleting the newer definition.

Run uses the existing FlowRunInput with server-owned `initiator=mcp` and
`confirmEffects`. Omitted inputs default to an empty object; omitted/null
environmentId means workspace-only variables, never the active Desktop
environment. First call returns `CONFIRMATION_REQUIRED` without creating a run.
Repeat the same call with `confirm: true` and the returned confirmation_text.
The fingerprint binds the saved definition/revision and invocation inputs;
confirmation content never echoes raw inputs. Only successful confirmation sets
confirmEffects=true. The adapter passes the confirmed revision to FlowService,
which checks it against the same definition it will execute, before resource
preparation or Run creation. A revision changed before confirmation verification
returns CONFIRMATION_REQUIRED with a fresh token; a change after verification
but before the service reads the definition returns FLOW_CONFIRMATION_STALE,
requiring a new confirmation. Neither creates a Run or executes remote effects.
Once pinned, later edits cannot replace that Run's definition.
Flow requires this consent even under full_access because
it can combine remote side effects. Run returns the initial run snapshot;
use get_run to observe completion. Cancellation is cooperative and cannot undo
completed effects.

Policy is checked before confirmation: auto dev/full_access and test/guarded
permit confirmed execution; auto prod/read_only and disabled block execution.
Explicit policies retain their normal override behavior. All flows are treated
as execution, including flows containing only read/probe/wait nodes. Save is a
local write; delete is destructive; cancel_run is execution;
list/get/list_runs/get_run are local reads.
A supplied confirmation cannot override a policy denial.

Each history page uses at most 100 lightweight summaries with id, flowId,
status, startedAt and finishedAt. Failed runs with error `FLOW_OUTCOME_UNCERTAIN`
also include `outcomeUncertain: true`. The query reads summary columns. Results are ordered
by startedAt descending, then id descending. Pass `nextCursor` as the next
request's `cursor` until it is null; cursors are run IDs scoped to the selected
workspace and Flow. Newer runs inserted between page requests do not shift
older pages. get_run loads the full redacted snapshot, including definition,
context, resources and step attempts. Human and MCP runs appear in the same
history. Schema/manual secret
inputs and sensitive headers retain Flow's existing redaction. Successful
content text equals structuredContent and matches outputSchema; confirmation,
policy and execution errors omit success structuredContent.

Keep the MCP process alive while runs execute. Existing concurrent-edit and
process interruption limits are documented in [Flow architecture](../architecture/flow-v1.md).
No scheduler, webhook, subflow or new Canvas/persistence model is introduced.
