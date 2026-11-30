use super::prompt::Prompt;
use super::*;
use crate::ssh::zmodem_wire::Detector;
use std::time::Duration;
use tokio::sync::{Mutex as AsyncMutex, Notify};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

#[cfg(test)]
mod tests;

pub(super) type Writer = Arc<russh::ChannelWriteHalf<russh::client::Msg>>;
const MAX_WIRE: usize = 128 * 1024;

pub(in crate::ssh) struct Pty {
    pub(super) state: Mutex<State>,
    gate: Arc<AsyncMutex<()>>,
    pub(super) incoming: Notify,
    pub(super) display: Notify,
    pub(super) closed: CancellationToken,
}

pub(super) struct State {
    pub info: SshZmodemTransfer,
    pub prompt: Prompt,
    detector: Detector,
    pub wire: Vec<u8>,
    pub handshake: bool,
    pub overflow: bool,
    pub cancel: CancellationToken,
    pub visible: Vec<u8>,
    dismiss_repeats: bool,
    partial_deadline: Option<Instant>,
    offer_deadline: Option<Instant>,
    epoch: u64,
    trailer: u8,
}

impl State {
    pub fn busy(&self) -> bool {
        self.dismiss_repeats
            || matches!(
                self.info.status.as_str(),
                "offered" | "starting" | "transferring" | "recovery_required"
            )
    }
    fn reset(&mut self, status: &str) {
        self.info.status = status.into();
        self.info.transfer_id = Uuid::new_v4().to_string();
        self.info.file_name = None;
        self.info.file_count = 0;
        self.info.file_index = 0;
        self.info.skipped_files = 0;
        self.info.total_bytes = 0;
        self.info.transferred_bytes = 0;
        self.info.error_code = None;
        self.handshake = false;
        self.overflow = false;
        self.cancel = CancellationToken::new();
        self.epoch = self.epoch.wrapping_add(1);
        self.wire.clear();
    }
    fn snapshot(&self, workspace: &str, session: &str, writable: bool) -> SshZmodemTransfer {
        let mut snapshot = self.info.clone();
        snapshot.workspace_id = workspace.into();
        snapshot.session_id = session.into();
        snapshot.can_drop =
            writable && (snapshot.status == "offered" || (!self.busy() && self.prompt.ready()));
        snapshot
    }
    fn stash_wire(&mut self, data: &[u8]) {
        if self.wire.len() + data.len() <= MAX_WIRE {
            self.wire.extend_from_slice(data);
        } else {
            self.overflow = true;
        }
    }
    pub fn finish(&mut self, status: &str, code: Option<&str>) {
        self.epoch = self.epoch.wrapping_add(1);
        self.info.status = status.into();
        self.info.error_code = code.map(str::to_owned);
        self.handshake = false;
        self.wire.clear();
        self.offer_deadline = None;
    }
    fn dismiss(&mut self) {
        self.dismiss_repeats = true;
        self.finish("recovery_required", Some("SSH_ZMODEM_OFFER_DISMISSED"));
    }
}

impl Default for Pty {
    fn default() -> Self {
        Self {
            state: Mutex::new(State {
                info: SshZmodemTransfer {
                    generation: Uuid::new_v4().to_string(),
                    transfer_id: String::new(),
                    session_id: String::new(),
                    workspace_id: String::new(),
                    status: "idle".into(),
                    file_name: None,
                    file_index: 0,
                    file_count: 0,
                    skipped_files: 0,
                    can_drop: false,
                    total_bytes: 0,
                    transferred_bytes: 0,
                    error_code: None,
                },
                prompt: Default::default(),
                detector: Default::default(),
                wire: Vec::new(),
                visible: Vec::new(),
                cancel: CancellationToken::new(),
                handshake: false,
                dismiss_repeats: false,
                overflow: false,
                partial_deadline: None,
                offer_deadline: None,
                epoch: 0,
                trailer: 0,
            }),
            incoming: Notify::new(),
            display: Notify::new(),
            closed: CancellationToken::new(),
            gate: Default::default(),
        }
    }
}

