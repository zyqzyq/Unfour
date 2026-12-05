# 堡垒机离线验收携带清单（A4 部分验收）

> Archived 2026-12-05. Completed investigation. Current reference: [SSH and bastion regression baseline](../../testing/integration/ssh-and-bastion.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/bastion-offline-handoff.md).

## 2026-11-18 现场反馈与 Task 修复

现场已确认临时堡垒机登录、SSH Task 复用终端、API 终端 curl 可用，小响应请求
从约 28 秒降至约 8 秒。客户链路的分阶段实测数字仍待补充。

在上述交付之后，Task 源码新增逐段完整确认和握手前取消保护。本机原生 SSH 回归
覆盖中段丢失、同长度篡改、STARTUP 和 READY 前取消。真实 shell 拒绝缺段及不完整的
结束行，真实 PTY 在正常结束与运行中取消后恢复原始 tty。上一版现场 EXE 的验收
记录仅对应当时的交付。Flow 暂缓接入。#7 继续跟踪生命周期、独立通道和文件传输验收，
#3 继续跟踪整体交付和离线部署。

## 2026-11-18 已登录终端 curl 耗时

本轮单文件交付为 `target/bastion-curl-latency/20261118/delivery/unfour.exe`。
原生 Rust 驱动在每行注入 680 ms 的回环 SSH 对照中，小 JSON 的耗时由 28.771 秒降至 8.455 秒。
两版使用同一线上行长度上限；现场请对照响应“耗时”页的确认等待与 curl HTTP 总耗时。
[阶段说明、验证记录及三步现场验收](bastion-curl-latency-2026-11-18.md)。

## 2026-11-17 curl 7.29.0 兼容修复

现场已确认目标机 curl 为 7.29.0。本轮修复旧版忽略 `data-raw` 后发送空正文、能力检测
假通过的问题；同时处理 HTTP 版本、小数秒超时、空代理参数的旧版差异，以及 HTTP 400
误导认证提示。无需升级目标机 curl。旧版真实故障复现、新旧版本集中对照、review 和实际
EXE 验收均已完成，现场业务结果仍待确认。

只带主程序：`target/bastion-curl-compat/20261117-173749/delivery/unfour.exe`。
SHA-256：`DC793A6E544E0794D0895E901ECD1488F5D57E0BB7ECDA862A02F831D2431295`。
原版 7.29.0 与现代 curl 共 14 项兼容对照符合预期；另完成旧 curl + 真 PTY + 生产 HTTP
构造/解析的 JSON 往返。现场集中操作为：一次 curl 能力检测 → 原 JSON POST → 对比业务
响应 → 同终端 `ls`。详细证据、旧版限制、包身份与步骤见
[curl 7.29 兼容验证](bastion-curl-729-compatibility-2026-11-17.md)。

## 2026-11-17 终端传输与 curl 分层检测

本轮仅主程序：`target/bastion-transport-probe/20261117-165314/delivery/unfour.exe`。
SHA-256：`A6DA4D5CA777E6BFE3FB455D2AEA428D3878FB3BEFBCA22E5F5BA73F37102841`。
默认新增独立终端传输检测，curl 检测自动先验证传输与恢复，全部通过后再检测工具。
不安装远端程序；保留此前保活、SSH Task 和 API 修复。集中验证、已知取消/引导边界与
一次现场验收顺序见 [传输与 curl 分层验证](bastion-transport-curl-separation-2026-11-17.md)。

## 2026-11-17 curl 输入确认修复

新现场报告已定位到 BEGIN 与恢复双超时。本轮补齐短输入逐段确认、结束长度校验和
临时子终端中断字符设置，详见 [输入确认修复与现场顺序](bastion-curl-input-confirmation-2026-11-17.md)。
旧包检测成功不代表新现场问题已验收，#7 仍需现场确认。

## 2026-11-17 curl 阶段诊断与恢复

