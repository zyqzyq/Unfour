# SSH, temporary bastion sessions and file transfer

Use a disposable workspace and a synthetic target. Follow the [transport ownership](../../architecture/ssh-transport-boundary.md), [temporary launch and PTY contract](../../architecture/bastion-launch-contract.md) and [network routing contract](../../architecture/shared-ssh-tunnels.md) when choosing which path to exercise.

| Boundary | Regression to exercise | Observation to keep |
| --- | --- | --- |
| External launch | Exercise a cold start, a running instance and an unopened workspace using synthetic Xshell or SecureCRT arguments. Claim the request in the intended workspace, then close it. | One request is consumed once. Verify host-key mismatch rejection and absence of ticket, endpoint credentials or temporary target in persistence, logs and Cloud Sync. |
| Capability probes | Check PTY, native exec with exit status, concurrent channels, direct TCP forwarding and SFTP separately on the authorized session. Scope TCP to an approved destination and SFTP to its synthetic file. | Record a result per capability, including whether SFTP cleanup was confirmed. A working shell establishes only the interactive channel. |
| Reusing a logged-in terminal | At an idle, confirmed target shell run a command-only Task. Check delayed or split markers, cancellation before READY, unconfirmed input, nonzero exit, loss after dispatch and normal completion. | Task and terminal curl have exclusive use of the PTY. Payload waits for the associated handshake. A missing restore marker leaves input locked until a new login. A missing exit result can leave the remote outcome unknown. |
| API over terminal curl | Compare a synthetic JSON POST on curl 7.29.0 and a modern curl. Include leading `@`, an empty response, HTTP 400 and an ordinary JSON response. Follow the request with a harmless prompt check. | Verify the received bytes. A leading `@` needs literal-data support or refusal before send. Check numeric timing fields and distinguish transfer, curl execution and restore. Keep request secrets out of arguments, diagnostics and history. |
| Ordinary Tasks and reruns | Run a saved Task, recall its inputs from the editor and history, edit a variable or task revision after preparing, and switch workspaces during a delayed log read. | Rerun requires confirmation against the current task and inputs, starts a new run and retains the prior log. Secret sources stay masked. Stale completions cannot repopulate a cleared or different workspace's history. |
| Task and interactive SFTP publication | Delay an upload write acknowledgement, close, target inspection or first rename. Cancel a download while local replacement is queued after flush. Check existing destination bytes and staging files. | Cancellation observed before the first remote rename or local persist preserves the original. Once publication starts, keep the actual result. A lost rename acknowledgement leaves the backup intact with an uncertain outcome. Failed cleanup of a cancelled Task upload also reports uncertainty. |
| Tunnels and session teardown | Compare saved and temporary routes, deny forwarding, change target host key, close the parent session during a transfer and inspect resources after cancellation. | Keep route failures visible. No direct fallback, second login or replay. Saved SSH target authentication and identity remain independent of the jump host. |
| ZMODEM upload | On saved and temporary sessions exercise both receiver-initiated and drop/picker entry, protected existing files, zero-byte and binary files, fragmented frames and cancellation. | Compare bytes at the receiver. The terminal becomes writable after finish or recovery. Run a harmless command over the original channel. SFTP exercises a different subsystem. |

## Local checks

```sh
node --test scripts/bastion/launch-shape.test.mjs
cargo test --locked -p unfour-command-bus --features ssh-native --test ssh_tunnel_native
cargo test --locked -p unfour-ssh-engine --features ssh-native --lib publication_respects_cancel
pnpm exec vitest run packages/ssh-terminal/src
```

Set `UNFOUR_TEST_RZ` to the absolute path of a local lrzsz receiver before running the [interoperability fixture](../../../crates/unfour-command-bus/src/temporary_ssh_commands/tests/zmodem.rs).

```sh
cargo test --locked -p unfour-command-bus --features ssh-native --lib zmodem_real_rz -- --ignored
```

The [shell/PTY checks](../../../scripts/bastion/) exercise protocol framing and terminal restoration. The [curl compatibility record](../../archive/testing/bastion-curl-729-compatibility-2026-11-17.md) identifies the original 7.29.0 binary comparisons. The [ZMODEM report](../../archive/testing/ssh-zmodem-upload.md) distinguishes a real receiver on loopback from Explorer drag-and-drop into a packaged WebView and a customer bastion's binary transparency.

## On-site evidence

Use the [field observation procedure](../../archive/testing/bastion-field-observation.md) for a single approved launch and the [offline handoff matrix](../../archive/testing/bastion-offline-handoff.md#现场记录模板) for its result fields. Record package SHA-256, client versions, target alias, session state, capability, observed outcome and remaining uncertainty. Keep raw command lines and tickets on site. Bring back only synthetic argument shapes and redacted observations. Recheck helper lifetime, expiry, VDI idle/disconnect behavior and independent file transfer on the site under test. Record version-specific results in the [release record](../release-verification.md).
