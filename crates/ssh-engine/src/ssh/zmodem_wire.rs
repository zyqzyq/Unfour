//! Passive detection and sender-side adaptation for an interactive SSH PTY.
use zmodem2::Error;
pub(super) use zmodem2::{FileInfo, Position};

const HEX_PREFIX: &[u8] = b"**\x18B";
const HEADER_LEN: usize = 18; // four prefix bytes + five fields and a CRC in hex
const ZRINIT: u8 = 1;
const ZSKIP: u8 = 5;
const ZABORT: u8 = 7;
const ZFIN: u8 = 8;
const ZFERR: u8 = 12;
const ZCAN: u8 = 16;

/// Returns the frame type and flags for a complete, CRC-valid ZHEX header.
fn hex_header(bytes: &[u8]) -> Option<[u8; 5]> {
    let digits = bytes.strip_prefix(HEX_PREFIX)?.get(..14)?;
    let mut decoded = [0_u8; 7];
    for (pair, dest) in digits.chunks_exact(2).zip(&mut decoded) {
        let high = char::from(pair[0]).to_digit(16)?;
        let low = char::from(pair[1]).to_digit(16)?;
        *dest = ((high << 4) | low) as u8;
    }
    // CRC-16/XMODEM of a valid header including its two CRC bytes is zero.
    let mut crc = 0_u16;
    for byte in decoded {
        crc ^= u16::from(byte) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 == 0 {
                crc << 1
            } else {
                (crc << 1) ^ 0x1021
            };
        }
    }
    (crc == 0).then(|| decoded[..5].try_into().expect("five fields"))
}

#[derive(Default)]
pub(super) struct Detector {
    pending: Vec<u8>,
}

impl Detector {
    /// Ordinary output and, once detected, the entire receiver header plus
    /// remaining input. Nothing is written in response to passive detection.
    pub(super) fn push(&mut self, bytes: &[u8]) -> (Vec<u8>, Option<Vec<u8>>) {
        let mut data = self.flush();
        data.extend_from_slice(bytes);
        let mut offset = 0;
        while let Some(at) = data[offset..].iter().position(|&byte| byte == b'*') {
            offset += at;
            let candidate = &data[offset..];
            // A valid candidate begins with a ZHEX ZRINIT. Keeping an
            // incomplete suffix handles SSH packets split at arbitrary bytes.
            let signature = b"**\x18B01";
            let len = candidate.len().min(signature.len());
            if candidate[..len] == signature[..len]
                && candidate[len..candidate.len().min(HEADER_LEN)]
                    .iter()
                    .all(u8::is_ascii_hexdigit)
            {
                if candidate.len() < HEADER_LEN {
                    self.pending = data.split_off(offset);
                    break;
                }
                if hex_header(candidate).is_some() {
                    let wire = data.split_off(offset);
                    return (data, Some(wire));
                }
            }
            offset += 1;
        }
        (data, None)
    }