现场无 HTTP 能力检测返回 TIMEOUT，并因恢复未确认锁定终端。本轮修复关联预检恢复、
补充阶段超时和 API 等待/取消收尾；新的主程序、阶段码和现场顺序见
[curl 恢复现场记录](bastion-curl-recovery-2026-11-17.md)。保活已包含，Flow 仍未接入。

## 2026-11-17 保活补充

现场 Xshell 启用 60 秒保活、未启用空闲字符串；VDI 返回后 Unfour 窗口仍在而 SSH
已断开。本轮补齐临时会话协议保活，并修正安全重新协商路径。最新主程序与空闲/VDI
对照步骤见 [保活现场记录](bastion-keepalive-2026-11-17.md)。真实多小时 VDI/堡垒机
策略仍需现场验证，不能用本地缩短时间的测试替代；Flow 仍待接入。

## 2026-11-17 API 终端 curl 补充

本轮增加显式复用已登录终端的 API JSON POST 路径；现场步骤与交付记录见
[终端 curl 验收](bastion-api-terminal-curl-2026-11-17.md)。原 TCP 转发限制仍按检测结果
处理。Flow 临时会话接入和客户现场验证仍未完成，不能据此关闭 #7。

## 2026-11-17 当前进度

现场 Task 的新 exec 通道返回 `login:`，说明额外通道没有继承父终端的交互登录上下文。
本轮补充显式“复用已登录终端”模式、登录提示诊断与独立终端能力检测，继续只交付
**单个 unfour.exe**。使用步骤、模式边界及本地证据见
[已登录终端 Task 现场测试](bastion-terminal-task-2026-11-17.md)。终端模式仅支持 command；
文件传输、API 转发及临时目标 Flow 不因该模式通过而视为完成。#3/#7 仍需现场验收。

## 2026-11-16 前轮进度

最新一轮补齐 TCP 转发检测、协议错误分类和临时目标运行 SSH Task。现场携带
**单个 unfour.exe**，步骤与本地验证见 [TCP/Task 主程序验收](bastion-task-tcp-2026-11-16.md)。
以下能力检测包是上一轮证据；单个 Task 已接入，Flow 的临时目标支持尚未实现。

