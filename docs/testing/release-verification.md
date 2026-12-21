# Release verification

## v0.19.0 Standard candidate

Source preparation only. See the [checks and focused native acceptance
plan](releases/v0.19.0.md) and [candidate notes](../release/v0.19.0-release-notes.md).
Signed builds and installation results are pending.

## Latest published Standard release

**[v0.18.0](https://github.com/zyqzyq/Unfour/releases/tag/v0.18.0) was published on 2026-12-18.**
CI (7/7), Standard Release Candidate (8/8) and Standard Release (7/7)
passed on the [tagged commit](https://github.com/zyqzyq/Unfour/commit/9cae7055d11cefaafbac27fddfcd67207b05b58b).
On December 19, all 13 files served by the Stable channel matched their
GitHub asset digests. All four updater signatures verified with the public
key in the tagged Tauri configuration.

[Full v0.18.0 record](releases/v0.18.0.md) ·
[Release notes](../release/v0.18.0-release-notes.md)

## Independent acceptance for v0.18.0

The Linux candidate passed offline launch checks on Ubuntu 22.04 and 24.04.
The release workflow rebuilt the AppImage. Native installation, updates,
live services and Microsoft Store publication have separate evidence
requirements. See the [outstanding checks](releases/v0.18.0.md#independent-acceptance),
[manual cases](manual-test-cases.md) and [release checklist](../release/release-checklist.md).

## Earlier versions

| Version | Verification evidence |
| --- | --- |
| v0.17.0 | [Final publication and independent acceptance](releases/v0.17.0.md) |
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
