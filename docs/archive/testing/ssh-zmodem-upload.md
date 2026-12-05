# SSH terminal upload verification

> Archived 2026-12-05. Completed investigation. Current reference: [SSH and bastion regression baseline](../../testing/integration/ssh-and-bastion.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/ssh-zmodem-upload.md).

## Interoperability

The native command-bus test starts an in-memory workspace and a local russh
peer. The peer runs an independent GNU lrzsz receiver in a disposable
directory. It accepts the fixed fixture commands `rz` and `pwd`. The same test
covers saved SSH and temporary bastion-style sessions, each with both upload
entry points.

On Windows, GNU lrzsz 0.12.21rc received a 131,073-byte file containing all
byte values and an empty file with a Chinese name and a space. The test
compared the files byte for byte, checked the skip count and existing content
with receiver protection enabled, and issued `pwd` over the original channel.
It also cancelled a 32 MiB transfer and checked that the terminal became
writable again. The receiver requested control-byte escaping, and the fixture
fragmented its replies into seven-byte SSH messages.

A separate loopback test sends a 600 KiB login banner and splits the receiver
header across the SSH shell acknowledgement. It checks that the session stays
connected, retains at most 512 KiB of visible banner text and detects the offer
without sending any terminal input. Sender tests also repeat the last file
acknowledgement and verify that the terminal remains reserved until the peer
sends its finish frame.

To run the interoperability test, set `UNFOUR_TEST_RZ` to the absolute path
of an installed lrzsz receiver and use the following command.

```sh
cargo test --locked -p unfour-command-bus --features ssh-native --lib zmodem_real_rz -- --ignored
```

## Desktop interaction

The SSH frontend tests cover the native drop coordinates, inactive and
read-only panes, stale picker results, keyboard ownership, progress and
cancellation. They also cover shell prompts split across output events and
prompts batched with an earlier password challenge. A Chromium check rendered
the terminal at 150% scaling with simulated Tauri events. A drop inside the
pane dispatched one upload command.
The pane displayed the filename, batch position and byte progress, and
cancellation cleared the progress indicator. A read-only pane showed guidance.

Explorer dragging into a packaged WebView2 window and binary transparency
through a customer bastion still need field verification. The loopback test
uses a simulated shell and a real receiver process.