A1–A3 的最小启动契约和临时终端实现已完成；scrt 兼容包已有用户报告的现场登录成功，
见 [已交付包证据](bastion-scrt-launch-2026-11-16.md)。完整冷/热启动、资产核对、授权/
代理生命周期、exec/退出码、通道复用和 SFTP 能力仍由 [#7](https://github.com/zyqzyq/Unfour/issues/7)
跟踪。本轮新增临时会话内的手动 exec/退出码、额外并发 channel 与 SFTP 往返检测入口，
并与 `10333c2` 的 UX 优化合入新一轮离线包；交付元数据、现场步骤及本地验证状态见
[能力检测现场测试](bastion-capability-probe-2026-11-16.md)，UX 依据见
[交互回归记录](bastion-ux-review-2026-11-16.md)。检测入口不会自动运行；Task 支持以本页最新补充为准。
独立 WinSCP 入口、第二次登录语义、授权到期与 helper 生命周期仍需独立现场证据；
两次新授权启动不代表同一凭据可复用。#3/#7 继续保持开放。

下文保留原携带清单与补证要求；“先补 A1”等描述为 11 月 11 日的执行顺序，不表示
当前生产启动入口仍未实现。

## 2026-11-11 原携带清单

关联 [A4 #7](https://github.com/zyqzyq/Unfour/issues/7)。
2026-11-11 已取得 AccessClient 4.6.15 → Xshell 7 的外层命令行证据。A2 提供按该结构构建的 Windows 外层入口和离线测试包。先按[便携包复现说明](bastion-xshell-url-offline.md)验证合成本机会话，真实网页链路留待 A4。内部临时会话能力见[基础验证报告](bastion-temporary-session-foundation-2026-11-10.md)。

## 先补 A1

按 [一次 Xshell 测试会话的观察步骤](bastion-field-observation.md) 核实工具／权限和离线依赖，
观察末端、交接形式、代理类别和正常关闭后的 helper 行为。只带回合成结构。

携带 [本机证据与最小待补材料](bastion-accessclient-a1-2026-11-10.md)、
[内部边界草案](../../architecture/bastion-launch-contract.md)、
`scripts/bastion/launch-shape.mjs`、合成 fixtures 与测试文件。
工具需要本地 Node.js；若离线机没有 Node，应在批准的准备机运行合成测试，
或按模板手工重建脱敏结构，不要求现场临时下载运行时。
工具不采集进程、不修改关联、不发起连接，也不自动完成 Windows 原始命令行解析。
不得携带真实 URL/票据/密码/原始日志作为开发资料。

A1 补证后，才制定末端配置变更和回滚步骤；本轮没有授权现场直接修改 App Paths 的通用操作指南。
维持网页 → AccessClient 入口，保留原 Xshell；变更前记录非敏感配置形状，
回滚恢复经确认的原末端设置。配置备份如含秘密只留在现场批准位置，不带回仓库。

## A2/A3 完成后准备的包

- 固定提交构建的 Windows 安装包、文件名、版本/架构、SHA-256、构建元数据与测试结果。
- 与该提交匹配的契约文档、独立能力矩阵、必要的离线运行依赖与使用说明。
- 仅在 A1 证明必要且已经打包测试时携带兼容启动器及其校验和。
- 原末端配置的安全回滚说明、已获授权的一次性终端测试目标；文件传输另行授权。
- 一份完全合成的无害上传文件及其 SHA-256，供 SFTP 独立验证。

不要在固定提交尚未确定时填写安装包校验和；不要把开发机测试写成现场验收通过。

## 现场记录模板

记录 Unfour commit/package SHA-256、AccessClient 版本与 LoaderShell SHA-256、
可取得的服务器版本、日期和测试环境别名。每一行独立填 `PASS` / `FAIL` /
`UNSUPPORTED` / `NOT RUN` / `INCONCLUSIVE`，附脱敏依据与最小缺失条件。
`UNSUPPORTED` 必须有明确拒绝或已知产品边界，不能替代未知。

| 场景 | 当前状态 | 所需结果 |
| --- | --- | --- |
| 冷启动、已有实例、UI 未就绪、连续重复启动 | NOT RUN | 正确且各消费一次；记录末端进程退出对代理的影响 |
| 工作区选择/切换/关闭、标签关闭、取消、超时 | NOT RUN | 归属不变、资源清理、无恢复记录/自动重连 |
| 未知/变更主机指纹 | NOT RUN | 指纹检查与约定的临时首次信任策略生效；变更不能自动放行 |
| 终端两条顺序无害命令 | NOT RUN | 仅在一次性目标手工执行，例如 `printf 'fixture-one\n'` 与 `printf 'fixture-two\n'` |
| 终端成功/非零结果 | NOT RUN | 可用隔离子 shell `(exit 0); printf '%s\n' "$?"` 和 `(exit 7); printf '%s\n' "$?"`；不证明 native exec |
| 原生 exec 与可靠 exit-status | NOT RUN | 需独立批准的测试工具/入口与通道；本阶段不新增 Task/Flow 来完成它。无法执行则保留未验证 |
| 第二次登录 | NOT RUN | 区分新授权与同一材料复用，不默认可重用 |
| 并发通道与顺序通道复用 | NOT RUN | 分别授权并记录限制是并发数还是连接生存期总数 |
| WinSCP/SFTP 入口、认证、一次上传与摘要 | NOT RUN | 独立授权；上传合成文件，核对摘要并清理 |
| 到期、代理退出、受控断线 | NOT RUN | 仅一次性会话；记录终态、清理与重新从网页发起的行为 |

额外登录/通道测试不能在客户工作会话中自动探测；不重复连接“试一下”。
执行结果丢失时记 `INCONCLUSIVE`，不要推断远端成功或可安全重试。
将脱敏结果更新到 A4 和总任务 #3；#3 继续保持开放，不由阶段一终端成功关闭。
