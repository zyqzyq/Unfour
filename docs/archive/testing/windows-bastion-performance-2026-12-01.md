# Unfour Windows 堡垒机性能审计 · 2026-12-01

> Archived 2026-12-05. Historical design or measurement record. Current reference: [design and desktop regressions](../../testing/integration/desktop-performance.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/windows-bastion-performance-2026-12-01.md).

连续切页的 CPU 峰值、首次主题切换的 GPU 时间线和第二轮优化结果见[第二轮复查与回归](windows-bastion-performance-round2-2026-12-01.md)。

基线为 `0f7a7fb97aa7cf53174fc358b54d71d22a4e0b81`（0.15.1），优化版为同一工作树的改动。现场反馈是 4 GB Windows 堡垒机待机 CPU 约 22%、内存约 59%，主题切换和日常操作卡顿。反馈未附采样时长、进程归属、活动会话数或内存指标口径。**真实 4 GB / RDP 的前后差值待实机验收。**

## 已复现的问题与修复

| 优先级、发生条件 | 根因与性能影响 | 实施与验证 | 回归风险及覆盖 |
|---|---|---|---|
| 高，保持已保存的原生 SSH 会话 | 每个 PTY 即使输出缓冲为空也在 16 ms tick 上唤醒。成本随会话数增加。 | 仅在有待发送数据时轮询显示计时器，跳过错过的 tick。两个真实回环 PTY、单线程 Tokio runtime，每轮静默 1 秒的 worker park 为 122/120/118 → 6/7/8。该计数包含回环端与历史任务。 | 检查空闲后首个小回显、超过 16 KiB 的突发输出、会话隔离、关闭。保留传输保活、持久化重试和断线恢复。 |
| 高，访问 SSH 后，无临时会话 | 常驻模块每 500 ms 列表查询后仍发布新数组与事件映射。切回其他页面也有开销。 | 优先由原生 launch 通知唤醒。空列表低频补查，恢复可见时立即读取。React 组件排除初读后的 10 模拟秒，列表读取 20 → 0，子树重新执行 20 → 0。 | 活动临时会话继续 drain 输出。覆盖订阅失败、丢通知补查、并行 launch 与破坏性读取串行化、关闭及重新进入。 |
| 高，刚回显大块 SSH 输出就关闭会话 | 采基线时还发现后台 writer 已取走缓冲但尚未提交 SQLite。关闭路径可能在提交前返回，紧接着读历史缺少末尾。 | 按会话串行取批和落库。优化前 3 轮中有 2 轮关闭后立即读取缺少末尾，优化后相同 3 轮均读到标记。 | 锁只保护该会话的历史写入。网络读取继续在独立路径运行。测试同时检查屏幕输出和历史。 |
| 中高，打开有许多控件的页面切换主题 | 根级 CSS 变量切换让每个控件的颜色过渡同时启动，已有编辑器还会重复注册配色。 | 在新配色绘制的两帧间暂时抑制 CSS 过渡。Monaco 每个 editor API 实例仅注册一次，SQL 在创建前注册，使用主题属性更新。Chromium 开发构建、设置面板、API 与 SQL 编辑器均已挂载，6 次切换观察到的 CSS 过渡数 267/278/242/266/278/266 → 1/0/0/0/0/0。 | 正常悬停/焦点恢复过渡。验证快速反复切换、系统主题、编辑器节点身份、焦点、暗色/亮色、刷新后偏好。 |
| 中高，已有 JSON 响应后继续编辑请求或换主题 | 同一响应的状态栏和正文重复 UTF-8 编码，Pretty 模式重复检测及格式化 JSON。响应越大，同步工作越重。 | 按正文复用字节数和格式化结果。首显加三次修改 URL 的组件测试，解析及编码各 8 → 1；已显示正文后切换主题的 StrictMode 探针，每次正文解析 4 → 0。 | 新响应必须失效缓存。回归检查 Raw、HTTP 错误、无效 JSON、非 ASCII 字节数及新响应替换。 |
| 中，选中正在运行的 Flow 后切走 | 运行详情定时读取继续，250 ms 耗时更新使整块详情再次序列化。 | 模块活动状态传入历史/详情查询。耗时更新仅重绘文本。隐藏 1.2 秒内所选运行详情读取 2 → 0；可见同一运行快照 1 模拟秒的重复序列化 4 → 0。 | 后台运行继续，返回时重取，验证状态从运行中变为已完成，草稿和选择保留。 |
| 中，启动后尚未打开终端 | 壳在空闲时预热 SSH，而终端组件静态引入 xterm。原生 WebView2 首屏实际加载了 366,817 字节的 xterm JS。 | 首个可见终端才加载 TerminalPane，之后保留终端实例与 scrollback。冷启动包大小指未压缩 JS 文件大小。 | 首联承担一次延迟加载。空 SSH 页无 xterm 请求，最终版回环热启动到首条欢迎语单次 1198 ms，含启动转发与 SSH 握手。 |
| 中，仅 Cloud Sync 已就绪时，或事件订阅失败走回退 | 隐藏窗口每 15 秒仍为各工作区读取状态。慢请求可能被下一轮请求反复覆盖；相同结果仍发布新 Context。订阅失败的回退还会反复刷新已挂载的本地查询。 | 仅在可见时轮询展示状态，重用相同状态对象，跳过在途定时请求；恢复时合并补读。单工作区隐藏 60 模拟秒，状态读 4 → 0；不变状态的额外 consumer render 1 → 0；首读延迟 45 秒时工作区列表调用 4 → 1。监听失败时隐藏 30 秒，额外业务读取 2 → 0。 | 保留主动刷新、错误恢复、撤权与清理路径。依旧执行原生同步与 outbox。测试覆盖恢复时已有在途请求。 |
| 低，可见窗口本地版本时钟无变化 | 每次版本检查查询缓存后，仍走失效及 refetch 的遍历，即使零匹配。 | 零匹配时早退。实测一次无变化 tick 的 QueryCache.findAll 调用 3 → 1。 | 保留跨进程 MCP 写入可见性及失效错误的重试。按 workspace/domain 的有效修改仍刷新相应数据。 |

