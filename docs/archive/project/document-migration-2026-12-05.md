# Documentation migration · 2026-12-05

Inventory of the tracked tree at [main 58787930](https://github.com/zyqzyq/Unfour/tree/587879303b98e8e16b289cf9c8c3464888e8c972). The original paths below are relative to that snapshot. Use the [archive index](../README.md) for ongoing navigation.

| Baseline measure | Files | Git blob bytes |
| --- | ---: | ---: |
| Repository Markdown / MDX | 210 | 1,886,811 |
| All docs/ | 379 | 23,671,813 |
| Markdown in docs/ outside archive/ | 159 | 1,600,205 |
| Top-level Markdown in docs/testing/ | 116 | 1,108,761 |
| All docs/testing/ | 309 | 21,171,745 |
| All docs/archive/ | 20 | 119,004 |
| All docs/testing/artifacts/ | 176 | 19,191,820 |

## Destinations

- Current architecture, design, MCP contracts and feature behavior stay with their owners. Test entry points are the [test layout](../../testing/testing-layout.md), [manual cases](../../testing/manual-test-cases.md) and [release verification](../../testing/release-verification.md).
- `docs/testing/integration/` groups repeatable checks for SSH/bastion, Flow, API/workspace, database/MCP, and desktop performance. `docs/testing/releases/` holds dated version results. Extract the August coverage audit and keep its reusable method at the existing risk-based testing entry.
- `docs/archive/releases/` holds preparation records. `docs/archive/testing/` holds completed investigations with their original titles and evidence. Selected final screenshots and non-reproducible performance traces stay under `docs/testing/artifacts/`. Prototype galleries travel with their reports.

## Migration outcome

The 116 top-level test documents now have five entry points for release evidence, manual acceptance, test layout, browser testing and risk-based testing. The [feature index](../../testing/integration/README.md) links five regression guides. The [release index](../../testing/release-verification.md) links nine formal version records plus the original v0.9.6 preparation evidence and the published v0.15.1 patch without a separate final matrix. The September 11 SQL execution checkpoint is [archived separately](../testing/database-sql-execution-2026-09-11.md).

Each row below gives the location after migration. The six byte-identical PNG copies link to surviving source images. Six additional comparison screenshots were generated from the retained galleries and can be reconstructed from their original inputs. Removing these twelve files reduces checked-out file content by 1,391,012 bytes. All seven original Windows performance evidence files stayed in Git at their existing paths. The [performance guide](../../testing/integration/desktop-performance.md) identifies the two rounds, archives and hash checks.

## Decisions

Classes refer to the contents at the source revision. **1** current specification, guide or project asset; **2** current functional test method; **3** release evidence or published scope; **4** completed investigation; **5** superseded approach; **6** redundant intermediate copy; **7** original evidence. A row with two classes contains both kinds. A move keeps the source results and limitations. Repository source, fixtures, package manifests, workflows and vendored license files stay under their existing owners.

### Documents

| Original repository path | Original title | Class | Disposition / destination |
| --- | --- | --- | --- |
| `.github/PULL_REQUEST_TEMPLATE.md` | .github/PULL_REQUEST_TEMPLATE.md | 1 | Keep [in place](../../../.github/PULL_REQUEST_TEMPLATE.md) |
| `AGENTS.md` | Unfour Repository Instructions | 1 | Keep [in place](../../../AGENTS.md) |
| `CHANGELOG.md` | Changelog | 1 | Keep [in place](../../../CHANGELOG.md) |
| `CODE_OF_CONDUCT.md` | Contributor Covenant Code of Conduct | 1 | Keep [in place](../../../CODE_OF_CONDUCT.md) |
| `CONTRIBUTING.md` | Contributing to Unfour | 1 | Keep [in place](../../../CONTRIBUTING.md) |
| `README.md` | Unfour | 1 | Keep [in place](../../../README.md) |
| `README.zh-CN.md` | Unfour | 1 | Keep [in place](../../../README.zh-CN.md) |
| `SECURITY.md` | Security Policy | 1 | Keep [in place](../../../SECURITY.md) |
| `crates/database-engine/README.md` | Database Engine | 1 | Keep [in place](../../../crates/database-engine/README.md) |
| `crates/unfour-account/README.md` | unfour-account | 1 | Keep [in place](../../../crates/unfour-account/README.md) |
| `crates/unfour-cloud-sync-storage/README.md` | unfour-cloud-sync-storage | 1 | Keep [in place](../../../crates/unfour-cloud-sync-storage/README.md) |
| `crates/unfour-command-bus/AGENTS.md` | Command Bus Scope | 1 | Keep [in place](../../../crates/unfour-command-bus/AGENTS.md) |
| `crates/unfour-command-bus/README.md` | unfour-command-bus | 1 | Keep [in place](../../../crates/unfour-command-bus/README.md) |
| `crates/unfour-telemetry/README.md` | unfour-telemetry | 1 | Keep [in place](../../../crates/unfour-telemetry/README.md) |
| `design.md` | Unfour UI Design Entry | 1 | Keep [in place](../../../design.md) |
| `docs/agents/EXECUTION_PROTOCOL.md` | Execution and Completion | 1 | Keep [in place](../../agents/EXECUTION_PROTOCOL.md) |
| `docs/agents/START_HERE.md` | Context Map | 1 | Keep [in place](../../agents/START_HERE.md) |
| `docs/architecture/api-command-bus.md` | API CommandBus structure | 1 | Keep [in place](../../architecture/api-command-bus.md) |
| `docs/architecture/bastion-launch-contract.md` | 堡垒机外部连接：内部基础契约 | 1 | Keep [in place](../../architecture/bastion-launch-contract.md) |
| `docs/architecture/cloud-sync-entities.md` | Cloud Sync Entities | 1 | Keep [in place](../../architecture/cloud-sync-entities.md) |
| `docs/architecture/cloud-sync-invariants.md` | Cloud Sync Invariants | 1 | Keep [in place](../../architecture/cloud-sync-invariants.md) |
| `docs/architecture/data-storage.md` | Data Storage | 1 | Keep [in place](../../architecture/data-storage.md) |
| `docs/architecture/database-runtime-profile.md` | Database runtime compatibility | 1 | Keep [in place](../../architecture/database-runtime-profile.md) |
| `docs/architecture/diagnostics.md` | Diagnostics | 1 | Keep [in place](../../architecture/diagnostics.md) |
| `docs/architecture/flow-definition-cloud-sync.md` | Flow Definition Cloud Sync client contract | 1 | Keep [in place](../../architecture/flow-definition-cloud-sync.md) |
| `docs/architecture/flow-v1.md` | Flow V1 | 1 | Keep [in place](../../architecture/flow-v1.md) |
| `docs/architecture/large-file-audit.md` | Large File Audit | 4 | Archive [`docs/archive/engineering/large-file-audit.md`](../engineering/large-file-audit.md) |
| `docs/architecture/package-boundaries.md` | Package Boundaries | 1 | Keep [in place](../../architecture/package-boundaries.md) |
| `docs/architecture/project-structure.md` | Project Structure | 1 | Keep [in place](../../architecture/project-structure.md) |
| `docs/architecture/redis-workbench.md` | Redis 接入设计 | 1 | Keep [in place](../../architecture/redis-workbench.md) |
| `docs/architecture/security-model.md` | Security Model | 1 | Keep [in place](../../architecture/security-model.md) |
| `docs/architecture/shared-ssh-tunnels.md` | 工作区 SSH 隧道 | 1 | Keep [in place](../../architecture/shared-ssh-tunnels.md) |
| `docs/architecture/ssh-transport-boundary.md` | SSH transport and session ownership | 1 | Keep [in place](../../architecture/ssh-transport-boundary.md) |
| `docs/architecture/workspace-bundle.md` | Workspace bundles and encrypted local backups | 1 | Keep [in place](../../architecture/workspace-bundle.md) |
| `docs/archive/README.md` | Documentation Archive | 1 | Keep [in place](../README.md) |
| `docs/archive/agents/CHECKPOINT_REFRESH.md` | Checkpoint Refresh | 4/5 | Keep [in place](../agents/CHECKPOINT_REFRESH.md) |
| `docs/archive/agents/DOCS_AUDIT.md` | Docs Audit | 4/5 | Keep [in place](../agents/DOCS_AUDIT.md) |
| `docs/archive/agents/NEXT_STEPS.md` | Next Steps | 4/5 | Keep [in place](../agents/NEXT_STEPS.md) |
| `docs/archive/agents/OPEN_ISSUES.md` | Open Issues | 4/5 | Keep [in place](../agents/OPEN_ISSUES.md) |
| `docs/archive/agents/PROJECT_MAP.md` | PROJECT_MAP.md | 4/5 | Keep [in place](../agents/PROJECT_MAP.md) |
| `docs/archive/agents/PROJECT_STATE.md` | Project State | 4/5 | Keep [in place](../agents/PROJECT_STATE.md) |
| `docs/archive/engineering/architecture-roadmap-review-2026-11-13.md` | Unfour 架构与后续模块评审 | 4/5 | Keep [in place](../engineering/architecture-roadmap-review-2026-11-13.md) |
| `docs/archive/engineering/architecture.md` | Architecture | 4/5 | Keep [in place](../engineering/architecture.md) |
| `docs/archive/engineering/command-bus.md` | Command Bus | 4/5 | Keep [in place](../engineering/command-bus.md) |
| `docs/archive/engineering/progress.md` | Progress | 4/5 | Keep [in place](../engineering/progress.md) |
| `docs/archive/engineering/security.md` | Security | 4/5 | Keep [in place](../engineering/security.md) |
| `docs/archive/engineering/task-breakdown.md` | Task Breakdown | 4/5 | Keep [in place](../engineering/task-breakdown.md) |
| `docs/archive/engineering/workspace-model.md` | Workspace Model | 4/5 | Keep [in place](../engineering/workspace-model.md) |
| `docs/archive/project/PACKAGE_STATUS.md` | Package Status | 4/5 | Keep [in place](PACKAGE_STATUS.md) |
| `docs/archive/ui/ui-components.md` | Unfour UI Components | 4/5 | Keep [in place](../ui/ui-components.md) |
| `docs/archive/ui/ui-guidelines.md` | UI Guidelines | 4/5 | Keep [in place](../ui/ui-guidelines.md) |
| `docs/archive/ui/ui-layouts.md` | Unfour UI Layouts | 4/5 | Keep [in place](../ui/ui-layouts.md) |
| `docs/archive/ui/ui-refactor-plan.md` | Unfour UI Refactor Plan | 4/5 | Keep [in place](../ui/ui-refactor-plan.md) |
| `docs/archive/ui/ui-tokens.md` | Unfour UI Tokens | 4/5 | Keep [in place](../ui/ui-tokens.md) |
| `docs/mcp/client-setup.md` | Connect Codex, Cursor, or DeepSeek Harness to Unfour MCP | 1 | Keep [in place](../../mcp/client-setup.md) |
| `docs/mcp/codex-setup.md` | Codex MCP Setup | 1 | Keep [in place](../../mcp/codex-setup.md) |
| `docs/mcp/overview.md` | MCP Overview | 1 | Keep [in place](../../mcp/overview.md) |
| `docs/mcp/tools.md` | MCP Tools | 1 | Keep [in place](../../mcp/tools.md) |
| `docs/privacy/telemetry.md` | Desktop Anonymous Usage Telemetry | 1 | Keep [in place](../../privacy/telemetry.md) |
| `docs/release/distribution.md` | Distribution architecture | 1 | Keep [in place](../../release/distribution.md) |
| `docs/release/msix.md` | Microsoft Store MSIX release | 1 | Keep [in place](../../release/msix.md) |
| `docs/release/release-checklist.md` | Release checklist | 1 | Move historical outcomes to their release; retain operator gates here. [Current entry](../../release/release-checklist.md). |
| `docs/release/signing.md` | Signing and release secrets | 1 | Keep [in place](../../release/signing.md) |
| `docs/release/v0.11.0-release-notes.md` | Unfour v0.11.0 | 3 | Keep [in place](../../release/v0.11.0-release-notes.md) |
| `docs/release/v0.12.0-release-notes.md` | Unfour v0.12.0 | 3 | Keep [in place](../../release/v0.12.0-release-notes.md) |
| `docs/release/v0.13.0-release-notes.md` | Unfour v0.13.0 — release notes | 3 | Keep [in place](../../release/v0.13.0-release-notes.md) |
| `docs/release/v0.14.0-release-notes.md` | Unfour v0.14.0 release notes | 3 | Keep [in place](../../release/v0.14.0-release-notes.md) |
| `docs/release/v0.15.0-release-notes.md` | Unfour v0.15.0 release notes | 3 | Keep [in place](../../release/v0.15.0-release-notes.md) |
| `docs/release/v0.16.0-release-notes.md` | Unfour v0.16.0 release notes | 3 | Keep [in place](../../release/v0.16.0-release-notes.md) |
| `docs/release/v0.17.0-release-notes.md` | Unfour v0.17.0 release notes | 3 | Keep [in place](../../release/v0.17.0-release-notes.md) |
| `docs/review/code-review-2026-07-12.md` | Unfour 代码 Review 报告 | 4 | Archive [`docs/archive/engineering/code-review-2026-07-12.md`](../engineering/code-review-2026-07-12.md) |
| `docs/roadmap.md` | Roadmap | 1 | Keep [in place](../../roadmap.md) |
| `docs/store/README.md` | Store listing assets | 1 | Keep [in place](../../store/README.md) |
| `docs/testing/2026-09-14-mcp-diagnostics.md` | MCP diagnostic completion verification — 2026-09-14 | 4 | Archive [`docs/archive/testing/2026-09-14-mcp-diagnostics.md`](../testing/2026-09-14-mcp-diagnostics.md) |
| `docs/testing/2026-09-30-database-page-structural-refactor.md` | DatabasePage structural refactor verification | 4 | Archive [`docs/archive/testing/2026-09-30-database-page-structural-refactor.md`](../testing/2026-09-30-database-page-structural-refactor.md) |
| `docs/testing/2026-09-30-mcp-flow-shell-refactor.md` | MCP cancellation regression and Flow/shell refactor verification | 4 | Archive [`docs/archive/testing/2026-09-30-mcp-flow-shell-refactor.md`](../testing/2026-09-30-mcp-flow-shell-refactor.md) |
| `docs/testing/2026-10-22-mcp-database-p1-security.md` | MCP Database P1 security regressions — 2026-10-22 | 4 | Archive [`docs/archive/testing/2026-10-22-mcp-database-p1-security.md`](../testing/2026-10-22-mcp-database-p1-security.md) |
| `docs/testing/2026-11-15-environment-secret-storage-audit.md` | Environment / Workspace Variable secret storage audit | 4 | Archive [`docs/archive/testing/2026-11-15-environment-secret-storage-audit.md`](../testing/2026-11-15-environment-secret-storage-audit.md) |
| `docs/testing/2026-11-15-mcp-environment-secret-projection.md` | MCP Environment / Workspace Variable secret projection | 4 | Archive [`docs/archive/testing/2026-11-15-mcp-environment-secret-projection.md`](../testing/2026-11-15-mcp-environment-secret-projection.md) |
| `docs/testing/api-command-bus-structural-refactor-2026-11-15.md` | API CommandBus structural refactor verification | 4 | Archive [`docs/archive/testing/api-command-bus-structural-refactor-2026-11-15.md`](../testing/api-command-bus-structural-refactor-2026-11-15.md) |
| `docs/testing/api-curl-import.md` | API Client cURL import — 2026-10-30 | 4 | Archive [`docs/archive/testing/api-curl-import.md`](../testing/api-curl-import.md) |
| `docs/testing/api-execution-snapshot-history-2026-10-15.md` | API execution snapshots and safe history reuse | 4 | Archive [`docs/archive/testing/api-execution-snapshot-history-2026-10-15.md`](../testing/api-execution-snapshot-history-2026-10-15.md) |
| `docs/testing/api-script-diagnostics-redaction-2026-10-15.md` | API script diagnostic redaction | 4 | Archive [`docs/archive/testing/api-script-diagnostics-redaction-2026-10-15.md`](../testing/api-script-diagnostics-redaction-2026-10-15.md) |
| `docs/testing/architecture-health-2026-10-12.md` | 仓库可维护性评估与 Database 重构验证（2026-10-12） | 4 | Archive [`docs/archive/testing/architecture-health-2026-10-12.md`](../testing/architecture-health-2026-10-12.md) |
| `docs/testing/architecture-health-2026-10-13-round-3.md` | 第三轮可维护性重构：API 集合组织与 SSH 任务日志 | 4 | Archive [`docs/archive/testing/architecture-health-2026-10-13-round-3.md`](../testing/architecture-health-2026-10-13-round-3.md) |
| `docs/testing/architecture-health-2026-10-13-round-4.md` | 第四轮可维护性重构：SSH 任务输出生命周期 | 4 | Archive [`docs/archive/testing/architecture-health-2026-10-13-round-4.md`](../testing/architecture-health-2026-10-13-round-4.md) |
| `docs/testing/architecture-health-2026-10-13.md` | 第二轮可维护性重构：Workspace mock 与 Flow 资源校验 | 4 | Archive [`docs/archive/testing/architecture-health-2026-10-13.md`](../testing/architecture-health-2026-10-13.md) |
| `docs/testing/bastion-accessclient-a1-2026-11-10.md` | AccessClient A1：本机只读证据与接入门槛 | 4 | Archive [`docs/archive/testing/bastion-accessclient-a1-2026-11-10.md`](../testing/bastion-accessclient-a1-2026-11-10.md) |
| `docs/testing/bastion-api-terminal-curl-2026-11-17.md` | 已登录终端 curl：API 主程序现场测试 | 4 | Archive [`docs/archive/testing/bastion-api-terminal-curl-2026-11-17.md`](../testing/bastion-api-terminal-curl-2026-11-17.md) |
| `docs/testing/bastion-capability-probe-2026-11-16.md` | 堡垒机 A4 能力检测现场测试（2026-11-16） | 4 | Archive [`docs/archive/testing/bastion-capability-probe-2026-11-16.md`](../testing/bastion-capability-probe-2026-11-16.md) |
| `docs/testing/bastion-curl-729-compatibility-2026-11-17.md` | 堡垒机终端 curl 7.29.0 兼容修复与验证 | 4 | Archive [`docs/archive/testing/bastion-curl-729-compatibility-2026-11-17.md`](../testing/bastion-curl-729-compatibility-2026-11-17.md) |
| `docs/testing/bastion-curl-input-confirmation-2026-11-17.md` | 终端 curl 输入确认与中断兼容修复 | 4 | Archive [`docs/archive/testing/bastion-curl-input-confirmation-2026-11-17.md`](../testing/bastion-curl-input-confirmation-2026-11-17.md) |
| `docs/testing/bastion-curl-latency-2026-11-18.md` | 已登录堡垒机终端 curl 的耗时与验收 | 4 | Archive [`docs/archive/testing/bastion-curl-latency-2026-11-18.md`](../testing/bastion-curl-latency-2026-11-18.md) |
| `docs/testing/bastion-curl-recovery-2026-11-17.md` | 堡垒机终端 curl：阶段诊断与恢复现场验证 | 4 | Archive [`docs/archive/testing/bastion-curl-recovery-2026-11-17.md`](../testing/bastion-curl-recovery-2026-11-17.md) |
| `docs/testing/bastion-field-observation.md` | A1：离线观察一次现有 Xshell 测试会话 | 4 | Archive [`docs/archive/testing/bastion-field-observation.md`](../testing/bastion-field-observation.md) |
| `docs/testing/bastion-keepalive-2026-11-17.md` | 堡垒机临时会话保活现场测试 | 4 | Archive [`docs/archive/testing/bastion-keepalive-2026-11-17.md`](../testing/bastion-keepalive-2026-11-17.md) |
| `docs/testing/bastion-launch-diagnostics-2026-11-16.md` | AccessClient 不支持参数的启动诊断 | 4 | Archive [`docs/archive/testing/bastion-launch-diagnostics-2026-11-16.md`](../testing/bastion-launch-diagnostics-2026-11-16.md) |
| `docs/testing/bastion-offline-handoff.md` | 堡垒机离线验收携带清单（A4 部分验收） | 4 | Archive [`docs/archive/testing/bastion-offline-handoff.md`](../testing/bastion-offline-handoff.md) |
| `docs/testing/bastion-review-2026-11-18.md` | 堡垒机 Task 与 API 缺陷验收（2026-11-18） | 4 | Archive [`docs/archive/testing/bastion-review-2026-11-18.md`](../testing/bastion-review-2026-11-18.md) |
| `docs/testing/bastion-scrt-launch-2026-11-16.md` | AccessClient scrt 入口离线测试包 | 4 | Archive [`docs/archive/testing/bastion-scrt-launch-2026-11-16.md`](../testing/bastion-scrt-launch-2026-11-16.md) |
| `docs/testing/bastion-task-tcp-2026-11-16.md` | 堡垒机 TCP / 临时 SSH Task 主程序现场验收 | 4 | Archive [`docs/archive/testing/bastion-task-tcp-2026-11-16.md`](../testing/bastion-task-tcp-2026-11-16.md) |
| `docs/testing/bastion-temporary-session-foundation-2026-11-10.md` | A2/A3 临时会话基础验证 — 2026-11-10 | 4 | Archive [`docs/archive/testing/bastion-temporary-session-foundation-2026-11-10.md`](../testing/bastion-temporary-session-foundation-2026-11-10.md) |
| `docs/testing/bastion-terminal-task-2026-11-17.md` | 堡垒机已登录终端 Task：现场测试 | 4 | Archive [`docs/archive/testing/bastion-terminal-task-2026-11-17.md`](../testing/bastion-terminal-task-2026-11-17.md) |
| `docs/testing/bastion-transport-curl-separation-2026-11-17.md` | 已登录终端传输与 curl 分层验证 | 4 | Archive [`docs/archive/testing/bastion-transport-curl-separation-2026-11-17.md`](../testing/bastion-transport-curl-separation-2026-11-17.md) |
| `docs/testing/bastion-ux-review-2026-11-16.md` | 堡垒机终端交互修复与复审 | 4 | Archive [`docs/archive/testing/bastion-ux-review-2026-11-16.md`](../testing/bastion-ux-review-2026-11-16.md) |
| `docs/testing/bastion-xshell-url-a2-2026-11-11.md` | A2 Windows 外层启动验证 | 4 | Archive [`docs/archive/testing/bastion-xshell-url-a2-2026-11-11.md`](../testing/bastion-xshell-url-a2-2026-11-11.md) |
| `docs/testing/bastion-xshell-url-offline.md` | Windows A2 离线测试包 | 4 | Archive [`docs/archive/testing/bastion-xshell-url-offline.md`](../testing/bastion-xshell-url-offline.md) |
| `docs/testing/ci-build-warning-cleanup-2026-10-22.md` | CI / Build warning cleanup — 2026-10-22 | 4 | Archive [`docs/archive/testing/ci-build-warning-cleanup-2026-10-22.md`](../testing/ci-build-warning-cleanup-2026-10-22.md) |
| `docs/testing/cloud-sync-ui-refresh.md` | Cloud Sync UI refresh verification | 4 | Archive [`docs/archive/testing/cloud-sync-ui-refresh.md`](../testing/cloud-sync-ui-refresh.md) |
| `docs/testing/collection-environment-exchange.md` | Collection and environment exchange | 4 | Archive [`docs/archive/testing/collection-environment-exchange.md`](../testing/collection-environment-exchange.md) |
| `docs/testing/color-accent-experiment-2026-11-08.md` | C2：中性背景与紫色交互强调 | 5 | Archive [`docs/archive/testing/color-accent-experiment-2026-11-08.md`](../testing/color-accent-experiment-2026-11-08.md) |
| `docs/testing/color-experiment-2026-11-08.md` | Unfour 配色实验 · 2026-11-08 | 5 | Archive [`docs/archive/testing/color-experiment-2026-11-08.md`](../testing/color-experiment-2026-11-08.md) |
| `docs/testing/color-focus-experiment-2026-11-08.md` | C 与紫色焦点微调对比 | 5 | Archive [`docs/archive/testing/color-focus-experiment-2026-11-08.md`](../testing/color-focus-experiment-2026-11-08.md) |
| `docs/testing/core-workflow-ue-2026-11-09.md` | 核心工作流 UE 检查与修复 — 2026-11-09 | 4 | Archive [`docs/archive/testing/core-workflow-ue-2026-11-09.md`](../testing/core-workflow-ue-2026-11-09.md) |
| `docs/testing/database-engine-ownership-audit.md` | Database Engine ownership audit — 2026-09-27 | 4 | Archive [`docs/archive/testing/database-engine-ownership-audit.md`](../testing/database-engine-ownership-audit.md) |
| `docs/testing/database-opengauss.md` | openGauss runtime support verification | 4 | Archive [`docs/archive/testing/database-opengauss.md`](../testing/database-opengauss.md) |
| `docs/testing/database-runtime-profile.md` | Database runtime profile verification | 4 | Archive [`docs/archive/testing/database-runtime-profile.md`](../testing/database-runtime-profile.md) |
| `docs/testing/database-sql-execution-context.md` | Database SQL execution context audit | 4 | Archive [`docs/archive/testing/database-sql-execution-context.md`](../testing/database-sql-execution-context.md) |
| `docs/testing/database-table-export.md` | Single-table export verification | 4 | Archive [`docs/archive/testing/database-table-export.md`](../testing/database-table-export.md) |
| `docs/testing/desktop-account-login-audit-2026-10-28.md` | Desktop account login audit — 2026-10-28 | 4 | Archive [`docs/archive/testing/desktop-account-login-audit-2026-10-28.md`](../testing/desktop-account-login-audit-2026-10-28.md) |
| `docs/testing/desktop-interactions-2026-12-03.md` | 桌面交互验收 · 2026-12-03 | 4 | Archive [`docs/archive/testing/desktop-interactions-2026-12-03.md`](../testing/desktop-interactions-2026-12-03.md) |
| `docs/testing/dsh-mcp-windows-2026-12-03.md` | DSH MCP on Windows, 2026-12-03 | 4 | Archive [`docs/archive/testing/dsh-mcp-windows-2026-12-03.md`](../testing/dsh-mcp-windows-2026-12-03.md) |
| `docs/testing/eslint-warning-cleanup.md` | ESLint warning cleanup / lint hardening | 4 | Archive [`docs/archive/testing/eslint-warning-cleanup.md`](../testing/eslint-warning-cleanup.md) |
| `docs/testing/execution-api-audit-2026-11-15.md` | API execution lifecycle audit — 2026-11-15 | 4 | Archive [`docs/archive/testing/execution-api-audit-2026-11-15.md`](../testing/execution-api-audit-2026-11-15.md) |
| `docs/testing/execution-flow-audit-2026-11-15.md` | Flow execution lifecycle audit — 2026-11-15 | 4 | Archive [`docs/archive/testing/execution-flow-audit-2026-11-15.md`](../testing/execution-flow-audit-2026-11-15.md) |
| `docs/testing/execution-lifecycle-audit-2026-11-15.md` | Execution Lifecycle & Outcome Consistency Audit | 4 | Archive [`docs/archive/testing/execution-lifecycle-audit-2026-11-15.md`](../testing/execution-lifecycle-audit-2026-11-15.md) |
| `docs/testing/execution-ssh-audit-2026-11-15.md` | SSH / SSH Tasks execution outcome audit — 2026-11-15 | 4 | Archive [`docs/archive/testing/execution-ssh-audit-2026-11-15.md`](../testing/execution-ssh-audit-2026-11-15.md) |
| `docs/testing/flow-canvas.md` | Flow Canvas authoring | 5 | Archive [`docs/archive/testing/flow-canvas.md`](../testing/flow-canvas.md) |
| `docs/testing/flow-cloud-sync-live-refresh.md` | Flow Cloud Sync refresh verification | 4 | Archive [`docs/archive/testing/flow-cloud-sync-live-refresh.md`](../testing/flow-cloud-sync-live-refresh.md) |
| `docs/testing/flow-control-authoring.md` | Flow UX phase 2: variables and control flow | 4 | Archive [`docs/archive/testing/flow-control-authoring.md`](../testing/flow-control-authoring.md) |
| `docs/testing/flow-definition-cloud-sync-client.md` | Flow Definition Cloud Sync client verification | 4 | Archive [`docs/archive/testing/flow-definition-cloud-sync-client.md`](../testing/flow-definition-cloud-sync-client.md) |
| `docs/testing/flow-definition-local-sync-foundation.md` | Flow Definition local sync foundation — 2026-10-20 | 4 | Archive [`docs/archive/testing/flow-definition-local-sync-foundation.md`](../testing/flow-definition-local-sync-foundation.md) |
| `docs/testing/flow-desktop-revision-pin.md` | Desktop revision confirmation and conflict cache | 4 | Archive [`docs/archive/testing/flow-desktop-revision-pin.md`](../testing/flow-desktop-revision-pin.md) |
| `docs/testing/flow-editor-preview/README.md` | Flow 编辑器交互预览 | 5 | Archive [`docs/archive/testing/flow-editor-preview/README.md`](../testing/flow-editor-preview/README.md) |
| `docs/testing/flow-final-ux-review.md` | Flow final code-level UX review | 5 | Archive [`docs/archive/testing/flow-final-ux-review.md`](../testing/flow-final-ux-review.md) |
| `docs/testing/flow-history-summary.md` | Flow History summaries — 2026-09-21 | 4 | Archive [`docs/archive/testing/flow-history-summary.md`](../testing/flow-history-summary.md) |
| `docs/testing/flow-http-secret-provenance.md` | Flow HTTP failure secret provenance closure | 4 | Archive [`docs/archive/testing/flow-http-secret-provenance.md`](../testing/flow-http-secret-provenance.md) |
| `docs/testing/flow-mcp-v1.md` | Flow MCP V1 verification | 4 | Archive [`docs/archive/testing/flow-mcp-v1.md`](../testing/flow-mcp-v1.md) |
| `docs/testing/flow-run-experience.md` | Flow Run and History experience | 4 | Archive [`docs/archive/testing/flow-run-experience.md`](../testing/flow-run-experience.md) |
| `docs/testing/flow-runtime-secret-persistence.md` | Flow runtime secret persistence closure | 4 | Archive [`docs/archive/testing/flow-runtime-secret-persistence.md`](../testing/flow-runtime-secret-persistence.md) |
| `docs/testing/flow-v1.md` | Flow V1 verification | 4 | Archive [`docs/archive/testing/flow-v1.md`](../testing/flow-v1.md) |
| `docs/testing/flow-wait-until.md` | Flow Wait Until verification | 4 | Archive [`docs/archive/testing/flow-wait-until.md`](../testing/flow-wait-until.md) |
| `docs/testing/flow-workspace-environment.md` | Flow run environment and Workspace semantics | 4 | Archive [`docs/archive/testing/flow-workspace-environment.md`](../testing/flow-workspace-environment.md) |
| `docs/testing/independent-audit-2026-10-16.md` | Independent global audit — 2026-10-16 | 4 | Archive [`docs/archive/testing/independent-audit-2026-10-16.md`](../testing/independent-audit-2026-10-16.md) |
| `docs/testing/manual-test-cases.md` | Manual Test Cases | 2 | Move historical outcomes to their release; rebuild as reusable manual cases. [Current entry](../../testing/manual-test-cases.md). |
| `docs/testing/mcp-inline-file-mutations-2026-11-08.md` | MCP inline SSH file mutations — 2026-11-08 | 4 | Archive [`docs/archive/testing/mcp-inline-file-mutations-2026-11-08.md`](../testing/mcp-inline-file-mutations-2026-11-08.md) |
| `docs/testing/mcp-metadata-management-2026-11-09.md` | MCP metadata management verification — 2026-11-09 | 4 | Archive [`docs/archive/testing/mcp-metadata-management-2026-11-09.md`](../testing/mcp-metadata-management-2026-11-09.md) |
| `docs/testing/p1-follow-up-2026-10-19.md` | P1 audit follow-up — 2026-10-19 | 4 | Archive [`docs/archive/testing/p1-follow-up-2026-10-19.md`](../testing/p1-follow-up-2026-10-19.md) |
| `docs/testing/playwright.md` | Playwright | 2 | Keep [in place](../../testing/playwright.md) |
| `docs/testing/redis-workbench.md` | Redis workbench verification | 4 | Archive [`docs/archive/testing/redis-workbench.md`](../testing/redis-workbench.md) |
| `docs/testing/release-hardening-2026-11-07.md` | v0.13.0 release hardening — 2026-11-07 | 3 | Archive [`docs/archive/releases/release-hardening-2026-11-07.md`](../releases/release-hardening-2026-11-07.md) |
| `docs/testing/release-verification.md` | Release Verification | 3 | Split into testing/releases/ version records; retain latest status and outstanding acceptance here. [Current entry](../../testing/release-verification.md). |
| `docs/testing/risk-based-test-hardening.md` | Risk-based test hardening — 2026-08-30 | 2/4 | [Risk-based method](../../testing/risk-based-test-hardening.md) and [original audit](../testing/risk-based-test-hardening.md). |
| `docs/testing/secret-backup-storage.md` | Secret storage and encrypted backup verification — 2026-10-09 | 4 | Archive [`docs/archive/testing/secret-backup-storage.md`](../testing/secret-backup-storage.md) |
| `docs/testing/sftp-text-preview-2026-10-30.md` | SFTP read-only text preview — 2026-10-30 | 4 | Archive [`docs/archive/testing/sftp-text-preview-2026-10-30.md`](../testing/sftp-text-preview-2026-10-30.md) |
| `docs/testing/shared-ssh-tunnels.md` | SSH tunnel verification | 4 | Archive [`docs/archive/testing/shared-ssh-tunnels.md`](../testing/shared-ssh-tunnels.md) |
| `docs/testing/sidebar-creation-consistency.md` | Sidebar creation and interaction consistency | 4 | Archive [`docs/archive/testing/sidebar-creation-consistency.md`](../testing/sidebar-creation-consistency.md) |
| `docs/testing/sidebar-local-search.md` | Database and SSH sidebar local search | 4 | Archive [`docs/archive/testing/sidebar-local-search.md`](../testing/sidebar-local-search.md) |
| `docs/testing/ssh-task-first-recall.md` | SSH Task first-recall investigation | 4 | Archive [`docs/archive/testing/ssh-task-first-recall.md`](../testing/ssh-task-first-recall.md) |
| `docs/testing/ssh-task-input-validation-2026-10-22.md` | SSH task input validation and recall | 4 | Archive [`docs/archive/testing/ssh-task-input-validation-2026-10-22.md`](../testing/ssh-task-input-validation-2026-10-22.md) |
| `docs/testing/ssh-task-output-races.md` | SSH Task 输出竞态回归 — 2026-10-13 | 4 | Archive [`docs/archive/testing/ssh-task-output-races.md`](../testing/ssh-task-output-races.md) |
| `docs/testing/ssh-task-reruns.md` | SSH task reruns verification | 4 | Archive [`docs/archive/testing/ssh-task-reruns.md`](../testing/ssh-task-reruns.md) |
| `docs/testing/ssh-task-sensitive-source-locks-2026-10-22.md` | SSH task sensitive source locks | 4 | Archive [`docs/archive/testing/ssh-task-sensitive-source-locks-2026-10-22.md`](../testing/ssh-task-sensitive-source-locks-2026-10-22.md) |
| `docs/testing/ssh-terminal-structural-refactor-2026-11-15.md` | SSH Terminal structural refactor verification — 2026-11-15 | 4 | Archive [`docs/archive/testing/ssh-terminal-structural-refactor-2026-11-15.md`](../testing/ssh-terminal-structural-refactor-2026-11-15.md) |
| `docs/testing/ssh-zmodem-upload.md` | SSH terminal upload verification | 4 | Archive [`docs/archive/testing/ssh-zmodem-upload.md`](../testing/ssh-zmodem-upload.md) |
| `docs/testing/testing-layout.md` | Testing Layout | 2 | Keep [in place](../../testing/testing-layout.md) |
| `docs/testing/ui-c2-final-2026-11-08.md` | C2 UI adoption — November 8, 2026 | 4 | Archive [`docs/archive/testing/ui-c2-final-2026-11-08.md`](../testing/ui-c2-final-2026-11-08.md) |
| `docs/testing/ui-redesign-experiment-2026-11-08.md` | Independent UI redesign — verification record | 5 | Archive [`docs/archive/testing/ui-redesign-experiment-2026-11-08.md`](../testing/ui-redesign-experiment-2026-11-08.md) |
| `docs/testing/ui-shortcuts-tabs-2026-10-29.md` | UI shortcut and tab-close regression verification | 4 | Archive [`docs/archive/testing/ui-shortcuts-tabs-2026-10-29.md`](../testing/ui-shortcuts-tabs-2026-10-29.md) |
| `docs/testing/ui-surface-polish-2026-10-28.md` | Scoped UI surface polish — 2026-10-28 | 4 | Archive [`docs/archive/testing/ui-surface-polish-2026-10-28.md`](../testing/ui-surface-polish-2026-10-28.md) |
| `docs/testing/ui-ue-workspace-leave-2026-11-09.md` | UI/UE 收尾：Flow 离开保护与环境切换一致性 — 2026-11-09 | 4 | Archive [`docs/archive/testing/ui-ue-workspace-leave-2026-11-09.md`](../testing/ui-ue-workspace-leave-2026-11-09.md) |
| `docs/testing/ui-ux-audit-2026-10-13.md` | Desktop UI/UX audit — 2026-10-13 | 5 | Archive [`docs/archive/testing/ui-ux-audit-2026-10-13.md`](../testing/ui-ux-audit-2026-10-13.md) |
| `docs/testing/ui-ux-audit-2026-10-14.md` | Desktop UI/UX round 2 — 2026-10-14 | 5 | Archive [`docs/archive/testing/ui-ux-audit-2026-10-14.md`](../testing/ui-ux-audit-2026-10-14.md) |
| `docs/testing/v0.11.0-rc-openapi-auth-history-2026-10-10.md` | v0.11.0 RC re-review: OpenAPI Auth history matching — 2026-10-10 | 3 | Archive [`docs/archive/releases/v0.11.0-rc-openapi-auth-history-2026-10-10.md`](../releases/v0.11.0-rc-openapi-auth-history-2026-10-10.md) |
| `docs/testing/v0.11.0-rc-readiness-2026-10-09.md` | v0.11.0 scoped RC preparation — 2026-10-09 | 3 | Archive [`docs/archive/releases/v0.11.0-rc-readiness-2026-10-09.md`](../releases/v0.11.0-rc-readiness-2026-10-09.md) |
| `docs/testing/v0.11.0-release-preparation-2026-10-10.md` | v0.11.0 release preparation — 2026-10-10 | 3 | Archive [`docs/archive/releases/v0.11.0-release-preparation-2026-10-10.md`](../releases/v0.11.0-release-preparation-2026-10-10.md) |
| `docs/testing/v0.12.0-rc-checklist.md` | v0.12.0 Standard Release Candidate verification checklist | 3 | Archive [`docs/archive/releases/v0.12.0-rc-checklist.md`](../releases/v0.12.0-rc-checklist.md) |
| `docs/testing/v0.12.0-release-preparation-2026-10-22.md` | v0.12.0 release preparation — 2026-10-22 | 3 | Archive [`docs/archive/releases/v0.12.0-release-preparation-2026-10-22.md`](../releases/v0.12.0-release-preparation-2026-10-22.md) |
| `docs/testing/v0.13.0-rc-final-verification-2026-11-07.md` | v0.13.0 final RC verification — 2026-11-07 | 3 | Archive [`docs/archive/releases/v0.13.0-rc-final-verification-2026-11-07.md`](../releases/v0.13.0-rc-final-verification-2026-11-07.md) |
| `docs/testing/v0.13.0-release-preparation-2026-11-07.md` | v0.13.0 release preparation — 2026-11-07 | 3 | Archive [`docs/archive/releases/v0.13.0-release-preparation-2026-11-07.md`](../releases/v0.13.0-release-preparation-2026-11-07.md) |
| `docs/testing/v0.14.0-release-preparation-2026-11-09.md` | v0.14.0 release preparation — 2026-11-09 | 3 | Archive [`docs/archive/releases/v0.14.0-release-preparation-2026-11-09.md`](../releases/v0.14.0-release-preparation-2026-11-09.md) |
| `docs/testing/v0.15.0-release-preparation-2026-11-19.md` | v0.15.0 release preparation · 2026-11-19 | 3 | Archive [`docs/archive/releases/v0.15.0-release-preparation-2026-11-19.md`](../releases/v0.15.0-release-preparation-2026-11-19.md) |
| `docs/testing/v0.16.0-release-preparation-2026-12-02.md` | v0.16.0 Standard release preparation · 2026-12-02 | 3 | Archive [`docs/archive/releases/v0.16.0-release-preparation-2026-12-02.md`](../releases/v0.16.0-release-preparation-2026-12-02.md) |
| `docs/testing/v0.17.0-release-preparation-2026-12-04.md` | v0.17.0 Standard release preparation · 2026-12-04 | 3 | Archive [`docs/archive/releases/v0.17.0-release-preparation-2026-12-04.md`](../releases/v0.17.0-release-preparation-2026-12-04.md) |
| `docs/testing/windows-bastion-performance-2026-12-01.md` | Unfour Windows 堡垒机性能审计 · 2026-12-01 | 4 | Archive [`docs/archive/testing/windows-bastion-performance-2026-12-01.md`](../testing/windows-bastion-performance-2026-12-01.md) |
| `docs/testing/windows-bastion-performance-round2-2026-12-01.md` | Unfour Windows 堡垒机性能复查 · 2026-12-01 | 4 | Archive [`docs/archive/testing/windows-bastion-performance-round2-2026-12-01.md`](../testing/windows-bastion-performance-round2-2026-12-01.md) |
| `docs/testing/workbench-polish-2026-11-10.md` | Workbench polish verification — 2026-11-10 | 4 | Archive [`docs/archive/testing/workbench-polish-2026-11-10.md`](../testing/workbench-polish-2026-11-10.md) |
| `docs/testing/workspace-bundle.md` | Workspace bundle verification | 4 | Archive [`docs/archive/testing/workspace-bundle.md`](../testing/workspace-bundle.md) |
| `docs/testing/workspace-lifecycle-pending-2026-11-09.md` | Workspace lifecycle pending protection — 2026-11-09 | 4 | Archive [`docs/archive/testing/workspace-lifecycle-pending-2026-11-09.md`](../testing/workspace-lifecycle-pending-2026-11-09.md) |
| `docs/testing/workspace-mcp-permissions.md` | Workspace MCP permissions — 2026-10-10 | 4 | Archive [`docs/archive/testing/workspace-mcp-permissions.md`](../testing/workspace-mcp-permissions.md) |
| `docs/ui/design-system.md` | UI Design System | 1 | Keep [in place](../../ui/design-system.md) |
| `docs/ui/interaction-guidelines.md` | Interaction Guidelines | 1 | Keep [in place](../../ui/interaction-guidelines.md) |
| `docs/ui/redesign-experiment.md` | Graphite / Jade — independent UI experiment | 5 | Archive [`docs/archive/ui/redesign-experiment.md`](../ui/redesign-experiment.md) |
| `docs/user/USER_GUIDE.md` | Unfour User Guide | 1 | Keep [in place](../../user/USER_GUIDE.md) |
| `packages/api-client/AGENTS.md` | API Client Scope | 1 | Keep [in place](../../../packages/api-client/AGENTS.md) |
| `packages/api-client/README.md` | api-client | 1 | Keep [in place](../../../packages/api-client/README.md) |
| `packages/app-shell/AGENTS.md` | App Shell Scope | 1 | Keep [in place](../../../packages/app-shell/AGENTS.md) |
| `packages/app-shell/README.md` | app-shell | 1 | Keep [in place](../../../packages/app-shell/README.md) |
| `packages/command-client/README.md` | command-client | 1 | Keep [in place](../../../packages/command-client/README.md) |
| `packages/database/AGENTS.md` | Database Scope | 1 | Keep [in place](../../../packages/database/AGENTS.md) |
| `packages/database/README.md` | database | 1 | Keep [in place](../../../packages/database/README.md) |
| `packages/ssh-terminal/AGENTS.md` | SSH Terminal Scope | 1 | Keep [in place](../../../packages/ssh-terminal/AGENTS.md) |
| `packages/ssh-terminal/README.md` | ssh-terminal | 1 | Keep [in place](../../../packages/ssh-terminal/README.md) |
| `packages/ui/README.md` | ui | 1 | Keep [in place](../../../packages/ui/README.md) |
| `packages/workspace-core/README.md` | workspace-core | 1 | Keep [in place](../../../packages/workspace-core/README.md) |
| `packages/workspace-environments/README.md` | workspace-environments | 1 | Keep [in place](../../../packages/workspace-environments/README.md) |
| `packages/workspace-local/README.md` | workspace-local | 1 | Keep [in place](../../../packages/workspace-local/README.md) |
| `vendor/russh/README.md` | Russh | 1 | Keep [in place](../../../vendor/russh/README.md) |
| `vendor/russh/UNFOUR_PATCH.md` | russh 0.61.1: verify host keys during rekey | 1 | Keep [in place](../../../vendor/russh/UNFOUR_PATCH.md) |
| `vendor/sqlx-core/UNFOUR.md` | Unfour SQLx transport extension | 1 | Keep [in place](../../../vendor/sqlx-core/UNFOUR.md) |

### Evidence and other documentation attachments

Paths in the first column are under `docs/`. Filename extensions alone do not distinguish documentation from test fixtures. This list includes the archived viewers, captured source text and logs, preview images, product screenshots and Store listing asset. All product/test sources and runtime fixtures stay out of the migration.

| Original attachment under docs/ | Class | Disposition / destination |
| --- | --- | --- |
| `screenshots/api-client.png` | 1 | Keep [in place](../../screenshots/api-client.png) |
| `screenshots/app-overview.png` | 1 | Keep [in place](../../screenshots/app-overview.png) |
| `screenshots/database.png` | 1 | Keep [in place](../../screenshots/database.png) |
| `screenshots/flow-success.png` | 1 | Keep [in place](../../screenshots/flow-success.png) |
| `screenshots/ssh-task.png` | 1 | Keep [in place](../../screenshots/ssh-task.png) |
| `screenshots/ssh-terminal.png` | 1 | Keep [in place](../../screenshots/ssh-terminal.png) |
| `screenshots/workspace-environments.png` | 1 | Keep [in place](../../screenshots/workspace-environments.png) |
| `store/assets/app-icon-300.png` | 1 | Keep [in place](../../store/assets/app-icon-300.png) |
| `testing/artifacts/.gitignore` | 1 | Keep [in place](../../testing/artifacts/.gitignore) |
| `testing/artifacts/color-accent-2026-11-08/api-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/api-B.png`](../testing/artifacts/color-accent-2026-11-08/api-B.png) |
| `testing/artifacts/color-accent-2026-11-08/api-C-accent.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/api-C-accent.png`](../testing/artifacts/color-accent-2026-11-08/api-C-accent.png) |
| `testing/artifacts/color-accent-2026-11-08/api-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/api-C.png`](../testing/artifacts/color-accent-2026-11-08/api-C.png) |
| `testing/artifacts/color-accent-2026-11-08/browser-checks.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/browser-checks.txt`](../testing/artifacts/color-accent-2026-11-08/browser-checks.txt) |
| `testing/artifacts/color-accent-2026-11-08/build.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/build.txt`](../testing/artifacts/color-accent-2026-11-08/build.txt) |
| `testing/artifacts/color-accent-2026-11-08/compare-api-C-C-accent.png` | 6 | Removed derived comparison. Archived viewer [here](../testing/artifacts/color-accent-2026-11-08/index.html). |
| `testing/artifacts/color-accent-2026-11-08/compare-database-C-C-accent.png` | 6 | Removed derived comparison. Archived viewer [here](../testing/artifacts/color-accent-2026-11-08/index.html). |
| `testing/artifacts/color-accent-2026-11-08/contrast.json` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/contrast.json`](../testing/artifacts/color-accent-2026-11-08/contrast.json) |
| `testing/artifacts/color-accent-2026-11-08/database-B.png` | 6 | Removed duplicate. Identical bytes [here](../testing/artifacts/color-experiment-2026-11-08/light/database-B.png). |
| `testing/artifacts/color-accent-2026-11-08/database-C-accent.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/database-C-accent.png`](../testing/artifacts/color-accent-2026-11-08/database-C-accent.png) |
| `testing/artifacts/color-accent-2026-11-08/database-C.png` | 6 | Removed duplicate. Identical bytes [here](../testing/artifacts/color-experiment-2026-11-08/light/database-C.png). |
| `testing/artifacts/color-accent-2026-11-08/detail-api-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/detail-api-B.png`](../testing/artifacts/color-accent-2026-11-08/detail-api-B.png) |
| `testing/artifacts/color-accent-2026-11-08/detail-api-C-accent.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/detail-api-C-accent.png`](../testing/artifacts/color-accent-2026-11-08/detail-api-C-accent.png) |
| `testing/artifacts/color-accent-2026-11-08/detail-api-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/detail-api-C.png`](../testing/artifacts/color-accent-2026-11-08/detail-api-C.png) |
| `testing/artifacts/color-accent-2026-11-08/detail-database-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/detail-database-B.png`](../testing/artifacts/color-accent-2026-11-08/detail-database-B.png) |
| `testing/artifacts/color-accent-2026-11-08/detail-database-C-accent.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/detail-database-C-accent.png`](../testing/artifacts/color-accent-2026-11-08/detail-database-C-accent.png) |
| `testing/artifacts/color-accent-2026-11-08/detail-database-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/detail-database-C.png`](../testing/artifacts/color-accent-2026-11-08/detail-database-C.png) |
| `testing/artifacts/color-accent-2026-11-08/index.html` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/index.html`](../testing/artifacts/color-accent-2026-11-08/index.html) |
| `testing/artifacts/color-accent-2026-11-08/measurements.json` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/measurements.json`](../testing/artifacts/color-accent-2026-11-08/measurements.json) |
| `testing/artifacts/color-accent-2026-11-08/scope-audit.json` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/scope-audit.json`](../testing/artifacts/color-accent-2026-11-08/scope-audit.json) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-accent.css.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-accent.css.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-accent.css.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-accent.spec.ts.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-accent.spec.ts.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-accent.spec.ts.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment-fixtures.ts.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment-fixtures.ts.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment-fixtures.ts.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment.spec.ts.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment.spec.ts.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment.spec.ts.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment.ts.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment.ts.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-experiment.ts.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-focus.css.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-focus.css.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-focus.css.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-focus.spec.ts.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-focus.spec.ts.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-focus.spec.ts.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-ink.css.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-ink.css.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-ink.css.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-legacy.css.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-legacy.css.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-legacy.css.txt) |
| `testing/artifacts/color-accent-2026-11-08/source-archive/palette-neutral.css.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/source-archive/palette-neutral.css.txt`](../testing/artifacts/color-accent-2026-11-08/source-archive/palette-neutral.css.txt) |
| `testing/artifacts/color-accent-2026-11-08/unit-tests.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/unit-tests.txt`](../testing/artifacts/color-accent-2026-11-08/unit-tests.txt) |
| `testing/artifacts/color-accent-2026-11-08/viewer-checks.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-accent-2026-11-08/viewer-checks.txt`](../testing/artifacts/color-accent-2026-11-08/viewer-checks.txt) |
| `testing/artifacts/color-experiment-2026-11-08/api-dark-overview.png` | 6 | Removed derived comparison. Archived viewer [here](../testing/artifacts/color-experiment-2026-11-08/index.html). |
| `testing/artifacts/color-experiment-2026-11-08/baseline-browser-checks.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/baseline-browser-checks.txt`](../testing/artifacts/color-experiment-2026-11-08/baseline-browser-checks.txt) |
| `testing/artifacts/color-experiment-2026-11-08/browser-checks.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/browser-checks.txt`](../testing/artifacts/color-experiment-2026-11-08/browser-checks.txt) |
| `testing/artifacts/color-experiment-2026-11-08/build.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/build.txt`](../testing/artifacts/color-experiment-2026-11-08/build.txt) |
| `testing/artifacts/color-experiment-2026-11-08/dark/api-A.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/api-A.png`](../testing/artifacts/color-experiment-2026-11-08/dark/api-A.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/api-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/api-B.png`](../testing/artifacts/color-experiment-2026-11-08/dark/api-B.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/api-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/api-C.png`](../testing/artifacts/color-experiment-2026-11-08/dark/api-C.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/api-D.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/api-D.png`](../testing/artifacts/color-experiment-2026-11-08/dark/api-D.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/database-A.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/database-A.png`](../testing/artifacts/color-experiment-2026-11-08/dark/database-A.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/database-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/database-B.png`](../testing/artifacts/color-experiment-2026-11-08/dark/database-B.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/database-C.png` | 6 | Removed duplicate. [Identical final C2 screenshot](../../testing/artifacts/ui-c2-final-2026-11-08/database-dark.png). |
| `testing/artifacts/color-experiment-2026-11-08/dark/database-D.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/database-D.png`](../testing/artifacts/color-experiment-2026-11-08/dark/database-D.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/flow-A.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/flow-A.png`](../testing/artifacts/color-experiment-2026-11-08/dark/flow-A.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/flow-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/flow-B.png`](../testing/artifacts/color-experiment-2026-11-08/dark/flow-B.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/flow-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/flow-C.png`](../testing/artifacts/color-experiment-2026-11-08/dark/flow-C.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/flow-D.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/flow-D.png`](../testing/artifacts/color-experiment-2026-11-08/dark/flow-D.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/ssh-A.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/ssh-A.png`](../testing/artifacts/color-experiment-2026-11-08/dark/ssh-A.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/ssh-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/ssh-B.png`](../testing/artifacts/color-experiment-2026-11-08/dark/ssh-B.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/ssh-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/ssh-C.png`](../testing/artifacts/color-experiment-2026-11-08/dark/ssh-C.png) |
| `testing/artifacts/color-experiment-2026-11-08/dark/ssh-D.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/dark/ssh-D.png`](../testing/artifacts/color-experiment-2026-11-08/dark/ssh-D.png) |
| `testing/artifacts/color-experiment-2026-11-08/database-dark-overview.png` | 6 | Removed derived comparison. Archived viewer [here](../testing/artifacts/color-experiment-2026-11-08/index.html). |
| `testing/artifacts/color-experiment-2026-11-08/index.html` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/index.html`](../testing/artifacts/color-experiment-2026-11-08/index.html) |
| `testing/artifacts/color-experiment-2026-11-08/light/api-A.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/api-A.png`](../testing/artifacts/color-experiment-2026-11-08/light/api-A.png) |
| `testing/artifacts/color-experiment-2026-11-08/light/api-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/api-B.png`](../testing/artifacts/color-experiment-2026-11-08/light/api-B.png) |
| `testing/artifacts/color-experiment-2026-11-08/light/api-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/api-C.png`](../testing/artifacts/color-experiment-2026-11-08/light/api-C.png) |
| `testing/artifacts/color-experiment-2026-11-08/light/api-D.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/api-D.png`](../testing/artifacts/color-experiment-2026-11-08/light/api-D.png) |
| `testing/artifacts/color-experiment-2026-11-08/light/database-A.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/database-A.png`](../testing/artifacts/color-experiment-2026-11-08/light/database-A.png) |
| `testing/artifacts/color-experiment-2026-11-08/light/database-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/database-B.png`](../testing/artifacts/color-experiment-2026-11-08/light/database-B.png) |
| `testing/artifacts/color-experiment-2026-11-08/light/database-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/database-C.png`](../testing/artifacts/color-experiment-2026-11-08/light/database-C.png) |
| `testing/artifacts/color-experiment-2026-11-08/light/database-D.png` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/light/database-D.png`](../testing/artifacts/color-experiment-2026-11-08/light/database-D.png) |
| `testing/artifacts/color-experiment-2026-11-08/measurements-dark.json` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/measurements-dark.json`](../testing/artifacts/color-experiment-2026-11-08/measurements-dark.json) |
| `testing/artifacts/color-experiment-2026-11-08/measurements-light.json` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/measurements-light.json`](../testing/artifacts/color-experiment-2026-11-08/measurements-light.json) |
| `testing/artifacts/color-experiment-2026-11-08/scope-audit.json` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/scope-audit.json`](../testing/artifacts/color-experiment-2026-11-08/scope-audit.json) |
| `testing/artifacts/color-experiment-2026-11-08/token-contrast.json` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/token-contrast.json`](../testing/artifacts/color-experiment-2026-11-08/token-contrast.json) |
| `testing/artifacts/color-experiment-2026-11-08/unit-tests.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/unit-tests.txt`](../testing/artifacts/color-experiment-2026-11-08/unit-tests.txt) |
| `testing/artifacts/color-experiment-2026-11-08/viewer-checks.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-experiment-2026-11-08/viewer-checks.txt`](../testing/artifacts/color-experiment-2026-11-08/viewer-checks.txt) |
| `testing/artifacts/color-focus-2026-11-08/api-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/api-B.png`](../testing/artifacts/color-focus-2026-11-08/api-B.png) |
| `testing/artifacts/color-focus-2026-11-08/api-C-violet.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/api-C-violet.png`](../testing/artifacts/color-focus-2026-11-08/api-C-violet.png) |
| `testing/artifacts/color-focus-2026-11-08/api-C.png` | 6 | Removed duplicate. Identical bytes [here](../testing/artifacts/color-experiment-2026-11-08/light/api-C.png). |
| `testing/artifacts/color-focus-2026-11-08/browser-checks.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/browser-checks.txt`](../testing/artifacts/color-focus-2026-11-08/browser-checks.txt) |
| `testing/artifacts/color-focus-2026-11-08/build.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/build.txt`](../testing/artifacts/color-focus-2026-11-08/build.txt) |
| `testing/artifacts/color-focus-2026-11-08/compare-api-C-C-violet.png` | 6 | Removed derived comparison. Archived viewer [here](../testing/artifacts/color-focus-2026-11-08/index.html). |
| `testing/artifacts/color-focus-2026-11-08/compare-database-C-C-violet.png` | 6 | Removed derived comparison. Archived viewer [here](../testing/artifacts/color-focus-2026-11-08/index.html). |
| `testing/artifacts/color-focus-2026-11-08/database-B.png` | 6 | Removed duplicate. Identical bytes [here](../testing/artifacts/color-experiment-2026-11-08/light/database-B.png). |
| `testing/artifacts/color-focus-2026-11-08/database-C-violet.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/database-C-violet.png`](../testing/artifacts/color-focus-2026-11-08/database-C-violet.png) |
| `testing/artifacts/color-focus-2026-11-08/database-C.png` | 6 | Removed duplicate. Identical bytes [here](../testing/artifacts/color-experiment-2026-11-08/light/database-C.png). |
| `testing/artifacts/color-focus-2026-11-08/detail-api-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/detail-api-B.png`](../testing/artifacts/color-focus-2026-11-08/detail-api-B.png) |
| `testing/artifacts/color-focus-2026-11-08/detail-api-C-violet.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/detail-api-C-violet.png`](../testing/artifacts/color-focus-2026-11-08/detail-api-C-violet.png) |
| `testing/artifacts/color-focus-2026-11-08/detail-api-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/detail-api-C.png`](../testing/artifacts/color-focus-2026-11-08/detail-api-C.png) |
| `testing/artifacts/color-focus-2026-11-08/detail-database-B.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/detail-database-B.png`](../testing/artifacts/color-focus-2026-11-08/detail-database-B.png) |
| `testing/artifacts/color-focus-2026-11-08/detail-database-C-violet.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/detail-database-C-violet.png`](../testing/artifacts/color-focus-2026-11-08/detail-database-C-violet.png) |
| `testing/artifacts/color-focus-2026-11-08/detail-database-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/detail-database-C.png`](../testing/artifacts/color-focus-2026-11-08/detail-database-C.png) |
| `testing/artifacts/color-focus-2026-11-08/focus-contrast.json` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/focus-contrast.json`](../testing/artifacts/color-focus-2026-11-08/focus-contrast.json) |
| `testing/artifacts/color-focus-2026-11-08/index.html` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/index.html`](../testing/artifacts/color-focus-2026-11-08/index.html) |
| `testing/artifacts/color-focus-2026-11-08/measurements.json` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/measurements.json`](../testing/artifacts/color-focus-2026-11-08/measurements.json) |
| `testing/artifacts/color-focus-2026-11-08/scope-audit.json` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/scope-audit.json`](../testing/artifacts/color-focus-2026-11-08/scope-audit.json) |
| `testing/artifacts/color-focus-2026-11-08/unfocused-api-C-violet.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/unfocused-api-C-violet.png`](../testing/artifacts/color-focus-2026-11-08/unfocused-api-C-violet.png) |
| `testing/artifacts/color-focus-2026-11-08/unfocused-api-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/unfocused-api-C.png`](../testing/artifacts/color-focus-2026-11-08/unfocused-api-C.png) |
| `testing/artifacts/color-focus-2026-11-08/unfocused-database-C-violet.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/unfocused-database-C-violet.png`](../testing/artifacts/color-focus-2026-11-08/unfocused-database-C-violet.png) |
| `testing/artifacts/color-focus-2026-11-08/unfocused-database-C.png` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/unfocused-database-C.png`](../testing/artifacts/color-focus-2026-11-08/unfocused-database-C.png) |
| `testing/artifacts/color-focus-2026-11-08/unit-tests.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/unit-tests.txt`](../testing/artifacts/color-focus-2026-11-08/unit-tests.txt) |
| `testing/artifacts/color-focus-2026-11-08/viewer-checks.txt` | 7 | Archive [`docs/archive/testing/artifacts/color-focus-2026-11-08/viewer-checks.txt`](../testing/artifacts/color-focus-2026-11-08/viewer-checks.txt) |
| `testing/artifacts/desktop-interactions/api-terminal-timing.png` | 7 | Keep [in place](../../testing/artifacts/desktop-interactions/api-terminal-timing.png) |
| `testing/artifacts/desktop-interactions/flow-relations.png` | 7 | Keep [in place](../../testing/artifacts/desktop-interactions/flow-relations.png) |
| `testing/artifacts/desktop-interactions/wait-attempts.png` | 7 | Keep [in place](../../testing/artifacts/desktop-interactions/wait-attempts.png) |
| `testing/artifacts/flow-shared-successor.png` | 7 | Keep [in place](../../testing/artifacts/flow-shared-successor.png) |
| `testing/artifacts/ui-c2-final-2026-11-08/api-dark.png` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/api-dark.png) |
| `testing/artifacts/ui-c2-final-2026-11-08/api-light.png` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/api-light.png) |
| `testing/artifacts/ui-c2-final-2026-11-08/browser-checks.txt` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/browser-checks.txt) |
| `testing/artifacts/ui-c2-final-2026-11-08/browser-initial-failed.txt` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/browser-initial-failed.txt) |
| `testing/artifacts/ui-c2-final-2026-11-08/build.txt` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/build.txt) |
| `testing/artifacts/ui-c2-final-2026-11-08/database-dark.png` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/database-dark.png) |
| `testing/artifacts/ui-c2-final-2026-11-08/database-light.png` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/database-light.png) |
| `testing/artifacts/ui-c2-final-2026-11-08/lint.txt` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/lint.txt) |
| `testing/artifacts/ui-c2-final-2026-11-08/unit-tests.txt` | 7 | Keep [in place](../../testing/artifacts/ui-c2-final-2026-11-08/unit-tests.txt) |
| `testing/artifacts/ui-redesign-2026-11-08/after/api-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/api-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/after/api-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/api-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/api-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/api-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/api-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/api-light.png`](../testing/artifacts/ui-redesign-2026-11-08/after/api-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/api-save-validation-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/api-save-validation-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/after/api-save-validation-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/database-focus-selected-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/database-focus-selected-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/database-focus-selected-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/database-focus-selected-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/database-focus-selected-light.png`](../testing/artifacts/ui-redesign-2026-11-08/after/database-focus-selected-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/database-sql-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/database-sql-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/database-sql-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/database-sql-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/database-sql-light.png`](../testing/artifacts/ui-redesign-2026-11-08/after/database-sql-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/database-table-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/database-table-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/database-table-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/database-table-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/database-table-light.png`](../testing/artifacts/ui-redesign-2026-11-08/after/database-table-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-branches.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-branches.png`](../testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-branches.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-inspector.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-inspector.png`](../testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-inspector.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-light.png`](../testing/artifacts/ui-redesign-2026-11-08/after/flow-canvas-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/flow-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/flow-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/after/flow-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/flow-inspector-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/flow-inspector-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/flow-inspector-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/flow-inspector-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/flow-inspector-light.png`](../testing/artifacts/ui-redesign-2026-11-08/after/flow-inspector-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/settings-chinese-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/settings-chinese-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/settings-chinese-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/settings-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/settings-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/after/settings-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/sftp-workspace.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/sftp-workspace.png`](../testing/artifacts/ui-redesign-2026-11-08/after/sftp-workspace.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/ssh-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/ssh-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/ssh-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/ssh-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/ssh-light.png`](../testing/artifacts/ui-redesign-2026-11-08/after/ssh-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/ssh-split-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/ssh-split-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/after/ssh-split-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/after/ssh-task-editor.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/after/ssh-task-editor.png`](../testing/artifacts/ui-redesign-2026-11-08/after/ssh-task-editor.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/api-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/api-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/before/api-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/api-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/api-light.png`](../testing/artifacts/ui-redesign-2026-11-08/before/api-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/database-focus-selected-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/database-focus-selected-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/before/database-focus-selected-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/database-focus-selected-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/database-focus-selected-light.png`](../testing/artifacts/ui-redesign-2026-11-08/before/database-focus-selected-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/database-sql-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/database-sql-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/before/database-sql-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/database-sql-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/database-sql-light.png`](../testing/artifacts/ui-redesign-2026-11-08/before/database-sql-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/database-table-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/database-table-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/before/database-table-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/database-table-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/database-table-light.png`](../testing/artifacts/ui-redesign-2026-11-08/before/database-table-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/flow-canvas-branches.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/flow-canvas-branches.png`](../testing/artifacts/ui-redesign-2026-11-08/before/flow-canvas-branches.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/flow-canvas-inspector.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/flow-canvas-inspector.png`](../testing/artifacts/ui-redesign-2026-11-08/before/flow-canvas-inspector.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/ssh-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/ssh-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/before/ssh-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/before/ssh-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/before/ssh-light.png`](../testing/artifacts/ui-redesign-2026-11-08/before/ssh-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/index.html` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/index.html`](../testing/artifacts/ui-redesign-2026-11-08/index.html) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-light.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-save-validation-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-save-validation-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/api-save-validation-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-focus-selected-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-focus-selected-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-focus-selected-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-focus-selected-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-focus-selected-light.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-focus-selected-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-sql-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-sql-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-sql-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-sql-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-sql-light.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-sql-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-table-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-table-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-table-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-table-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-table-light.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/database-table-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-branches.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-branches.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-branches.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-inspector.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-inspector.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-inspector.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-light.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-canvas-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-inspector-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-inspector-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-inspector-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-inspector-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-inspector-light.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/flow-inspector-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/settings-chinese-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/settings-chinese-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/settings-chinese-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/settings-compact.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/settings-compact.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/settings-compact.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/sftp-workspace.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/sftp-workspace.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/sftp-workspace.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-light.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-light.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-light.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-split-dark.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-split-dark.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-split-dark.png) |
| `testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-task-editor.png` | 7 | Archive [`docs/archive/testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-task-editor.png`](../testing/artifacts/ui-redesign-2026-11-08/with-experimental-icons/ssh-task-editor.png) |
| `testing/artifacts/windows-bastion-performance-2026-12-01/native-samples.zip` | 7 | Keep [in place](../../testing/artifacts/windows-bastion-performance-2026-12-01/native-samples.zip) |
| `testing/artifacts/windows-bastion-performance-2026-12-01/round2/final-theme-trace.json` | 7 | Keep [in place](../../testing/artifacts/windows-bastion-performance-2026-12-01/round2/final-theme-trace.json) |
| `testing/artifacts/windows-bastion-performance-2026-12-01/round2/interaction-traces.zip` | 7 | Keep [in place](../../testing/artifacts/windows-bastion-performance-2026-12-01/round2/interaction-traces.zip) |
| `testing/artifacts/windows-bastion-performance-2026-12-01/round2/native-samples.zip` | 7 | Keep [in place](../../testing/artifacts/windows-bastion-performance-2026-12-01/round2/native-samples.zip) |
| `testing/artifacts/windows-bastion-performance-2026-12-01/round2/summary.json` | 7 | Keep [in place](../../testing/artifacts/windows-bastion-performance-2026-12-01/round2/summary.json) |
| `testing/artifacts/windows-bastion-performance-2026-12-01/round2/theme-diagnosis.json` | 7 | Keep [in place](../../testing/artifacts/windows-bastion-performance-2026-12-01/round2/theme-diagnosis.json) |
| `testing/artifacts/windows-bastion-performance-2026-12-01/summary.json` | 7 | Keep [in place](../../testing/artifacts/windows-bastion-performance-2026-12-01/summary.json) |
| `testing/flow-editor-preview/branch-after.png` | 7 | Archive [`docs/archive/testing/flow-editor-preview/branch-after.png`](../testing/flow-editor-preview/branch-after.png) |
| `testing/flow-editor-preview/branch-before.png` | 7 | Archive [`docs/archive/testing/flow-editor-preview/branch-before.png`](../testing/flow-editor-preview/branch-before.png) |
| `testing/flow-editor-preview/failure-after.png` | 7 | Archive [`docs/archive/testing/flow-editor-preview/failure-after.png`](../testing/flow-editor-preview/failure-after.png) |
| `testing/flow-editor-preview/failure-before.png` | 7 | Archive [`docs/archive/testing/flow-editor-preview/failure-before.png`](../testing/flow-editor-preview/failure-before.png) |
| `testing/ui-ux-2026-10-13/flow-after.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-13/flow-after.png`](../testing/ui-ux-2026-10-13/flow-after.png) |
| `testing/ui-ux-2026-10-13/flow-before.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-13/flow-before.png`](../testing/ui-ux-2026-10-13/flow-before.png) |
| `testing/ui-ux-2026-10-13/mcp-after.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-13/mcp-after.png`](../testing/ui-ux-2026-10-13/mcp-after.png) |
| `testing/ui-ux-2026-10-13/mcp-before.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-13/mcp-before.png`](../testing/ui-ux-2026-10-13/mcp-before.png) |
| `testing/ui-ux-2026-10-13/workspace-after.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-13/workspace-after.png`](../testing/ui-ux-2026-10-13/workspace-after.png) |
| `testing/ui-ux-2026-10-13/workspace-before.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-13/workspace-before.png`](../testing/ui-ux-2026-10-13/workspace-before.png) |
| `testing/ui-ux-2026-10-14/clipboard-error.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-14/clipboard-error.png`](../testing/ui-ux-2026-10-14/clipboard-error.png) |
| `testing/ui-ux-2026-10-14/clipboard-recovered.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-14/clipboard-recovered.png`](../testing/ui-ux-2026-10-14/clipboard-recovered.png) |
| `testing/ui-ux-2026-10-14/database-after.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-14/database-after.png`](../testing/ui-ux-2026-10-14/database-after.png) |
| `testing/ui-ux-2026-10-14/database-before.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-14/database-before.png`](../testing/ui-ux-2026-10-14/database-before.png) |
| `testing/ui-ux-2026-10-14/ssh-after.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-14/ssh-after.png`](../testing/ui-ux-2026-10-14/ssh-after.png) |
| `testing/ui-ux-2026-10-14/ssh-before.png` | 7 | Archive [`docs/archive/testing/ui-ux-2026-10-14/ssh-before.png`](../testing/ui-ux-2026-10-14/ssh-before.png) |
