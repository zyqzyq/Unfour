# 堡垒机临时会话保活现场测试

> Archived 2026-12-05. Completed investigation. Current reference: [SSH and bastion regression baseline](../../testing/integration/ssh-and-bastion.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/bastion-keepalive-2026-11-17.md).

## 现场反馈与定位

用户确认 Xshell 开启 60 秒保活，没有开启空闲发送字符串；VDI 长时间无操作退出后，
重新进入时原 Unfour 窗口仍在，只有 SSH 断开。代码检查发现临时传输关闭了所有 SSH
保活，且旧安全守卫会在任何重新协商时结束连接。锁定 russh 的默认重新协商时间为
3600 秒，在后续收发时触发。这两个缺口均影响长连接，但没有现场关闭原因，不能
认定它们是每次断线的唯一原因。

## 本轮行为

- 临时传输使用 SSH 协议保活：空闲 60 秒后发送，最多容忍 3 次未回应；任意收到的
  SSH 数据都会重置失活计数。完全没有接收数据时，第 4 个周期判超时，约 4 分钟。
- 心跳由 Rust 传输维护，页面隐藏和 VDI 桌面断开不依赖前端计时器；前提是虚拟机、
  进程和网络仍在运行。虚拟机暂停/休眠或网络中断时不能承诺维持连接。
- 心跳不写 PTY，不发送回车、字符串或业务命令；不会干扰终端 Task 或 API curl。
- 保留传输/认证各 30 秒、PTY 启动 15 秒上限，不恢复普通 SSH 的 3 秒探测策略。
- 保留正常 rekey，逐次校验本轮主机密钥并匹配原连接指纹；密钥不符立即拒绝。
- 断开显示固定错误分类；不自动重新登录、重放堡垒机票据或重跑 Task/POST。

| 固定码 | 含义 |
| --- | --- |
| `TEMPORARY_KEEPALIVE_TIMEOUT` | 未在允许的保活周期内收到 SSH 数据 |
| `TEMPORARY_REMOTE_DISCONNECTED` | 远端主动结束 SSH 传输，具体远端描述不展示 |
| `TEMPORARY_TRANSPORT_CLOSED` | SSH 传输已结束，不能据此猜测网络或授权根因 |
| `TEMPORARY_REMOTE_SHELL_CLOSED` | 远端终端通道结束 |

原主机密钥不匹配与无法验证重新协商的安全码仍优先保留。

## 现场验证

1. 关闭旧版并替换本轮 `unfour.exe`，通过原堡垒机入口重新登录目标机。
2. 确认终端可输入，然后切到 API 页面；不运行定时输出命令，不用回车维持活跃。
3. 第一轮保持 VDI 在线空闲超过原来常见断线时长，至少跨过一小时重新协商周期。
4. 第二轮正常断开 VDI 桌面客户端，重新进入后检查原应用、原终端是否仍在。记录
   断开/返回时间、是否虚拟机暂停或网络切换，以及是否需要再次授权登录。
5. 返回终端执行一个获准的只读命令；再运行已登录终端 SSH Task 和 JSON POST，确认
   保活和重新协商没有插入输入、制造额外登录或破坏终端恢复。
6. 若仍掉线，记录界面断线提示（有错误码时一并记录）、发生时间、空闲时长和 VDI 状态。不要带回真实票据、
   用户名、客户地址或原始终端日志；不得直接重发结果不确定的 POST。

客户端心跳不能替代堡垒机授权续期，也不保证绕过服务端强制会话时长。

## 验证与交付

| 检查 | 结果 |
| --- | --- |
| SSH native 全量 | PASS：239 项 + 2 项文档测试 |
| SSH 默认特性全量 | PASS：124 项 + 2 项文档测试 |
| 保活专项 | PASS：5 项，真实 TCP 下加速时钟验证多轮心跳、无响应、慢认证/PTY、关闭及诊断优先级 |
| rekey 最终专项 | PASS：7 项，包含同队列屏障确认真实重协商完成、原终端继续使用、单次认证及失效 pin 拒绝 |
| CommandBus 临时会话集成 | PASS：8 项，包含 setup/connected rekey、原转发流前后往返、取消回收、Task/API curl |
| API 执行确认边界 | PASS：1 项，使用刚编译的 CommandBus 测试二进制运行 `api_terminal` 过滤器 |
| 前端诊断与生命周期 | PASS：20 + 15 项，TypeScript、ESLint 通过 |
| 格式、diff、文件规模 | PASS：格式和 diff 检查通过，文件规模检查无阻断 |

日志在 `target/bastion-keepalive/qa/`。初轮旧 CommandBus 测试仍断言任何 rekey
必须断线，已按新契约替换。取消测试先后发现监听器异步关闭与 Windows 拒绝连接耗时
问题：独立测得已关闭的本机端口返回 10061 需约 2.063 秒，故最终分别检查代理已消费
取消信号和有界的连接拒绝。中间失败日志保留，以上结果来自最终通过的执行。
一次 API 过滤器未命中测试，已用正确过滤器补验，不把零项执行算作验证通过。

独立 review 未发现剩余阻断问题。原锁定 `russh` crate 的 82 个文件已逐一核对，
仅 `src/client/mod.rs` 存在说明中的修改；原始归档、许可证与本地补丁校验记录见
`target/bastion-keepalive/qa/vendor-review.json` 和
[补丁来源说明](../../../vendor/russh/UNFOUR_PATCH.md)。

## 实际主程序验收与交付

交付目录：`target/bastion-keepalive/20261117-135736/delivery/`，其中只有
`unfour.exe`，74,193,408 字节；没有附带 MCP sidecar、测试服务器或完整安装包。
版本为 `0.14.0 / test / standard`，基于 `10333c2f468f00093190b0b0b66415e5f162501a`
及当前未提交源码。构建前后与实包验收后的 224 项源码输入校验一致，快照保存在
同级 `build-source-snapshot.json`；完整证据索引见 `verification.json`。

SHA-256：

```text
6EAA0E08BD325B1ED9A6070E3631C3C7B645B7AFDC805B8E5404CAD5E3D0F32C
```

以下检查使用上述交付 EXE、隔离的数据库/WebView 目录和纯本机合成服务器，外部
HTTP 请求被阻断：

- **PASS**：Xshell 兼容入口冷/热启动和 SecureCRT 热启动；SecureCRT 兼容入口
  冷/热启动和 Xshell 热启动。两轮 Task/API curl、手动能力检测、取消、终端恢复及
  敏感数据持久化哨兵扫描均通过，日志为 `qa/windows-xshell.log`、`qa/windows-scrt.log`。
- **PASS**：Xshell 冷启动轮使用实际 60 秒保活配置，隐藏 SSH 页面并空闲 130 秒；
  测试服务器 75 秒无流量即断开，rekey 时间缩短为 10 秒。空闲期间无 PTY 输入、
  无 resize、无第二次认证或替换 shell；返回后原终端仍完成输入回显。截图为
  `qa/xshell-keepalive.png`，已人工查看。

真实客户环境的多小时空闲与 VDI 断开仍为待现场验证，不能用本地缩短时间的重新
协商测试替代。虚拟机休眠/暂停、网络中断和堡垒机强制授权到期不属于心跳可保证的
持续连接条件；本轮不自动重连或重发业务请求。
