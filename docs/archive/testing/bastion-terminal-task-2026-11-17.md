# 堡垒机已登录终端 Task：现场测试

> Archived 2026-12-05. Completed investigation. Current reference: [SSH and bastion regression baseline](../../testing/integration/ssh-and-bastion.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/bastion-terminal-task-2026-11-17.md).

## 主程序交付

- unfour.exe (`target/bastion-terminal-task/20261117-104851/delivery/unfour.exe`)，Windows x64，0.14.0 test / standard，73,937,408 字节（约 70.5 MiB）。
- SHA-256：`3ed6302ce2b9f222b3507907b1f983f6e44b53f98800926de543d6f6d37486dc`。
- 校验文件 (`target/bastion-terminal-task/20261117-104851/unfour.exe.sha256`)与机器验证记录 (`target/bastion-terminal-task/20261117-104851/qa/verification.json`)。
- 交付目录仅有主程序，现场按原有运行环境替换；不含安装器、完整离线资源包或测试服务。

## 本轮现场证据

上一版 Task 在同一 SSH 传输上新开 exec 通道，没有继承父终端内的交互登录。
现场运行 `printf 'TASK_BEGIN\n'; ls; ...; exit ...` 后只收到终端标题控制序列和
`login:`，约 15 秒结束为结果未知。没有 BEGIN/END 或退出码，不能记为目标命令成功。
固定 exec 检测未验证目标资产身份；它通过也不证明新通道已进入终端中的目标机。

## 使用步骤

1. 关闭旧版 Unfour，备份并替换主程序，再通过原有堡垒机入口重新启动。
2. 在临时终端完成登录和目标资产选择，手工确认当前机器及目录，停在空闲 shell
   提示符。本轮终端模式适用于具备 `sh`、`stty`、`cat` 的 POSIX shell；登录框、资产菜单、
   数据库交互程序、编辑器及正在运行的前台程序都不是可执行状态。
3. 在能力检测中选择“已登录终端”对应项目，确认当前终端空闲后检测。它在当前终端
   测试命令和退出码，不再另开 exec 通道。通过后终端应恢复手工输入。
4. 创建只含 command 的 SSH Task，名称正常填写，默认连接可留空。先用只读命令
   `printf 'TASK_BEGIN\n'; ls; printf 'TASK_END\n'`，超时设为 20 秒。
5. 运行时选择当前临时节点及“复用已登录终端”模式，确认终端已进入目标机器且空闲。
   应看到开始/目录/结束输出及成功状态。运行期间终端输入被占用；结束后可手工执行
   `printf 'TERMINAL_READY\n'` 检查父终端仍可用。
6. 用单独的 command 步骤 `exit 23` 检查失败退出码。Task 应失败，但父终端不退出。
   后续步骤不得继续执行。工作目录配置只作用于任务子 shell。
7. 在获准的测试会话执行 `sleep 20` 并取消。取消不等于已确认远端进程停止；若无法
   确认终端恢复，界面应要求重新连接，不能自动重试任务或把它记为成功。
8. 复查原生 exec 模式的现场 `login:` 情形：应及时显示登录提示诊断，无可信退出码
   时仍保留结果未知。不要在 Task 输出框提供账号或密码。

仅记录脱敏能力报告、成功/失败及固定错误码。不要带回票据、原始启动参数、用户输入
或客户目录内容。保留原先 API TCP 转发的独立检测流程；本轮不会绕过堡垒机转发策略。

## 模式边界

- 终端模式显式启用，没有原生 exec 失败后自动改用终端的行为。
- 复用当前交互终端，仅支持 command；upload/download 仍需原生 SFTP 能力，不能把
  终端模式检测通过当作文件传输支持。临时目标 Flow 尚未实现。
- 输出经同一个 PTY 返回，stdout/stderr 合流。任务在非交互子 shell 中执行，不继承
  父 shell 未导出的变量、别名或函数；命令 stdin 不用于交互输入。
- 固定且无敏感值的引导行可能被远端 shell 历史记录；任务正文在关闭回显后的协议
  子进程中传递。不能声称客户主机、堡垒机审计或远端程序绝不记录任务内容。
