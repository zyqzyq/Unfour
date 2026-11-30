use super::super::zmodem_wire::{Action, Event, FileInfo, Position, Sender};
use super::pty::{Pty, Writer};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt, BufReader};
use tokio::time::{timeout, Instant};
use tokio_util::sync::CancellationToken;

type Result<T> = std::result::Result<T, &'static str>;
const IO_TIMEOUT: Duration = Duration::from_secs(10);

struct Source {
    file: BufReader<File>,
    position: u64,
    name: String,
    size: u32,
}

async fn open_files(paths: Vec<String>) -> Result<Vec<Source>> {
    let mut files = Vec::with_capacity(paths.len());
    for path in paths {
        let path = Path::new(&path);
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .filter(|name| {
                !name.is_empty()
                    && name.len() <= 255
                    && !name.contains(['\\', '/'])
                    && !name.chars().any(char::is_control)
            })
            .ok_or("SSH_ZMODEM_INVALID_FILES")?
            .to_owned();
        if !path.is_absolute() || !tokio::fs::metadata(path).await.is_ok_and(|m| m.is_file()) {
            return Err("SSH_ZMODEM_INVALID_FILES");
        }
        let file = File::open(path)
            .await
            .map_err(|_| "SSH_ZMODEM_FILE_READ_FAILED")?;
        let meta = file
            .metadata()
            .await
            .map_err(|_| "SSH_ZMODEM_FILE_READ_FAILED")?;
        if !meta.is_file() {
            return Err("SSH_ZMODEM_INVALID_FILES");
        }
        files.push(Source {
            file: BufReader::with_capacity(64 * 1024, file),
            position: 0,
            name,
            size: meta
                .len()
                .try_into()
                .map_err(|_| "SSH_ZMODEM_FILE_TOO_LARGE")?,
        });
    }
    Ok(files)
}

pub(super) async fn upload(
    pty: Arc<Pty>,
    writer: Writer,
    paths: Vec<String>,
    initiate: bool,
    cancel: CancellationToken,
) {
    let mut command_sent = false;
    let mut protocol = false;
    let work = async {
        let mut files = timeout(IO_TIMEOUT, open_files(paths))
            .await
            .map_err(|_| "SSH_ZMODEM_FILE_READ_FAILED")??;
        let launch = {
            let mut s = pty.lock();
            s.info.total_bytes = files.iter().map(|f| u64::from(f.size)).sum();
            if initiate && !s.handshake {
                if !s.prompt.ready() {
                    return Err("SSH_ZMODEM_NOT_AT_PROMPT");
                }
                s.prompt.input(b"rz\r");
                true
            } else {
                false
            }
        };
        if launch {
            command_sent = true;
            send(&writer, b"rz\r").await?;
        }
        timeout(IO_TIMEOUT, async {
            loop {
                {
                    let mut s = pty.lock();
                    if s.handshake && !s.cancel.is_cancelled() {
                        s.info.status = "transferring".into();
                        return Ok(());
                    }
                    if s.prompt.ready() {
                        return Err("SSH_ZMODEM_HANDSHAKE_MISSING");
                    }
                }
                pty.incoming.notified().await;
            }
        })
        .await
        .map_err(|_| "SSH_ZMODEM_HANDSHAKE_TIMEOUT")??;
        protocol = true;
        pump(&pty, &writer, &mut files).await
    };
    let result = tokio::select! {
        biased;
        _ = pty.closed.cancelled() => return,
        _ = cancel.cancelled() => Err("SSH_ZMODEM_CANCELLED"),
        result = work => result,
    };
    match result {
        Ok(mut tail) => {
            let mut s = pty.lock();
            tail.append(&mut s.wire);
            s.prompt.observe(&tail);
            s.visible.extend(tail);
            s.finish("completed", None);
            pty.display.notify_one();
        }
        Err(code) => {
            // A manually accepted offer may already own a remote receiver
            // while the local files are being validated.
            let peer_waiting = {
                let mut s = pty.lock();
                if s.handshake {
                    s.info.status = "transferring".into();
                }
                s.handshake
            };
            let recovered = if protocol || peer_waiting {
                recover(&pty, &writer, code != "SSH_ZMODEM_REMOTE_CANCELLED").await
            } else if command_sent && !pty.lock().prompt.ready() && code == "SSH_ZMODEM_CANCELLED" {
                interrupt_launch(&pty, &writer).await
            } else if command_sent && !pty.lock().prompt.ready() {
                // No receiver header was seen. Re-enable only interrupt until
                // the remote returns to a recognizable prompt.
                false
            } else {
                true
            };
            let status = if !recovered {
                "recovery_required"
            } else if matches!(code, "SSH_ZMODEM_CANCELLED" | "SSH_ZMODEM_REMOTE_CANCELLED") {
                "cancelled"
            } else {
                "failed"
            };
            let mut s = pty.lock();
            if recovered && protocol {
                let tail = std::mem::take(&mut s.wire);
                s.prompt.observe(&tail);
                s.visible.extend(tail);
                pty.display.notify_one();
            }
            s.finish(status, Some(code));
        }
    }
}

