# Store listing assets

This folder holds Microsoft Store listing assets. It is not part of the Tauri
or MSIX package. Do not copy these files into `apps/desktop/src-tauri/icons/`
or change packaging to consume them.

## App icon

`assets/app-icon-300.png` is the Microsoft Store listing icon:

- exactly 300 × 300 px
- PNG with the current Unfour logo, transparent corners, and existing margins
- generated from `apps/desktop/src-tauri/icons/icon.png` (512 × 512), not from
  a smaller tile asset

Do not redesign the logo or add text, shadows, backgrounds, or other decoration.

## Screenshots

Store screenshots must show the real Unfour desktop UI. Do not use AI-generated
interface mockups.

Recommended capture format:

- 1920 × 1080 PNG
- actual product windows, not redesigned marketing art

## Desktop upload order and image titles

Use the same seven Windows captures from Unfour v0.19.0 for both locales.
The first run shows a paid order. The last two screenshots follow a pending
order through the API tests and the recorded Flow decision.

| Order | PNG | English title | 简体中文标题 |
| --- | --- | --- | --- |
| 1 | [app-overview.png](../screenshots/app-overview.png) | API, SSH and Database in One Flow | 一个工作流串联 API、SSH 与数据库 |
| 2 | [api-client.png](../screenshots/api-client.png) | API Debugging and Automated Tests | API 调试与自动化测试 |
| 3 | [ssh-terminal.png](../screenshots/ssh-terminal.png) | SSH Terminal and SFTP File Manager | SSH 终端与 SFTP 文件管理 |
| 4 | [database.png](../screenshots/database.png) | SQL Editor and Database Queries | SQL 编辑与数据库查询 |
| 5 | [ssh-task.png](../screenshots/ssh-task.png) | Multi-Step SSH Task Automation | 多步骤 SSH 任务自动化 |
| 6 | [workspace-environments.png](../screenshots/workspace-environments.png) | Reusable Environment Variables | 环境切换与变量复用 |
| 7 | [flow-success.png](../screenshots/flow-success.png) | Flow Branches and Execution Details | 条件分支与工作流执行详情 |

The [Microsoft Store desktop screenshot requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/screenshots-and-images)
allow up to 10 desktop PNGs, at least 1366 × 768 pixels and at most 50 MB each.
Keep each localized caption within 200 characters. Upload the same files in
the same order on each language page and enter the corresponding captions.

The SSH captures show the Demo Lab host through a loopback connection.
They show remote browsing and command results. They do not test file transfers
or ordinary-user permissions.

## Shared source

Store listing, README, and the website should reuse the same real product
assets. Prefer `docs/screenshots/` for UI captures and
`apps/desktop/src-tauri/icons/icon.png` as the logo master. Do not maintain a
second generated or AI-drawn set for Store, GitHub, or unfour.dev.