impl Pty {
    pub(in crate::ssh) fn offered(&self) -> bool {
        self.lock().info.status == "offered"
    }
    pub(super) fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub(in crate::ssh) fn busy(&self) -> bool {
        self.lock().busy()
    }
    pub(in crate::ssh) fn invalidate_prompt(&self) {
        self.lock().prompt.invalidate();
    }
    pub(super) fn snapshot(&self, ws: &str, id: &str, writable: bool) -> SshZmodemTransfer {
        self.lock()
            .snapshot(ws, id, writable && !self.closed.is_cancelled())
    }
    pub(in crate::ssh) async fn write_input(
        &self,
        writer: &Writer,
        bytes: Vec<u8>,
    ) -> AppResult<()> {
        let epoch = self.input_epoch(bytes == [3])?;
        let _guard = self.claim_input_at(&bytes, epoch).await?;
        writer
            .data_bytes(bytes)
            .await
            .map_err(|e| AppError::Config(format!("failed to write to ssh channel: {}", e)))
    }
    pub(in crate::ssh) fn input_epoch(&self, interrupt: bool) -> AppResult<u64> {
        let state = self.lock();
        if state.busy()
            && !(interrupt && matches!(state.info.status.as_str(), "recovery_required" | "offered"))
        {
            return Err(error("SSH_ZMODEM_BUSY"));
        }
        Ok(state.epoch)
    }
    pub(in crate::ssh) async fn claim_input_at(
        &self,
        bytes: &[u8],
        epoch: u64,
    ) -> AppResult<tokio::sync::OwnedMutexGuard<()>> {
        let interrupt = bytes == [3];
        let guard = self.gate.clone().lock_owned().await;
        {
            let mut state = self.lock();
            if self.closed.is_cancelled() || state.epoch != epoch {
                return Err(error("SSH_ZMODEM_BUSY"));
            }
            if state.busy() {
                match (interrupt, state.info.status.as_str()) {
                    (true, _) if state.dismiss_repeats => {}
                    (true, "offered") => {
                        state.dismiss();
                    }
                    (true, "recovery_required") => {}
                    _ => return Err(error("SSH_ZMODEM_BUSY")),
                }
            }
            state.prompt.input(bytes);
        }
        Ok(guard)
    }
    pub(in crate::ssh) fn close(&self) -> Vec<u8> {
        self.closed.cancel();
        let mut s = self.lock();
        let mut visible = std::mem::take(&mut s.visible);
        visible.extend(s.detector.flush());
        s.finish("failed", Some("SSH_ZMODEM_DISCONNECTED"));
        visible
    }
    pub(in crate::ssh) fn route(&self, bytes: &[u8]) -> Vec<u8> {
        let mut s = self.lock();
        let mut visible = std::mem::take(&mut s.visible);
        if s.info.status == "transferring" && s.handshake {
            s.stash_wire(bytes);
            self.incoming.notify_one();
            return visible;
        }
        if s.info.status == "recovery_required" && !s.dismiss_repeats {
            s.prompt.observe(bytes);
            if let Some(line) = s.prompt.shell_line() {
                visible.extend_from_slice(b"\r\n");
                visible.extend_from_slice(line);
                s.finish("failed", Some("SSH_ZMODEM_INTERRUPTED"));
            }
            return visible;
        }
        // ZHEX headers are followed by CR, LF (sometimes with high bit
        // set), and optional XON. All may be in separate SSH packets.
        let mut rest = bytes;
        while !rest.is_empty() {
            let mut consumed = 0;
            while s.trailer > 0 && consumed < rest.len() {
                let byte = rest[consumed];
                let matches = match s.trailer {
                    1 => byte == b'\r',
                    2 => matches!(byte, b'\n' | 0x8a),
                    _ => byte == 0x11,
                };
                s.trailer = (s.trailer + 1) % 4;
                if matches {
                    consumed += 1;
                }
            }
            rest = &rest[consumed..];
            if rest.is_empty() {
                break;
            }
            const HEX_HEADER_BYTES: usize = 18;
            // Examine at most a header beyond each possible marker. Repeated
            // offers in one large packet must not copy its entire tail per offer.
            let first = if s.detector.has_pending() {
                Some(0)
            } else {
                rest.iter().position(|&byte| byte == b'*')
            };
            let end = first.map_or(rest.len(), |at| (at + HEX_HEADER_BYTES).min(rest.len()));
            let (plain, header) = s.detector.push(&rest[..end]);
            s.partial_deadline = s
                .detector
                .has_pending()
                .then(|| Instant::now() + Duration::from_secs(1));
            if s.partial_deadline.is_some() {
                self.display.notify_one();
            }
            s.prompt.observe(&plain);
            visible.extend_from_slice(&plain);
            if s.handshake && plain.iter().any(|b| !b.is_ascii_whitespace()) {
                // The peer returned to normal output before any file was
                // sent. A chooser opened for this offer must expire.
                if s.info.status == "starting" {
                    s.handshake = false;
                    s.cancel.cancel();
                } else {
                    s.finish("cancelled", None);
                }
            }
            if s.prompt.ready() && !plain.is_empty() {
                if s.dismiss_repeats {
                    s.finish("cancelled", None);
                }
                s.dismiss_repeats = false;
                self.incoming.notify_one();
            }
            let Some(handshake) = header else {
                rest = &rest[end..];
                continue;
            };
            rest = &rest[end - (handshake.len() - HEX_HEADER_BYTES)..];
            s.trailer = 1;
            if !s.dismiss_repeats {
                if !s.busy() {
                    s.reset("offered");
                    s.offer_deadline = Some(Instant::now() + Duration::from_secs(90));
                    self.display.notify_one();
                }
                s.prompt.invalidate();
                s.handshake = true;
                s.wire.clear();
                s.stash_wire(&handshake[..HEX_HEADER_BYTES]);
                self.incoming.notify_one();
            }
        }
        visible
    }
    pub(in crate::ssh) async fn wait_display(&self) {
        let deadline = {
            let s = self.lock();
            if !s.visible.is_empty() {
                return;
            }
            s.partial_deadline.into_iter().chain(s.offer_deadline).min()
        };
        if let Some(deadline) = deadline {
            tokio::select! { _ = tokio::time::sleep_until(deadline) => {}, _ = self.display.notified() => {} }
        } else {
            self.display.notified().await;
        }
    }
    pub(in crate::ssh) fn take_display(&self) -> Vec<u8> {
        let mut s = self.lock();
        let mut visible = std::mem::take(&mut s.visible);
        let now = Instant::now();
        if s.partial_deadline.is_some_and(|d| d <= now) {
            let bytes = s.detector.flush();
            s.prompt.observe(&bytes);
            visible.extend(bytes);
            s.partial_deadline = None;
        }
        if s.offer_deadline.is_some_and(|d| d <= now) {
            s.dismiss();
        }
        visible
    }
    pub(super) fn start(
        self: &Arc<Self>,
        writer: Writer,
        input: SshZmodemStartInput,
    ) -> AppResult<SshZmodemTransfer> {
        if input.local_paths.is_empty() || input.local_paths.len() > 256 {
            return Err(error("SSH_ZMODEM_INVALID_FILES"));
        }
        let runtime =
            tokio::runtime::Handle::try_current().map_err(|_| error("SSH_ZMODEM_UNAVAILABLE"))?;
        let gate = self
            .gate
            .clone()
            .try_lock_owned()
            .map_err(|_| error("SSH_ZMODEM_BUSY"))?;
        let mut s = self.lock();
        if self.closed.is_cancelled() || input.generation != s.info.generation {
            return Err(error("SSH_ZMODEM_STALE"));
        }
        let initiate = input.transfer_id.is_none();
        if let Some(id) = &input.transfer_id {
            if s.info.transfer_id != *id || s.info.status != "offered" {
                return Err(error("SSH_ZMODEM_STALE"));
            }
            s.info.status = "starting".into();
            s.epoch = s.epoch.wrapping_add(1);
        } else {
            if s.busy() || !s.prompt.ready() {
                return Err(error("SSH_ZMODEM_NOT_AT_PROMPT"));
            }
            s.reset("starting");
            s.dismiss_repeats = false;
        }
        s.offer_deadline = None;
        s.info.file_count = input.local_paths.len() as u32;
        let result = s.snapshot(&input.workspace_id, &input.session_id, true);
        let cancel = s.cancel.clone();
        // Existing writes have drained. The starting/transferring state now
        // rejects new writes, including callers already queued on this gate.
        drop(gate);
        let pty = self.clone();
        runtime.spawn(async move {
            driver::upload(pty, writer, input.local_paths, initiate, cancel).await;
        });
        Ok(result)
    }
    pub(super) fn cancel(&self, input: &SshZmodemCancelInput) -> AppResult<SshZmodemTransfer> {
        let mut s = self.lock();
        if self.closed.is_cancelled()
            || s.info.transfer_id.is_empty()
            || s.info.transfer_id != input.transfer_id
        {
            return Err(error("SSH_ZMODEM_STALE"));
        }
        match s.info.status.as_str() {
            "offered" => {
                s.dismiss();
            }
            "starting" | "transferring" => s.cancel.cancel(),
            _ => {}
        }
        Ok(s.snapshot(&input.workspace_id, &input.session_id, true))
    }
}
