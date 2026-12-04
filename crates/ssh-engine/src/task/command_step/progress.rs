//! Project line-oriented PTY redraws into a small read-only screen. Only
//! completed logical lines cross the redaction boundary, never SSH packets.
use super::{emit_redacted, shared, DriverEvent, TaskStepError};
use crate::ssh::login_prompt::{EscapeState, LoginPrompt};
use std::collections::VecDeque;

pub(super) const ROWS: usize = 32;
const MAX_LINE: usize = 4096;
const LOG_LIMIT: usize = 64 * 1024;

// Confirm the PTY separately from exec. A rejection can fall back on the same
// channel without risking a second dispatch of a command.
pub(super) async fn request_pty(
    channel: &mut russh::Channel<russh::client::Msg>,
    cancel: &mut tokio::sync::watch::Receiver<bool>,
    deadline: tokio::time::Instant,
) -> Result<bool, TaskStepError> {
    let negotiation = async {
        channel
            .request_pty(true, "xterm-256color", 128, ROWS as u32, 0, 0, &[])
            .await
            .map_err(|_| shared::task_error("SSH_TASK_TRANSPORT_CLOSED"))?;
        loop {
            match channel.wait().await {
                Some(russh::ChannelMsg::Success) => return Ok(true),
                Some(russh::ChannelMsg::Failure) => return Ok(false),
                Some(russh::ChannelMsg::Close | russh::ChannelMsg::Eof) | None => {
                    return Err(shared::task_error("SSH_TASK_TRANSPORT_CLOSED"))
                }
                _ => {}
            }
        }
    };
    tokio::select! {
        biased;
        _ = cancel.wait_for(|cancelled| *cancelled) => Err(TaskStepError::Cancelled),
        _ = tokio::time::sleep_until(deadline) => Err(shared::task_error("SSH_TASK_EXEC_QUEUE_TIMEOUT")),
        result = negotiation => result,
    }
}

#[derive(Default)]
pub(super) struct ProgressScreen {
    rows: VecDeque<String>,
    row: usize,
    line: Vec<u8>,
    oversized: bool,
    escape: EscapeState,
    parameter: usize,
    simple_csi: bool,
    pub(super) dirty: bool,
    committed: usize,
    truncated: bool,
    prompt: LoginPrompt,
}

impl ProgressScreen {
    pub(super) fn push(&mut self, data: &[u8], emit: &mut (dyn FnMut(DriverEvent) + Send)) {
        self.prompt.observe(data);
        for &byte in data {
            match (&self.escape, byte) {
                (EscapeState::Escape, b'[') => {
                    self.parameter = 0;
                    self.simple_csi = true;
                }
                (EscapeState::Escape, b'P' | b'X' | b'^' | b'_') => {
                    self.escape = EscapeState::Osc;
                    continue;
                }
                (EscapeState::Csi, b'0'..=b'9') => {
                    self.parameter = (self.parameter * 10 + (byte - b'0') as usize).min(9999);
                }
                (EscapeState::Csi, 0x40..=0x7e) if self.simple_csi => {
                    self.cursor_command(byte);
                }
                (EscapeState::Csi, _) => self.simple_csi = false,
                _ => {}
            }
            if !self.escape.visible(byte) {
                continue;
            }
            match byte {
                b'\r' => self.settle_line(),
                b'\n' => {
                    self.settle_line();
                    if self.row == ROWS - 1 {
                        let settled = self.rows.pop_front().unwrap_or_default();
                        self.write_log(&format!("{settled}\n"), emit);
                        self.dirty = true;
                    } else {
                        self.row += 1;
                    }
                }
                b'\t' | 0x20..=0x7e | 0x80..=0xff => {
                    if self.line.len() < MAX_LINE {
                        self.line.push(byte);
                    } else {
                        self.oversized = true;
                    }
                }
                _ => {}
            }
        }
    }

