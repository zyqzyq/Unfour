# Connect Codex, Cursor, or DeepSeek Harness to Unfour MCP

This guide is for users of an installed Unfour release. It does not require a
Rust or Cargo development build.

## Preferred: one-click configuration

1. Open the Unfour desktop app once. This creates the local database at
   `~/.unfour/unfour.sqlite`.
2. Open `Settings → MCP`.
3. Use `Configure Codex` or `Configure Cursor`, or select your profile under
   `DeepSeek Harness (DSH)` and configure it.
4. After configuration completes, restart the corresponding client.

The Settings page detects the runtime command for the installed build and shows
the configuration status for each client. Microsoft Store/MSIX installs use the
stable `unfour-mcp.exe` execution alias; Standard installs use the absolute path
to the installed sidecar. The one-click actions preserve the existing client
configuration according to the client's integration and report success or an
error in the Settings page. They write the client entry only. They do not start
a troubleshooting run or change workspace policy.

After restarting your configured client, use `Settings → MCP → Example Prompt`
and `Copy example prompt`, then paste it into that client and describe your
issue. Copying only places text on the clipboard; it does not launch a client,
call tools, send network requests, or change the workspace or MCP policy.

`unfour-mcp` itself takes no CLI arguments. Codex should keep `args = []`. On
Windows, Cursor still launches stdio MCP servers through `cmd.exe`, so a
command path that contains spaces must be wrapped as `cmd.exe /c` with the
absolute path as a single argument; one-click Cursor configuration writes that
wrapper automatically. Do not invent a CLI install command or use a development
`target/debug` path for an installed release. Do not replace the MSIX alias
with a path under `C:\Program Files\WindowsApps`; that directory is versioned
and changes during installation and Store upgrades.

### DeepSeek Harness profiles

One-click DSH setup is available starting with Unfour v0.17.0.
Unfour supports the MCP client bundled with `@deepseek-ai/dsh@0.2.2-rc.5`.
It looks for initialized profiles in `$DSH_HOME/profiles`, defaulting to
`~/.dsh/profiles`. A Desktop installation can be detected even when the
`dsh` command is unavailable in your terminal. If you use a custom
`DSH_HOME`, make sure the Unfour process sees that environment variable.

With one profile, Settings shows its name. With several, choose the one you
use, for example `desktop`, `web`, or a custom profile. If none appear, start
DSH once and refresh Settings. **Copy configuration** also gives you the YAML
for manual setup.

Configuration creates or extends `profiles/<name>/cordis.patch.yml`.
When updating an existing patch, Unfour saves its prior contents in
`cordis.patch.yml.bak`. Applying the same configuration again leaves the file
alone. If Settings reports a conflict, check the existing entry with ID
`unfour-mcp` or server name `unfour` at the reported path. For YAML errors,
review the indicated line and column when available. DSH expressions can use
the `!!js` scalar tag. If another process edited the patch, refresh before
retrying.

**Configured** means the effective configuration provides the installed
Unfour stdio command for server `unfour`. Settings shows whether it comes
from a client or the MCP Manager and identifies the profile or global patch.
An existing matching registration in either layer satisfies one-click setup.

DSH applies the profile patch first, then `$DSH_HOME/cordis.patch.yml`.
An ID-targeted override needs a plugin entry that already exists at that
point, including the built-in `mcp-manager` mount. If the override specifies a
non-empty plugin name, it must match the target. An unmatched override
alone creates no registration. A later Manager `config` replaces its entire
server map. A global disable or conflicting command that would defeat the
new profile entry is reported before writing. Disabling `unfour-mcp` can
still leave an independently registered Manager or client effective.

Review the reported path for duplicate registrations, incompatible Manager
settings or a disabled entry. One-click setup writes only the selected profile
patch and its backup when needed. Restart that profile's DSH host, wait for
tool discovery and run `unfour.system.health` to verify the connection.

## Manual / Advanced configuration

Use this fallback when one-click configuration is unavailable or when you need
to review and edit the client files yourself:

1. Open `Settings → MCP` and use `Copy command`.
2. Replace `PASTE_COMMAND_FROM_SETTINGS_MCP` in the configuration below with
   that command. For Windows absolute paths, preserve the escaping required by
   TOML or JSON.
3. Save the configuration and restart the configured client.

### Codex

Add this entry to the Codex TOML configuration:

```toml
[mcp_servers.unfour]
command = "PASTE_COMMAND_FROM_SETTINGS_MCP"
args = []
```

For a Microsoft Store/MSIX install, the command value is the stable alias:

```toml
[mcp_servers.unfour]
command = "unfour-mcp.exe"
args = []
```

### Cursor

Add this server to `.cursor/mcp.json` in a project or `~/.cursor/mcp.json` for
your user configuration:

```json
{
  "mcpServers": {
    "unfour": {
      "command": "PASTE_COMMAND_FROM_SETTINGS_MCP",
      "args": []
    }
  }
}
```

If the pasted Windows command contains spaces (for example
`D:\Program Files\Unfour\unfour-mcp.exe`), wrap it so Cursor does not split the
path:

```json
{
  "mcpServers": {
    "unfour": {
      "command": "cmd.exe",
      "args": ["/c", "D:\\Program Files\\Unfour\\unfour-mcp.exe"]
    }
  }
}
```

For a Microsoft Store/MSIX install, use `"unfour-mcp.exe"` as the `command`
value. Do not use the versioned physical path under `WindowsApps`.

### DeepSeek Harness

If Settings hasn't detected a profile yet, use **Copy configuration** to get
the patch with your detected command. The example below uses the Microsoft
Store/MSIX alias. For a Standard install, substitute the command shown under
**Advanced**.

```yaml
- insert:
    - id: unfour-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: unfour
        transport: stdio
        command: 'unfour-mcp.exe'
        args: []
```

For Standard on Windows, the complete sidecar path goes in one scalar, for
example `command: 'D:\Program Files\Unfour\unfour-mcp.exe'`, with `args: []`.
Add the entry to the selected profile's patch sequence. For a fresh profile,
replace the empty `[]` sequence with the example. To try a standalone
patch before saving it to a profile, run `dsh web --patch "<patch-file>"`.
See the [DSH example for this version](https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/docs/user/guide/mcp-memory.md#L84-L101).

Do not set `UNFOUR_MCP_STORAGE_MODE=ephemeral` for daily use. That mode is for
registry validation and isolated tests; see
[Ephemeral registry mode](overview.md#ephemeral-registry-mode).

Capability boundaries, the default prod read-only mapping, confirmation, and
the limit that MCP does not generate a troubleshooting playbook are defined in
[MCP Overview](overview.md). Tool arguments are in [MCP Tools](tools.md).
Day-to-day use of the connected client is in the
[user guide](../user/USER_GUIDE.md#connect-codex-or-cursor-mcp).