## 审计覆盖与保留的行为

- **后台任务与 IPC**。版本检查为一次延时检查并有近期检查记录，遥测与登录超时也按状态启动。本地数据时钟在可见时 2 秒一次，隐藏时停读、可见/聚焦时补读。原生 Cloud Sync 有提交提示、失败重试与低频周期唤醒，Flow 执行心跳只随运行步骤启动。外部客户端使用 MCP stdio 时还存在独立侧车超时等待，不计入本次未连接 MCP 的桌面样本。
- **模块、订阅和重绘**。API、SSH、Database、Flow 在首次访问后保留页面，工作区切换有独立作用域。API 临时执行路由、活动 SFTP 传输和 SSH 任务仍有条件轮询。SSH 隐藏面板继续接收数据，恢复时补绘。未连接的 Database 首页没有固定 SQL 执行。长列表、大型 Flow 网格、许多后台传输同时活跃时的成本，本次数据没有覆盖。
- **图形路径**。Tauri 配置未发现应用强制 GPU/软件渲染的通用参数。开发机 CDP 实报 ANGLE / NVIDIA GeForce RTX 4070 Ti SUPER / D3D11，GPU 合成与栅格化启用。软件适配器也在枚举结果内，实际渲染路径以 renderer 字段为准。WebView2 浏览器、renderer、GPU 与辅助进程共同记账；DWM 合成整个会话。RDP 的渲染适配器受会话主机策略、驱动、虚拟化和部署方式影响，现场还须查客户端呈现延迟。[Microsoft WebView2 进程模型](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model) · [Microsoft RDS 图形策略](https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-admx-terminalserver#ts-dx-use-full-hwgpu)

## 修改位置

| 范围 | 实际修改的主要文件 |
|---|---|
| 原生 SSH | `crates/ssh-engine/src/ssh.rs`、`ssh/native_supervisor.rs`、`ssh/native_transport.rs`、`ssh/session.rs`（以上三个相对 ssh-engine/src），相关 SFTP/native 生命周期夹具，`crates/unfour-command-bus/src/temporary_ssh_commands/tests/{terminal_idle,forwarding}.rs` 及测试模块注册 |
| Rust 回归夹具 | `crates/unfour-command-bus/src/lib_tests/flow_timeout_race.rs` 显式设置已接受回环连接的阻塞模式，检查请求头完整性，保留 5 秒读取超时。 |
| 终端页面 | `packages/ssh-terminal/src/components/{TemporaryTerminalWorkspace,LazyTerminalPane,TerminalSplitView}.tsx` 与 TemporaryTerminalWorkspace、TerminalPane 回归测试 |
| Flow 与壳 | `packages/app-shell/src/components/DesktopWorkspaceContent.tsx`、`packages/flow/src/{FlowPage,FlowInspector,RunView}.tsx`、`useFlowRuns.ts` 与 FlowPage、RunView 测试 |
| 主题与编辑器 | `packages/ui/src/{theme-internal,editor-theme}.ts`、`styles/theme.css` 与主题测试；`packages/database/src/components/SqlEditorTab.tsx`；`apps/desktop/tests/smoke/workbench-theme.spec.ts`；`docs/ui/design-system.md` 的 Monaco 接入说明 |
| API | `packages/api-client/src/components/{RequestBodyEditor,RequestScriptEditors,ResponseTabs,response-tab-views}.tsx`、`model/api-request-state.ts` 与 ResponseTabs 测试 |
| 桌面查询 | `apps/desktop/src/features/cloud-sync/{CloudSyncProvider.tsx,pollVisibleStatus.ts,useCloudSyncQueryRefresh.ts}`、`local-data/refreshLocalQueries.ts`，CloudSyncProvider、useCloudSyncQueryRefresh、useLocalDataQueryRefresh 测试 |
| 取样与报告 | `scripts/bastion/{measure-desktop.mjs,sample-desktop-processes.ps1,summarize-desktop.mjs}`，本报告与配套数据 |

## 开发机原生采样方法

Windows 10.0.26200，Ryzen 7 7700，16 个逻辑处理器，总物理内存 31.58 GiB，WebView2 158.0.4370.45，页面视口 1920 × 1032 CSS px、缩放倍率 2。使用同配置的 Rust debug 可执行文件、Vite 生产前端及本机回环静态服务。每次启动建立新的应用数据目录、SQLite 工作区和 WebView2 profile，外网代理拒绝连接。调试协议仅用于该次自动化。使用默认图形参数。

1. 启动预热 8 秒后，默认 API 空白页待机 15 秒。向回环 HTTP 服务发送请求，断言响应 200、Monaco 正文已显示，并从原生历史读回这条请求。保留 28,590 字节的合成 JSON，API 页待机 15 秒。
2. 依次切到 SSH、Database、Flow，目标面板出现后等待 1 秒，再各采 15 秒。此组 SSH 无连接，Database 与 Flow 为首页；之前的 API 编辑器仍挂载。真实 PTY、SQLite 和 Flow 执行另作功能与机制验证。
3. 重复 48 轮 API → SSH → Database → Flow，每轮四次真实点击。另在已打开的设置面板完成 12 次亮暗切换。计时从页面收到点击/更改事件开始，模块采到导航已选中且目标标志可见后的下一帧，主题采到目标 `data-theme` 生效后的下一帧。它们是本机 WebView 呈现机会；RDP 编码、网络传输和客户端显示还需现场计时。
4. 读取 Windows 原始进程性能计数器。按父子 PID 归集本实例的 WebView2，每 5 秒更新进程树。同会话 DWM 单列。CPU 为相邻有效样本累计处理器时间差 / 系统时钟差 / 逻辑处理器数，100% 表示整台主机。工作集为采样时各进程 Working Set 的和，包含共享页，不能直接换算成现场的 59%。CPU 峰值为约一秒区间的最大值。只使用场景边界之内、进程集合稳定的成对样本计算 CPU。输出中的 0.00% 受采样精度和四舍五入影响。

## 开发机实测结果

常规模块按旧版 A1 → 新版 B1 → 新版 B2 → 旧版 A2 顺序测量，每次重启应用并使用新 profile。相同视口、输入、版本和采样器。开发机同时承担了部分编译/回归任务，桌面合成负载与内存回收时机会变化。每版本两轮、每个静止场景每轮 15 秒，适合交叉检查代码发现；低于一个百分点的小差值不能用于推算现场 CPU 降幅。

汇总文件含各场景样本数、工作集、CPU 与交互分位数，以及两套原生二进制、前端入口和样本文件的 SHA-256。压缩包保留按时间与 PID 的六份原始记录、临时 SSH 专项采样脚本及原生功能回归夹具。常规四轮每个静止场景实际取得 12–13 个样本。[结构化对比](../../testing/artifacts/windows-bastion-performance-2026-12-01/summary.json) · [原始样本与夹具](../../testing/artifacts/windows-bastion-performance-2026-12-01/native-samples.zip)

每个进程单元格依次是 **平均 CPU %（前 → 后） / 平均工作集 MiB（前 → 后）**。最后一列为同一时间区间内 Unfour 与本实例 WebView2 的合计 CPU 峰值，DWM 单列。

| 场景 | Unfour | WebView2 合计 | 同会话 DWM | 应用峰值 % |
|---|---|---|---|---|
| 默认首页待机 | 0.00 → 0.02 / 61 → 66 | 0.13 → 0.03 / 432 → 434 | 0.70 → 0.71 / 106 → 98 | 2.83 → 0.87 |
| API 已显示 JSON | 0.11 → 0.01 / 65 → 70 | 0.53 → 0.21 / 517 → 513 | 0.94 → 0.96 / 106 → 98 | 6.02 → 2.05 |
| SSH 无连接 | 0.04 → 0.02 / 65 → 70 | 0.06 → 0.03 / 526 → 517 | 0.36 → 1.18 / 105 → 99 | 0.44 → 0.35 |
| Database 首页 | 0.03 → 0.00 / 65 → 70 | 0.09 → 0.04 / 519 → 506 | 0.59 → 0.91 / 105 → 99 | 0.42 → 0.26 |
| Flow 首页 | 0.01 → 0.01 / 65 → 70 | 0.06 → 0.02 / 515 → 505 | 0.45 → 0.91 / 105 → 91 | 0.45 → 0.25 |
| 连续操作，四模块热切换 | 0.22 → 0.20 / 67 → 72 | 5.51 → 6.11 / 648 → 618 | 1.91 → 1.55 / 111 → 91 | 8.09 → 11.63 |
| 在设置中反复切换主题 | 0.02 → 0.03 / 66 → 72 | 6.51 → 1.89 / 728 → 723 | 0.98 → 0.73 / 104 → 91 | 8.36 → 2.85 |

另对已连接的临时堡垒机会话做了旧版、新版各一轮。两版使用同一个本机 SSH 服务器夹具，显示与隐藏各静默 15 秒，分别验证切页前后的键盘输入。可见场景 14/14 个样本，隐藏场景 13/14 个样本。**活动临时 PTY 的持续 CPU 未显示下降**；其输出仍按原频率读取。已保存 PTY 的 Rust 计时器实验与此处是不同连接路径。

| 单个真实回环临时 PTY | Unfour | WebView2 合计 | 同会话 DWM | 应用峰值 % |
|---|---|---|---|---|
| SSH 可见 | 0.01 → 0.01 / 64 → 66 | 1.54 → 1.70 / 480 → 479 | 0.44 → 0.53 / 90 → 90 | 3.93 → 3.75 |
| SSH 已隐藏，显示空 API 页 | 0.02 → 0.01 / 63 → 66 | 0.14 → 0.14 / 471 → 472 | 0.79 → 0.74 / 90 → 90 | 0.45 → 0.53 |

| 操作、每版样本数 | P50 耗时 ms（前 → 后） | P95 ms | 最大 ms | 超过 50 ms 的次数 |
|---|---:|---:|---:|---:|
| 主题切换，24 次，含首次 | 33.7 → 21.0 | 160.7 → 81.8 | 222.7 → 222.7 | 2 → 2 |
| 主题切换，22 次，去除每轮首次 | 31.8 → 21.0 | 39.7 → 23.2 | 41.5 → 25.0 | 0 → 0 |
| 已访问模块切换，384 次 | 15.0 → 17.5 | 25.9 → 25.3 | 44.2 → 49.9 | 0 → 0 |

**两轮都观察到反复切换主题的耗时下降。** 每轮首次切换旧版为 160.7 / 222.7 ms，新版为 222.7 / 81.8 ms，仍有明显停顿。热模块切换的 P50 和连续操作的 CPU 峰值上升，P95 接近，不能据此宣布模块切换提速。连续操作固定点击数，完成一次即开始下一次，每轮吞吐量和采样点数有差异。各页主进程工作集约高 5 MiB，WebView2 工作集变化随页面而异。默认页的两版都没有复现持续 22% CPU。原生资源时序显示旧版两次启动均装载 xterm JS，新版两次均未装载。

## 功能回归

| 路径 | 实际核验 |
|---|---|
| API 请求 / 响应 / 历史 | 原生 WebView2 通过 Send 访问回环 HTTP，显示 200 和 Monaco 正文，原生 `api_history_list` 返回该 URL；经连续切页后仍显示响应。浏览器用例另覆盖请求编辑和历史恢复。 |
| Database 与 Flow | 在隔离工作区，通过界面新建 SQLite 连接，在 Monaco 运行 `SELECT label FROM fixture`，表格显示 `local_read_4701`。用界面创建 Flow、选择该数据库步骤、保存 r1 并运行，在运行详情看到同一值。来回切换两页后两处结果都还在。 |
| SSH 输入 / 会话 / 历史 | 原生临时 SSH 从热启动进入 xterm，真实键盘输入、切到 Flow、返回再输入；回环服务器记录一次认证、两次往返，屏幕恰好两次回执。另在 Rust 单线程夹具中同时建立两个已保存 PTY，核验各自输出、关闭和 SQLite 历史末尾。 |
| 主题 / 隐藏 / 返回 | Chromium 亮暗两套用例覆盖实际设置面板、API 和 SQL 的 Monaco DOM 身份、SQL 结果、焦点色及持久化。另覆盖隐藏 Flow 执行完成、隐藏终端输出恰好回放一次、Cloud Sync 慢读跨越窗口隐藏/恢复、订阅失败与卸载。 |

### 自动化检查

| 检查 | 结果 |
|---|---|
| 桌面 TypeScript、生产前端构建 | 桌面 tsconfig 单独检查通过，`pnpm run build` 通过。Vite 仍提示部分 chunk 超过 500 kB。 |
| ESLint、仓库样式检查 | ESLint 全库 0 个错误，56 个警告。大文件检查无阻断，共享样式 token 检查与 `git diff --check` 通过。 |
| Vitest 全量 | 243 个文件，2,038 / 2,038 通过。首轮新增用例捕获了 Cloud Sync 订阅失败后隐藏窗口的两次额外读取，修复后全量复跑通过。 |
| Playwright Chromium 全量 | 94 / 94 通过，用时约 2.5 分钟。使用原项目配置，单独端口运行。代码仍在变更时的首轮有 3 个 Flow 用例超时，最终全量复跑均通过。 |
| Rust 格式、编译与原生构建 | `cargo fmt --all --check`、`cargo check --workspace --locked --offline` 通过。优化前后各成功构建原生桌面可执行文件用于测量。 |
| Rust 工作区全量 | `cargo test --workspace --locked --offline --no-fail-fast -j 6 -- --test-threads=2` 退出 0。60 个测试目标合计 1,686 通过、0 失败、9 个标记为忽略，涉及外部数据库、平台凭据、POSIX 或人工 QA 等条件。 |

Rust 前两轮在 Windows 上分别遇到过凭据临时目录及 workspace 快照临时 SQLite 文件清理时的共享冲突，两个用例各自单独复跑通过。一次 Flow HTTP 夹具在读取请求头时遇到 `WSAEWOULDBLOCK`。修正该夹具的 socket 模式后，全工作区复跑通过。两处清理冲突的根因尚未确定。

## 复测命令与真实 4 GB 验收

仓库根目录运行以下命令可重放常规模块基准。发布构建使用内嵌前端；debug 可执行文件还需在结果路径后提供同版本的生产 assets 目录。每次使用新的输出文件，在该 Windows 会话中只运行一个 Unfour。将基线和优化版各自的结果分开汇总。

```powershell
node scripts/bastion/measure-desktop.mjs C:/qa/baseline/unfour.exe before-1.json
node scripts/bastion/measure-desktop.mjs C:/qa/optimized/unfour.exe after-1.json
node scripts/bastion/summarize-desktop.mjs before-1.json
node scripts/bastion/summarize-desktop.mjs after-1.json
```

复跑压缩包中的临时 SSH 专项时，在仓库内解压脚本，从仓库根目录执行 `cargo build -p unfour-command-bus --example bastion-loopback`。向 `measure-connected-ssh.mjs` 依次传入 debug exe、对应的生产前端目录和结果文件名。另一个 `native-regression.mjs` 使用 `target/debug/unfour.exe`、`apps/desktop/dist` 和本机回环夹具，覆盖 SQL、Flow 及终端操作。

在同一台堡垒机、同一 RDP 会话条件下交替运行两个发布构建。固定桌面分辨率、缩放、WebView2 版本、GPU 策略、测试工作区、请求正文与 SSH 会话数。每组至少做三轮，区分首次进入和预热后返回。自动化脚本可在有项目开发依赖的 Windows 机器运行；现场只需采集 CPU/工作集时，可复制独立 PowerShell 脚本并传入任务管理器中的主进程 PID。

```powershell
.\sample-desktop-processes.ps1 -AppProcessId 1234 -Seconds 60 > api-idle.jsonl
```

现场需分别记录默认首页、API 有响应、SSH 0/1/多会话、Database 查询结果、Flow 运行中/完成、窗口最小化和恢复。采集主题与模块切换的客户端可见延时、连续操作的最大卡顿，并同时记录整机内存、提交量与硬缺页。若 22% 持续，先定位是 Unfour、哪个 WebView2 子进程、DWM 或同机其他进程，再对对应高占用区间采 CPU/图形跟踪。现场结果到齐前，不能宣布该持续占用已修复。[Microsoft WebView2 性能诊断](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance)
