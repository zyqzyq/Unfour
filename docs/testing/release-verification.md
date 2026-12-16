# Release verification

## v0.18.0 Standard candidate

**In preparation on 2026-12-16.** [CI #412](https://github.com/zyqzyq/Unfour/actions/runs/49703404440)
passed all seven jobs on `3ecbbbb0`, the source before the version bump.
The preparation commit needs its own CI result after push. Signed RC testing,
the release decision and publication are pending.
[Local checks and outstanding acceptance](releases/v0.18.0.md) ·
[Candidate release notes](../release/v0.18.0-release-notes.md)

## Latest published Standard release

**v0.17.0 Standard stable was published on 2026-12-04 at 13:52:32 UTC.** Tag `v0.17.0` resolves to `74262b2db4cf77d2e9aee400736382904aa5b6b6`. The recorded CI (7/7), RC (6/6) and formal Release (7/7) succeeded on that commit for Windows x64, macOS arm64/x64 and Linux x64. On December 5, the checksum list agreed with all ten payload/signature digests, and the two public Stable manifests matched their GitHub assets. [Full v0.17.0 record](releases/v0.17.0.md) · [GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.17.0)

## Independent acceptance for v0.17.0

| Area | Recorded status and evidence still needed |
| --- | --- |
| Windows Standard | **NOT VERIFIED** on the signed final package for NSIS registration, install/upgrade/uninstall, sidecar replacement, in-app update and rejection of an invalid signature. Earlier Windows checks used executables extracted from a local build before the final SSH changes. |
| macOS and Linux | **NOT VERIFIED** for native launch on macOS arm64/x64 and experimental Linux x64, and for platform trust/servicing where no matching evidence was recorded. Four successful builds establish artifact availability. |
| SSH and low-memory Windows | **NOT VERIFIED** for customer bastion login/handoff, terminal curl, task progress, non-PTY behavior, ZMODEM, terminal recovery and actual 4 GB Windows interaction over RDP. The existing fixtures and measurements cover different environments. |
| Real services | **NOT VERIFIED** where signed-package evidence is absent for DSH host restart and discovery, remote database drivers, live accounts/services and multi-device Cloud Sync. |
| Microsoft Store | **NOT VERIFIED** for MSIX submission and publication of this version. Partner Center and Store-serviced installation have a separate release process. |

The [preparation handoff](../archive/releases/v0.17.0-release-preparation-2026-12-04.md#rc-handoff) identifies the requested environments. Use the [manual cases](manual-test-cases.md) to run a scenario and the [release checklist](../release/release-checklist.md) to operate a release.

## Earlier versions

| Version | Verification evidence |
| --- | --- |
| v0.16.0 | [Final publication and workflow record](releases/v0.16.0.md) |
| v0.15.1 | [Published patch scope](../../CHANGELOG.md#0151---2026-11-30) · [GitHub Release](https://github.com/zyqzyq/Unfour/releases/tag/v0.15.1). The original verification log contains no separate final matrix. |
| v0.15.0 | [Final record and operator-confirmed rollout](releases/v0.15.0.md) |
| v0.14.0 | [Final record and independent acceptance](releases/v0.14.0.md) |
| v0.13.0 | [Final record, RC scope and formal artifact differences](releases/v0.13.0.md) |
| v0.12.0 | [Final record and Flow Sync limits](releases/v0.12.0.md) |
| v0.11.0 | [Final record and historical RC evidence](releases/v0.11.0.md) |
| v0.10.0 | [Final record and preparation checkpoint](releases/v0.10.0.md) |
| v0.9.6 | [Published scope](../../CHANGELOG.md#096---2026-09-14) · [Pre-publication checks](../archive/releases/v0.9.6-preparation.md). The checkpoint records local preparation only. |
| v0.9.0 | [Final record, real-environment results and Linux startup failure](releases/v0.9.0.md) |

The [changelog](../../CHANGELOG.md) covers other tags. Dated preparation, RC and hardening reports retain the outcomes observed on their own source and artifacts. [Archive](../archive/README.md)
