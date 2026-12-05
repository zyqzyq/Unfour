# Release checklist

Use this checklist for a specific reviewed commit. Put the results, evidence links and outstanding acceptance in the corresponding [version record](../testing/release-verification.md). Use the [manual scenarios](../testing/manual-test-cases.md) for native and live-service checks.

## Shared gate

- [ ] Record the intended source commit and review the working tree. Confirm an unused plain `X.Y.Z`, synchronized package/Cargo/Tauri versions and the intended immutable tag `vX.Y.Z`.
- [ ] Check version sync, release contracts, secret scanning and migration integrity, including historical `pro_*` checksums. Verify migrations from clean, historical Community and Pro databases.
- [ ] Record CI, frontend, Rust, native SSH, MCP and desktop regression results on the reviewed source. Associate each outcome with its command or workflow and environment.
- [ ] Identify affected installation, feature, Cloud Sync and service journeys. Record the exact package, host, test identity and limitations for each. Give the operator the outstanding cases for disposition.
- [ ] Confirm the release's changelog, comparison tag, release notes and distribution channel match the intended version. Review [distribution](distribution.md) and [signing](signing.md).

## Release Candidate

- [ ] Dispatch [Standard Release Candidate](../../.github/workflows/release-candidate.yml) with the full SHA of the trusted reviewed source. Record the resolved SHA and run URL. Verify the shared build binds the `production` signing environment.
- [ ] Confirm reusable verification and four native builds succeed. Windows x64 stages NSIS and its signature. Each macOS architecture stages its DMG, updater archive and archive signature. Linux x64 stages the AppImage and signature from the pinned Ubuntu 22.04 build runner.
- [ ] Download all four `release-candidate-*` Actions artifacts. Record filenames, SHA-256, non-empty signatures, architectures and run/artifact IDs. Test signed candidate updates and rejection using an isolated feed.
- [ ] Exercise install, launch, upgrade, uninstall, sidecar and OS trust using the identified native packages. Record results per OS, including Ubuntu 22.04/24.04 for experimental Linux. Run the affected manual scenarios against the identified RC.
- [ ] Inspect the RC run for its expected output of candidate artifacts only. Check that it leaves tags, GitHub Releases, R2, both public Stable manifests and MSIX untouched.

## Standard

- [ ] Create the immutable tag on the accepted source and inspect [Standard Release](../../.github/workflows/release.yml). Record the tag SHA and run URL, then match the four formal builds to that SHA. The workflow rebuilds the source; identify formal artifact hashes separately from the RC.
- [ ] Confirm the production publish job validates canonical installers and signed updates before generating `SHA256SUMS.txt`, `downloads.json` and `latest.json`. Check the immutable R2 re-download against the checksum list, compare GitHub asset names and digests, and record the public, non-draft, non-prerelease GitHub Release.
- [ ] Check that Stable downloads lists Windows x64 NSIS, both macOS DMGs and Linux x64 AppImage. The updater must list Windows x86_64, Darwin aarch64/x86_64 and Linux x86_64 with signatures and canonical payloads. Compare both public manifests with their GitHub assets and expected version.
- [ ] Check the publish log for verified immutable files and GitHub publication before promotion of `stable/downloads.json`, then `stable/latest.json`. Confirm both pointers use JSON and no-cache. For a partial promotion inspect both pointers and retry the same version after verifying immutable bytes. [Promotion and recovery](distribution.md)
- [ ] Record native install, upgrade from previous Stable, rejection of an invalid signature, sidecar replacement and uninstall against the formal bytes where exercised. Update the release verification index and link the new version record.

## Microsoft Store

- [ ] Use the [manual MSIX procedure](msix.md) on Windows x64 with the exact Partner Center identity. Build and validate the package, check version `X.Y.Z.0`, executable digests and metadata for `microsoft-store`, Stable services and disabled internal updater.
- [ ] Test a signed package for install, upgrade, uninstall, closed/running-app OAuth callback, the MCP execution alias and coexistence with NSIS. Verify Store-managed updates and the absence of Standard updater requests.
- [ ] Record package hash, Store validation, Partner Center submission and observed publication separately. Link the operator's scoped confirmation or mark missing evidence.

## Go/no-go

- [ ] Hold for a required automated failure, secret finding, historical migration change, identity mismatch, missing signature or differing GitHub/R2 bytes.
- [ ] Before tagging or promoting, record the operator's Go/Hold decision and disposition of outstanding manual risks. Keep each unexecuted or unproven gate visible with its reason. Separate Standard publication, native acceptance and Store publication in the version record.
