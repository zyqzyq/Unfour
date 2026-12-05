# Desktop UI and performance regression

## Workbench interactions

Use the [UI design entry](../../../design.md), [design system](../../ui/design-system.md) and [interaction guidelines](../../ui/interaction-guidelines.md) for current behavior. For the adopted C2 palette, the [API light](../artifacts/ui-c2-final-2026-11-08/api-light.png), [API dark](../artifacts/ui-c2-final-2026-11-08/api-dark.png), [Database light](../artifacts/ui-c2-final-2026-11-08/database-light.png) and [Database dark](../artifacts/ui-c2-final-2026-11-08/database-dark.png) screenshots are the November 2026 comparison set. Capture fresh screenshots for changes to current layouts. The [C2 adoption record](../../archive/testing/ui-c2-final-2026-11-08.md) preserves the original runs and their limits.

| Regression | How to exercise it |
| --- | --- |
| Theme and focus | Switch light/dark with an API response and a SQL editor mounted. Check text, cursor, focus indicator, result data, editor identity, and preference after reload. Review at normal and compact window sizes. [Workbench theme](../../../apps/desktop/tests/smoke/workbench-theme.spec.ts) · [Visual surfaces](../../../apps/desktop/tests/smoke/visual-surfaces.spec.ts) |
| Sidebar and workspace state | Search a loaded Database tree, clear the filter and check manual expansion. Filter SSH connections while a terminal is open. Try switching workspaces with a hidden dirty Flow and switching environments immediately before an API send. [Sidebar search](../../../apps/desktop/tests/smoke/sidebar-search.spec.ts) · [Workspace leave and environment race](../../../apps/desktop/tests/smoke/workspace-leave-environment-race.spec.ts) |
| Recorded interaction details | Exercise variable provenance, branch relations, Wait Until attempts, API terminal timing and SQL history preview. Verify with disposable fixtures and keyboard input. The [desktop interaction record](../../archive/testing/desktop-interactions-2026-12-03.md) links to representative screenshots and the Chromium test selection. |

Run selected browser specs using the [Playwright guide](../playwright.md). Use a native installation for IME ordering, system clipboard, screen reader, xterm/Monaco key routing, OS scale and WebView focus. Record installed-platform outcomes against the [manual scenarios](../manual-test-cases.md) in the [version record](../release-verification.md).

## Windows WebView2 measurements

Keep functional state observable when measuring. Confirm a hidden terminal receives output and closes with its history intact, a background Flow completes, and a returning editor retains its response, dimensions and scroll. On fast navigation, local list reuse must still honor workspace changes and invalidation. Track history reads separately. Compare a cold theme switch with warmed switches, and verify that focus handling and editor state survive both.

| Measurement | Controls and interpretation |
| --- | --- |
| Navigation and theme latency | Use two builds of known identity, matched frontend assets and fresh data/profile directories. On a quiet Windows host, alternate runs and exercise API, SSH, Database and Flow with the same response, viewport, scale and input rate. Run the same options on both builds. Report sample counts, median, P95 and maxima. An animation-frame timestamp measures a local presentation opportunity. |
| CPU and memory | Attribute CPU separately to Unfour and its WebView2 process tree. Keep same-session DWM separate. State logical CPU count, interval, work per click and sample duration. Summed process working sets include shared pages. |
| Field acceptance | Use the same 4 GB Windows host and RDP session, WebView2, resolution, scaling, GPU policy and workspace. Alternate both release builds for at least three runs per configuration. Cover idle, active and hidden modules, zero/one/multiple SSH sessions, theme changes, minimize/restore and first vs warm navigation. Capture total memory, commit, hard faults and time until the remote client displays the change. Record hashes, host/session settings, observations and raw samples with the [release evidence](../release-verification.md). |

From the repository root on Windows, with one Unfour instance in the session, run the [native benchmark](../../../scripts/bastion/measure-desktop.mjs) with the build and output paths for that run. A debug executable also needs the matching production frontend directory. Separate diagnostic traces from timing runs.

```powershell
node scripts/bastion/measure-desktop.mjs C:/qa/old/unfour.exe C:/qa/old-1.json --quiet-host
node scripts/bastion/measure-desktop.mjs C:/qa/new/unfour.exe C:/qa/new-1.json --quiet-host
node scripts/bastion/analyze-navigation.mjs C:/qa/old-1.json C:/qa/new-1.json
```

### Reference measurements and original samples

The [first audit](../../archive/testing/windows-bastion-performance-2026-12-01.md) traces idle PTY wakeups, temporary-session polling, hidden Flow and Cloud Sync display reads, xterm startup and repeated response formatting. Its [summary](../artifacts/windows-bastion-performance-2026-12-01/summary.json) and [raw samples](../artifacts/windows-bastion-performance-2026-12-01/native-samples.zip) preserve the original comparison. Active temporary PTY CPU did not show a sustained improvement.

In [Round 2](../../archive/testing/windows-bastion-performance-round2-2026-12-01.md), short-lived local list reuse, avoiding hidden editor and split-pane relayout, and reducing dialog rendering work were evaluated on a 31.58 GiB Windows development host, 16 logical processors, WebView2 158.0.4370.45, native debug executable and production frontend. In the alternating B/C comparison, each build completed 384 navigations. CPU time per navigation fell from 47.45 to 30.93 ms and P95 latency from 20.1 to 15.4 ms. First theme switches took 187.7–197.6 ms in B and 71.4–77.7 ms in C. These are historical measurements under that load.

| Round 2 evidence | Contents |
| --- | --- |
| [Summary](../artifacts/windows-bastion-performance-2026-12-01/round2/summary.json) | Run IDs, build and input hashes, sampling conditions and aggregates. |
| [Native samples](../artifacts/windows-bastion-performance-2026-12-01/round2/native-samples.zip) | 22 original JSON captures. ZIP SHA-256 `9c06d78a329e696bde4ad28f9c976aacc7f40265782a54136d6fe0c0075f27b3`. |
| [Interaction traces and CPU profiles](../artifacts/windows-bastion-performance-2026-12-01/round2/interaction-traces.zip) | 20 compressed navigation and first-theme trace/profile files. ZIP SHA-256 `25b217ea47c798ba8363b611127a9f5dc8b246c6d59cfd78118b3617463b9173`. |
| [Theme diagnosis](../artifacts/windows-bastion-performance-2026-12-01/round2/theme-diagnosis.json) and [final theme trace analysis](../artifacts/windows-bastion-performance-2026-12-01/round2/final-theme-trace.json) | Event markers, file hashes, thread timings and the analysis window for each comparison. |

**NOT VERIFIED on the real 4 GB/RDP host.** The original report of roughly 22% idle CPU and 59% memory lacked process attribution and a sampling interval. The development host did not reproduce sustained 22% idle CPU. Field measurements are still needed for the before/after change under memory pressure and the delay seen by the remote client.