async fn interrupt_launch(pty: &Pty, writer: &Writer) -> bool {
    let restore = async {
        send(writer, b"\x03").await.ok()?;
        loop {
            if pty.lock().prompt.ready() {
                return Some(());
            }
            pty.incoming.notified().await;
        }
    };
    tokio::select! {
        _ = pty.closed.cancelled() => false,
        result = timeout(Duration::from_secs(4), restore) => matches!(result, Ok(Some(()))),
    }
}

async fn send(writer: &Writer, bytes: &[u8]) -> Result<()> {
    timeout(IO_TIMEOUT, writer.data_bytes(bytes.to_vec()))
        .await
        .map_err(|_| "SSH_ZMODEM_WRITE_FAILED")?
        .map_err(|_| "SSH_ZMODEM_WRITE_FAILED")
}

fn offer(sender: &mut Sender, pty: &Pty, files: &[Source], index: usize) -> Result<()> {
    if let Some(source) = files.get(index) {
        let mut state = pty.lock();
        state.info.file_name = Some(source.name.clone());
        state.info.file_index = (index + 1) as u32;
        sender.start_file(
            FileInfo::new(source.name.as_bytes(), Some(Position::new(source.size)))
                .with_mode(0o100644),
        )
    } else {
        sender.finish()
    }
    .map_err(|_| "SSH_ZMODEM_PROTOCOL_ERROR")
}

