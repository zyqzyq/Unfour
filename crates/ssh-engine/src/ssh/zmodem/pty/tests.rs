use super::*;

const HEADER: &[u8] = b"**\x18B0100000023be50";
const END: &[u8] = b"\r\x8a\x11";

#[test]
fn expired_picker_never_revives_or_hides_a_shell_prompt() {
    let raw = [HEADER, END, b"user@host:$ "].concat();
    for split in 0..=raw.len() {
        let pty = Pty::default();
        let mut visible = pty.route(&raw[..split]);
        visible.extend(pty.route(&raw[split..]));
        assert_eq!(visible, b"user@host:$ ", "split {split}");
        let result = pty.snapshot("w", "s", true);
        assert_eq!(result.status, "cancelled");
        assert!(result.can_drop);
    }
}

#[test]
fn repeat_headers_share_one_offer_and_dismiss_waits_for_remote_prompt() {
    let pty = Pty::default();
    let raw = [HEADER, END].concat();
    for byte in &raw {
        assert!(pty.route(&[*byte]).is_empty());
    }
    let offer = pty.snapshot("w", "s", true);
    assert!(pty.route(&raw).is_empty());
    assert_eq!(pty.snapshot("w", "s", false).transfer_id, offer.transfer_id);
    assert!(!pty.snapshot("w", "s", false).can_drop);
    let mut cancel = SshZmodemCancelInput {
        workspace_id: "w".into(),
        session_id: "s".into(),
        transfer_id: "expired".into(),
    };
    assert!(pty.cancel(&cancel).is_err());
    cancel.transfer_id = offer.transfer_id;
    assert_eq!(pty.cancel(&cancel).unwrap().status, "recovery_required");
    assert!(pty.route(&raw).is_empty());
    assert_eq!(pty.snapshot("w", "s", true).status, "recovery_required");
    assert!(pty.busy());
    assert_eq!(pty.route(b"\r\n$ "), b"\r\n$ ");
    assert_eq!(pty.snapshot("w", "s", true).status, "cancelled");
    assert!(!pty.busy());
    assert!(pty.route(&raw).is_empty());
    assert_ne!(pty.snapshot("w", "s", true).transfer_id, cancel.transfer_id);
}

#[test]
fn two_live_ptys_have_distinct_generations_and_independent_input_ownership() {
    let a = Pty::default();
    let b = Pty::default();
    assert_ne!(
        a.snapshot("w", "s", true).generation,
        b.snapshot("w", "s", true).generation
    );
    a.route(HEADER);
    assert!(a.busy());
    assert!(!b.busy());
    a.close();
    assert!(a.closed.is_cancelled());
    assert!(!b.closed.is_cancelled());
}

#[tokio::test(start_paused = true)]
async fn partial_marker_is_released_and_passive_offer_expires() {
    let pty = Pty::default();
    assert_eq!(pty.route(b"hello**"), b"hello");
    tokio::time::advance(Duration::from_secs(2)).await;
    assert_eq!(pty.take_display(), b"**");
    pty.route(HEADER);
    tokio::time::advance(Duration::from_secs(91)).await;
    assert!(pty.take_display().is_empty());
    assert_eq!(pty.snapshot("w", "s", true).status, "recovery_required");
}

#[tokio::test]
async fn keyboard_input_cannot_cross_a_transfer_epoch_and_interrupt_requires_exact_control_c() {
    let pty = Pty::default();
    let old_epoch = pty.input_epoch(false).unwrap();
    pty.route(HEADER);
    assert!(pty.input_epoch(false).is_err());
    assert!(pty.claim_input_at(b"paste", old_epoch).await.is_err());
    let offered = pty.input_epoch(true).unwrap();
    assert!(pty.claim_input_at(b"\x03paste", offered).await.is_err());
    drop(pty.claim_input_at(b"\x03", offered).await.unwrap());
    assert_eq!(pty.snapshot("w", "s", true).status, "recovery_required");
    pty.route(b"\r\n$ ");
    assert!(pty.claim_input_at(b"paste", old_epoch).await.is_err());
    let current_epoch = pty.input_epoch(false).unwrap();
    drop(pty.claim_input_at(b"pwd", current_epoch).await.unwrap());
    assert!(!pty.snapshot("w", "s", true).can_drop);
}