    fn cursor_command(&mut self, byte: u8) {
        // Do not split an unfinished line (or a sensitive header) at an
        // escape sequence. Progress writers delimit their redraws with CR.
        if !self.line.is_empty() {
            return;
        }
        match byte {
            b'A' | b'B' => {
                let distance = self.parameter.max(1);
                self.row = if byte == b'A' {
                    self.row.saturating_sub(distance)
                } else {
                    (self.row + distance).min(ROWS - 1)
                };
            }
            b'K' if matches!(self.parameter, 0 | 2) => {
                if let Some(row) = self.rows.get_mut(self.row) {
                    row.clear();
                    self.dirty = true;
                }
            }
            _ => {}
        }
    }

    fn settle_line(&mut self) {
        if self.line.is_empty() {
            return;
        }
        let safe = if self.oversized {
            "[command output truncated]".to_owned()
        } else {
            unfour_core::redaction::redact_sensitive_lines(&String::from_utf8_lossy(&self.line)).0
        };
        self.line.clear();
        self.oversized = false;
        if self.rows.len() <= self.row {
            self.rows.resize(self.row + 1, String::new());
        }
        if self.rows[self.row] != safe {
            self.rows[self.row] = safe;
            self.dirty = true;
        }
    }

    pub(super) fn has_login_prompt(&self) -> bool {
        self.prompt.active()
    }

    fn text(&self) -> String {
        self.rows
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join("\n")
    }

    pub(super) fn publish(&mut self, emit: &mut (dyn FnMut(DriverEvent) + Send)) {
        self.dirty = false;
        emit(DriverEvent::Terminal(self.text()));
    }

    fn write_log(&mut self, line: &str, emit: &mut (dyn FnMut(DriverEvent) + Send)) {
        if self.truncated {
            return;
        }
        if self.committed + line.len() > LOG_LIMIT {
            self.truncated = true;
            emit_redacted("stdout", "[command output truncated]\n", emit);
        } else {
            self.committed += line.len();
            emit_redacted("stdout", line, emit);
        }
    }

    pub(super) fn finish(&mut self, complete: bool, emit: &mut (dyn FnMut(DriverEvent) + Send)) {
        if complete {
            self.settle_line();
        }
        while let Some(line) = self.rows.pop_front() {
            self.write_log(&format!("{line}\n"), emit);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_redraws_keep_complete_redacted_rows_and_independent_layers() {
        let mut screen = ProgressScreen::default();
        let mut events = Vec::new();
        let mut emit = |event| events.push(event);
        let data = b"tag\n\n\x1b[1A\x1b[2K\rfirst 10%\r\x1b[1B\n\x1b[1A\x1b[2K\rsecond 20%\r\x1b[1B\x1b[2A\x1b[2K\rfirst 80%\r\x1b[2B\x1b]0;hidden\x07Author\x1b[31mization: Bearer private\n";
        for byte in data {
            screen.push(&[*byte], &mut emit);
            if screen.dirty {
                screen.publish(&mut emit);
            }
        }
        assert_eq!(
            screen.text(),
            format!(
                "tag\nfirst 80%\nsecond 20%\n{}",
                unfour_core::redaction::REDACTED_VALUE
            )
        );
        screen.push(b"unfinished-secret", &mut emit);
        screen.finish(false, &mut emit);
        let output = format!("{events:?}");
        for secret in ["private", "Bearer", "hidden", "unfinished", "Authoriz"] {
            assert!(!output.contains(secret));
        }
    }

    #[test]
    fn frequent_rewrites_do_not_exhaust_log_budget_or_duplicate_completion() {
        let mut screen = ProgressScreen::default();
        let mut events = Vec::new();
        let mut emit = |e| events.push(e);
        for _ in 0..10_000 {
            screen.push(b"downloading\r", &mut emit);
        }
        screen.push(b"done\r\n", &mut emit);
        screen.push(&vec![b'x'; MAX_LINE + 1], &mut emit);
        screen.finish(true, &mut emit);
        assert_eq!(events.len(), 2);
        assert_eq!(
            events[0],
            DriverEvent::Output {
                stream: "stdout".into(),
                data: "done\n".into()
            }
        );
        assert!(!format!("{events:?}").contains("xxx"));
    }
}