async fn pump(pty: &Pty, writer: &Writer, files: &mut [Source]) -> Result<Vec<u8>> {
    let mut sender = Sender::new().map_err(|_| "SSH_ZMODEM_PROTOCOL_ERROR")?;
    let mut index = 0;
    let mut accepted = 0u64;
    let mut wire = Vec::new();
    let mut cursor = 0;
    let mut wait_started = Instant::now();
    let mut data = Vec::new();
    let mut retry_poll = true;
    offer(&mut sender, pty, files, index)?;
    loop {
        if wait_started.elapsed() >= Duration::from_secs(35) {
            return Err("SSH_ZMODEM_TIMEOUT");
        }
        if pty.lock().overflow {
            return Err("SSH_ZMODEM_BUFFER_LIMIT");
        }
        let idle = match sender.poll() {
            Action::WriteWire(bytes) => {
                let n = bytes.len();
                send(writer, bytes).await?;
                sender.wire_written(n);
                false
            }
            Action::ReadFile { offset, max_len } => {
                let file = files.get_mut(index).ok_or("SSH_ZMODEM_PROTOCOL_ERROR")?;
                let offset = offset.get();
                let n = max_len.min(
                    file.size
                        .checked_sub(offset)
                        .ok_or("SSH_ZMODEM_PROTOCOL_ERROR")? as usize,
                );
                if n == 0 {
                    return Err("SSH_ZMODEM_FILE_READ_FAILED");
                }
                data.resize(n, 0);
                timeout(IO_TIMEOUT, async {
                    if file.position != u64::from(offset) {
                        file.file
                            .seek(std::io::SeekFrom::Start(u64::from(offset)))
                            .await?;
                    }
                    file.file.read_exact(&mut data).await
                })
                .await
                .map_err(|_| "SSH_ZMODEM_FILE_READ_FAILED")?
                .map_err(|_| "SSH_ZMODEM_FILE_READ_FAILED")?;
                file.position = u64::from(offset) + n as u64;
                sender
                    .submit_file(&data)
                    .map_err(|_| "SSH_ZMODEM_PROTOCOL_ERROR")?;
                let mut state = pty.lock();
                if accepted + file.position > state.info.transferred_bytes {
                    state.info.transferred_bytes = accepted + file.position;
                    wait_started = Instant::now();
                }
                false
            }
            Action::Event(e @ (Event::FileCompleted | Event::FileSkipped)) => {
                if e == Event::FileSkipped {
                    pty.lock().info.skipped_files += 1;
                } else {
                    accepted +=
                        u64::from(files.get(index).ok_or("SSH_ZMODEM_PROTOCOL_ERROR")?.size);
                }
                pty.lock().info.transferred_bytes = accepted;
                index += 1;
                wait_started = Instant::now();
                offer(&mut sender, pty, files, index)?;
                false
            }
            Action::Event(Event::SessionCompleted) => return Ok(wire.split_off(cursor)),
            Action::Event(Event::Aborted) => {
                // Preserve prompt bytes already following the remote cancellation.
                let mut state = pty.lock();
                let mut tail = wire.split_off(cursor);
                tail.append(&mut state.wire);
                state.wire = tail;
                return Err("SSH_ZMODEM_REMOTE_CANCELLED");
            }
            Action::Idle => true,
        };
        if cursor == wire.len() {
            wire = std::mem::take(&mut pty.lock().wire);
            cursor = 0;
        }
        if cursor < wire.len() {
            let n = sender
                .submit_wire(&wire[cursor..])
                .map_err(|_| "SSH_ZMODEM_PROTOCOL_ERROR")?;
            cursor += n;
            if n > 0 {
                retry_poll = true;
                continue;
            }
            if retry_poll {
                retry_poll = false;
                continue;
            }
        }
        if !idle {
            retry_poll = true;
            continue;
        }
        if timeout(IO_TIMEOUT, pty.incoming.notified()).await.is_err() {
            sender.timeout().map_err(|_| "SSH_ZMODEM_TIMEOUT")?;
        }
    }
}

async fn recover(pty: &Pty, writer: &Writer, abort: bool) -> bool {
    // Abort on the same writer, then wait for an ordinary shell prompt before
    // accepting keystrokes. Only display the recovered prompt, never wire data.
    let restore = async {
        if abort {
            let mut sender = Sender::new().ok()?;
            sender.abort();
            if let Action::WriteWire(bytes) = sender.poll() {
                send(writer, bytes).await.ok()?;
            }
        }
        let mut prompt = super::prompt::Prompt::default();
        loop {
            {
                let mut s = pty.lock();
                prompt.observe(&std::mem::take(&mut s.wire));
                if let Some(line) = prompt.shell_line() {
                    s.visible.extend_from_slice(b"\r\n");
                    s.visible.extend_from_slice(line);
                    s.prompt = prompt;
                    pty.display.notify_one();
                    return Some(());
                }
            }
            pty.incoming.notified().await;
        }
    };
    tokio::select! {
        _ = pty.closed.cancelled() => false,
        result = timeout(Duration::from_secs(4), restore) => matches!(result, Ok(Some(()))),
    }
}