- 任务目标、运行参数及结果仍仅在本机内存保留；关闭临时会话或应用后不恢复运行。
- 能力通过仅描述当次会话的测试结果；目标身份需要使用者在终端确认。

## 构建与验证

本轮没有新增生产依赖。执行仍遵循 adapter → CommandBus → ssh-engine；任务权限、
工作区与变量版本校验适用于两种模式。原 API 省略 executionMode 时仍使用 exec。

| 检查 | 结果 |
| --- | --- |
| 原生 SSH engine | PASS，212 单元/传输测试 + 2 文档测试 |
| 默认 SSH engine | PASS，123 单元测试 + 2 文档测试 |
| 最终固定诊断码 | PASS，新增定向测试 1 项；固定码保留，任意附加文本仍遮盖 |
| CommandBus 临时链路 | PASS，7 项，包含两种模式的 guard 与非法模式拒绝 |
| AppError 契约 | PASS，8 项 |
| 前端 SSH 与 adapter | PASS，56 文件/491 项；最终能力检测恢复结果另有 40 项定向通过 |
| 桌面原生编译 | PASS，最终 `cargo check -p unfour --features ssh-native` |
| 格式/类型/静态检查 | PASS，Rust fmt、TypeScript、ESLint 无错误、diff；大文件检查 0 blocking |
| 真实 shell 协议 | PASS，Unicode/长命令、0/23 退出码、多步骤、后台输出排空、缺 E 的 EOF 不执行 |
| 本机真实 POSIX PTY | PASS，Git Bash + winpty 的正常结束、取消、原 tty 启用 NOFLSH；tty 精确恢复、父 shell 继续、任务正文未进入回显或历史 |
| 独立 review | 已修复输入队列竞态、控制符影响遮盖、后台输出残留、缺 E 执行片段、取消输入残留及诊断码被短秘密替换 |
| 主程序实包 | PASS，Xshell/scrt 两组冷启动、热启动及交叉启动；12 次 UI Task、36 次能力检测；运行输入/输出未写入本地业务库或 WebView 存储 |
| 实包界面 | PASS，已检查模式选择、成功输出与终端能力报告截图 |

实包覆盖 exec 成功、等待取消、登录提示，以及终端成功、退出码 23、等待取消；
运行期间手工输入被阻止，恢复后父终端继续响应。回环服务只处理固定合成指令，
不执行客户命令。完整日志及截图位于交付根目录的 `qa/`。

构建基于 HEAD `10333c2f468f00093190b0b0b66415e5f162501a` 加当前工作区改动。
`build-source-snapshot.json` 保留构建时 93 项变更源码/测试输入的 SHA-256，
`source-snapshot.json` 记录最终状态；构建后仅两个实包验收脚本增加截图保存，
编译输入未改变。独立 review 完成，修复项回归通过，无已知阻断交付的问题。

真实 PTY 有一次立即取消的时序实验未收到恢复标记，证据保留在
`target/bastion-terminal-task/qa/pty-cff0b1de91`。不以正常取消测试通过保证任意远端程序
都可中断；原生传输回归已验证无恢复确认时隔离终端、禁止后续命令、保留结果未知。
最终正常 PTY 证据为 `qa/pty-efbdafeb1c/result.json`，协议源码 SHA-256 为
`920ed2c5bef592c7eb05a1b3d6ff75a65ca9c8b48f4ec88da7e6073c68613f40`。

开发中的首轮桌面检查因并行编辑的中间态变量缺失失败，补齐后最终检查通过。
前端首轮回归暴露旧测试未明确选择 exec 及历史参数编辑保护问题，已修复并重跑通过。
真实 shell 测试脚本初版 Windows 编码/字符串提取问题已修复；无客户命令被重放。

交付目录只含 `unfour.exe`；校验和、验证记录及测试 fixture 留在包外。客户堡垒机、
Linux 目标实际 shell/命令审计策略及授权生命周期仍待现场验收；本机通过不能替代它们。