    pub(super) fn flush(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.pending)
    }

    pub(super) fn has_pending(&self) -> bool {
        !self.pending.is_empty()
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Event {
    FileCompleted,
    FileSkipped,
    SessionCompleted,
    Aborted,
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Action<'a> {
    WriteWire(&'a [u8]),
    ReadFile { offset: Position, max_len: usize },
    Event(Event),
    Idle,
}

pub(super) struct Sender {
    inner: zmodem2::Sender,
    // lrzsz sends control replies in ZHEX. Track the last header so a remote
    // ZSKIP is distinct from a completed upload and terminal text after ZFIN
    // remains available to the caller.
    control: Vec<u8>,
    outgoing: Vec<u8>,
    written: usize,
    escape_controls: bool,
    file_size: u32,
    skipped: bool,
    finish_request: Option<Vec<u8>>,
    session_complete: bool,
    fin_trailer: Option<FinTrailer>,
    aborted: bool,
    can_count: u8,
}

impl Sender {
    pub(super) fn new() -> Result<Self, Error> {
        let mut inner = zmodem2::Sender::new()?;
        // SSH is reliable and full-duplex. Allow up to 64 1-KiB packets
        // per acknowledgement only when the peer advertises nonstop I/O.
        inner.set_streaming_window(64);
        // The peer has already emitted ZRINIT. Sending a fresh ZRQINIT here
        // causes a redundant handshake on a running receiver.
        if let zmodem2::Action::WriteWire(bytes) = inner.poll() {
            let initial_len = bytes.len();
            inner.wire_written(initial_len);
        }
        Ok(Self {
            inner,
            control: Vec::with_capacity(HEADER_LEN),
            outgoing: Vec::new(),
            written: 0,
            escape_controls: false,
            file_size: 0,
            skipped: false,
            finish_request: None,
            session_complete: false,
            fin_trailer: None,
            aborted: false,
            can_count: 0,
        })
    }

    pub(super) fn start_file(&mut self, file: FileInfo<'_>) -> Result<(), Error> {
        self.skipped = false;
        self.file_size = file.size.ok_or(Error::UnsupportedFeature)?.get();
        self.inner.start_file(file)
    }

    pub(super) fn wire_written(&mut self, count: usize) {
        self.written = self.written.saturating_add(count).min(self.outgoing.len());
        if self.written == self.outgoing.len() {
            self.outgoing.clear();
            self.written = 0;
        }
    }

    pub(super) fn submit_file(&mut self, bytes: &[u8]) -> Result<(), Error> {
        self.inner.submit_file(bytes)
    }

    pub(super) fn finish(&mut self) -> Result<(), Error> {
        self.inner.finish()?;
        let zmodem2::Action::WriteWire(request) = self.inner.poll() else {
            return Err(Error::InvalidState);
        };
        let len = request.len();
        self.finish_request = Some(request.to_vec());
        self.outgoing.extend_from_slice(request);
        self.inner.wire_written(len);
        Ok(())
    }

    pub(super) fn abort(&mut self) {
        self.outgoing.clear();
        self.written = 0;
        self.escape_controls = false;
        self.inner.abort();
    }

    pub(super) fn timeout(&mut self) -> Result<(), Error> {
        // A peer that omitted the optional terminal line ending has nothing
        // more to send. Its final acknowledgement has already gone out.
        self.fin_trailer = None;
        if let Some(request) = &self.finish_request {
            if self.outgoing.is_empty() {
                self.outgoing.extend_from_slice(request);
            }
        }
        self.inner.timeout()
    }

    pub(super) fn poll(&mut self) -> Action<'_> {
        if std::mem::take(&mut self.aborted) {
            return Action::Event(Event::Aborted);
        }
        // The upstream crate reports completion before it offers the final
        // "OO" acknowledgement. Keep ownership of the PTY until OO is drained.
        loop {
            if !self.outgoing.is_empty() {
                return Action::WriteWire(&self.outgoing[self.written..]);
            }
            match self.inner.poll() {
                zmodem2::Action::WriteWire(bytes) => {
                    let len = bytes.len();
                    if self.escape_controls && !bytes.starts_with(HEX_PREFIX) {
                        escape_control_bytes(bytes, &mut self.outgoing);
                    } else {
                        self.outgoing.extend_from_slice(bytes);
                    }
                    self.inner.wire_written(len);
                }
                zmodem2::Action::ReadFile { offset, max_len } => {
                    return Action::ReadFile { offset, max_len }
                }
                zmodem2::Action::Event(zmodem2::Event::FileCompleted) => {
                    return Action::Event(if self.skipped {
                        Event::FileSkipped
                    } else {
                        Event::FileCompleted
                    })
                }
                zmodem2::Action::Event(zmodem2::Event::SessionCompleted) => {
                    self.session_complete = true
                }
                zmodem2::Action::Event(zmodem2::Event::Aborted) => {
                    return Action::Event(Event::Aborted)
                }
                _ if self.fin_trailer.is_none() && std::mem::take(&mut self.session_complete) => {
                    return Action::Event(Event::SessionCompleted)
                }
                _ => return Action::Idle,
            }
        }
    }

    pub(super) fn submit_wire(&mut self, bytes: &[u8]) -> Result<usize, Error> {
        if !self.outgoing.is_empty() {
            return Ok(0);
        }
        if self.fin_trailer.is_some() {
            return Ok(self.consume_fin_trailer(bytes));
        }
        // Only receiver control traffic passes through this loop. Payload
        // flows in the opposite direction in bounded binary chunks.
        for (i, &byte) in bytes.iter().enumerate() {
            if self.finish_request.is_none() && self.inner.submit_wire(&[byte])? == 0 {
                return Ok(i);
            }
            self.can_count = if byte == 0x18 {
                self.can_count.saturating_add(1)
            } else {
                0
            };
            if self.can_count == 5 {
                self.aborted = true;
                return Ok(i + 1);
            }
            if self.control.len() == HEADER_LEN {
                self.control.remove(0);
            }
            self.control.push(byte);
            if self.control.len() != HEADER_LEN {
                continue;
            }
            if let Some([kind, a, b, c, flags]) = hex_header(&self.control) {
                // zmodem2 0.7.3 treats ZRINIT as success while waiting for ZFIN.
                // lrzsz can repeat the final file acknowledgement. Retransmit
                // our ZFIN and only pass a confirmed finish or abort to the codec.
                if let Some(request) = &self.finish_request {
                    match kind {
                        ZRINIT => self.outgoing.extend_from_slice(request),
                        ZFIN | ZABORT | ZCAN => {
                            if self.inner.submit_wire(&self.control)? != HEADER_LEN {
                                return Err(Error::InvalidState);
                            }
                            self.finish_request = None;
                            if kind == ZFIN {
                                self.fin_trailer = Some(FinTrailer::Cr);
                                return Ok(i + 1 + self.consume_fin_trailer(&bytes[i + 1..]));
                            }
                        }
                        ZFERR => return Err(Error::InvalidState),
                        _ => {}
                    }
                    return Ok(i + 1);
                }
                match kind {
                    // The sender in 0.7.3 writes binary-32 data frames.
                    ZRINIT if flags & 0x20 == 0 || flags & 0x80 != 0 => {
                        return Err(Error::UnsupportedFeature)
                    }
                    ZRINIT => self.escape_controls = flags & 0x40 != 0,
                    // An acknowledgement or reposition beyond the offered
                    // file is never evidence that it reached the receiver.
                    3 | 9 if u32::from_le_bytes([a, b, c, flags]) > self.file_size => {
                        return Err(Error::MalformedFileSize)
                    }
                    ZSKIP => self.skipped = true,
                    ZFERR => return Err(Error::InvalidState),
                    ZFIN => return Err(Error::InvalidState),
                    _ => {}
                }
                // Poll between peer headers; a second header in this same SSH
                // packet must not replace a pending FileCompleted event.
                return Ok(i + 1);
            }
        }
        Ok(bytes.len())
    }

    fn consume_fin_trailer(&mut self, bytes: &[u8]) -> usize {
        let mut consumed = 0;
        for &byte in bytes {
            match (&self.fin_trailer, byte) {
                (Some(FinTrailer::Cr), b'\r') => self.fin_trailer = Some(FinTrailer::Lf),
                (Some(_), b'\n' | 0x8a) => self.fin_trailer = None,
                _ => {
                    self.fin_trailer = None;
                    break;
                }
            }
            consumed += 1;
        }
        consumed
    }
}

enum FinTrailer {
    Cr,
    Lf,
}

/// rz -e requests ZDLE quoting for every control byte. Preserve existing
/// escapes and packet delimiters from the codec and quote the remaining C0
/// bytes (also those with their parity bit set) before writing to the PTY.
fn escape_control_bytes(bytes: &[u8], out: &mut Vec<u8>) {
    let mut iter = bytes.iter().copied();
    while let Some(byte) = iter.next() {
        if byte == 0x18 {
            out.push(byte);
            out.extend(iter.next());
        } else if byte & 0x60 == 0 {
            out.extend([0x18, byte ^ 0x40]);
        } else {
            out.push(byte);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const INIT: &[u8] = b"**\x18B0100000023be50";
    const SKIP: &[u8] = b"**\x18B05000000002357";
    const FIN: &[u8] = b"**\x18B0800000000022d";
    const POS_ZERO: &[u8] = b"**\x18B0900000000a87c";

    #[test]
    fn detects_at_every_split_and_preserves_surrounding_output() {
        let before = b"echo rz\r\n**\x18B0z\r\n";
        let after = b"\r\x8a\x11";
        let wire = [before.as_slice(), INIT, after].concat();
        for split in 0..=wire.len() {
            let mut detector = Detector::default();
            let (mut output, first) = detector.push(&wire[..split]);
            let protocol = if let Some(mut protocol) = first {
                protocol.extend_from_slice(&wire[split..]);
                protocol
            } else {
                let (other, detected) = detector.push(&wire[split..]);
                output.extend(other);
                detected.unwrap()
            };
            assert_eq!(output, before);
            assert_eq!(protocol, [INIT, after].concat());
        }
    }

    #[test]
    fn renders_false_prefixes_crc_errors_and_other_protocol_directions() {
        let data = b"rz\r\n**\x18B00000000000000**\x18B0100000023be51**\x18B01";
        let mut detector = Detector::default();
        let mut output = Vec::new();
        for byte in data {
            let (text, handshake) = detector.push(&[*byte]);
            assert!(handshake.is_none());
            output.extend(text);
        }
        assert!(detector.has_pending());
        output.extend(detector.flush());
        assert_eq!(output, data);
    }

    fn offer(size: u32) -> Sender {
        let mut sender = Sender::new().unwrap();
        sender
            .start_file(FileInfo::new(b"sample", Some(Position::new(size))))
            .unwrap();
        assert_eq!(sender.submit_wire(INIT).unwrap(), INIT.len());
        drain(&mut sender);
        sender
    }

    fn drain(sender: &mut Sender) -> Vec<u8> {
        let Action::WriteWire(first) = sender.poll() else {
            panic!("expected protocol output");
        };
        let bytes = first.to_owned();
        sender.wire_written(bytes.len());
        bytes
    }

    #[test]
    fn skipped_files_have_a_distinct_outcome_and_final_oo_precedes_the_prompt() {
        let mut sender = offer(42);
        for byte in SKIP {
            assert_eq!(sender.submit_wire(&[*byte]).unwrap(), 1);
        }
        assert_eq!(sender.poll(), Action::Event(Event::FileSkipped));
        sender.finish().unwrap();
        drain(&mut sender);
        let reply = [FIN, b"\r\nuser@host:$ "].concat();
        let consumed = sender.submit_wire(&reply).unwrap();
        assert_eq!(&reply[consumed..], b"user@host:$ ");
        assert_eq!(sender.poll(), Action::WriteWire(b"OO"));
        sender.wire_written(1);
        assert_eq!(sender.poll(), Action::WriteWire(b"O"));
        sender.wire_written(1);
        assert_eq!(sender.poll(), Action::Event(Event::SessionCompleted));
    }

    #[test]
    fn fragmented_final_line_ending_is_kept_out_of_the_shell() {
        let mut sender = offer(0);
        sender.submit_wire(SKIP).unwrap();
        assert_eq!(sender.poll(), Action::Event(Event::FileSkipped));
        sender.finish().unwrap();
        drain(&mut sender);
        assert_eq!(sender.submit_wire(FIN).unwrap(), FIN.len());
        assert_eq!(drain(&mut sender), b"OO");
        assert_eq!(sender.poll(), Action::Idle);
        assert_eq!(sender.submit_wire(b"\r").unwrap(), 1);
        assert_eq!(sender.poll(), Action::Idle);
        assert_eq!(sender.submit_wire(b"\x8a$ ").unwrap(), 1);
        assert_eq!(sender.poll(), Action::Event(Event::SessionCompleted));
    }

    #[test]
    fn repeated_final_file_ack_retries_the_finish_handshake() {
        let mut sender = offer(0);
        sender.submit_wire(POS_ZERO).unwrap();
        drain(&mut sender);
        let final_acks = [INIT, INIT].concat();
        let consumed = sender.submit_wire(&final_acks).unwrap();
        assert_eq!(sender.poll(), Action::Event(Event::FileCompleted));
        sender.finish().unwrap();
        let finish_request = drain(&mut sender);
        assert!(finish_request.starts_with(FIN));
        for byte in &final_acks[consumed..] {
            assert_eq!(sender.submit_wire(&[*byte]).unwrap(), 1);
        }
        assert_eq!(drain(&mut sender), finish_request);
        assert_eq!(sender.poll(), Action::Idle);
        sender.timeout().unwrap();
        assert_eq!(drain(&mut sender), finish_request);
        let reply = [FIN, b"\r\n$ "].concat();
        let consumed = sender.submit_wire(&reply).unwrap();
        assert_eq!(&reply[consumed..], b"$ ");
        assert_eq!(drain(&mut sender), b"OO");
        assert_eq!(sender.poll(), Action::Event(Event::SessionCompleted));
    }

    #[test]
    fn zero_length_file_waits_for_peer_confirmation_and_remote_cancel_is_recognized() {
        let mut empty = offer(0);
        empty.submit_wire(POS_ZERO).unwrap();
        drain(&mut empty); // ZEOF
        assert_eq!(empty.poll(), Action::Idle);
        empty.submit_wire(INIT).unwrap();
        assert_eq!(empty.poll(), Action::Event(Event::FileCompleted));
        let mut cancelled = offer(17);
        cancelled.submit_wire(&[0x18; 2]).unwrap();
        cancelled.submit_wire(&[0x18; 3]).unwrap();
        assert_eq!(cancelled.poll(), Action::Event(Event::Aborted));
    }

    #[test]
    fn control_escaping_preserves_header_packet_end_and_existing_escapes() {
        let mut wire = Vec::new();
        escape_control_bytes(b"*\x18C\x00A\x82\x18X\x18k", &mut wire);
        assert_eq!(&wire, b"*\x18C\x18@A\x18\xc2\x18X\x18k");
    }
}
