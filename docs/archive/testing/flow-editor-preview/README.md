# Flow 编辑器交互预览

> Archived 2026-12-05. Historical design or measurement record. Current reference: [design and desktop regressions](../../../testing/integration/desktop-performance.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/flow-editor-preview/README.md).

| 同一场景 | 改前 | 改后 |
| --- | --- | --- |
| 分支全图，选中「服务已就绪？」 | [![改前分支](branch-before.png)](branch-before.png) | [![改后分支](branch-after.png)](branch-after.png) |
| 失败侧栏，选中「等待服务就绪」 | [![改前运行详情](failure-before.png)](failure-before.png) | [![改后最近运行](failure-after.png)](failure-after.png) |

## 本机启动

在对应 worktree 根目录运行命令。两个预览可以同时打开。

| 版本 | PowerShell 命令 | 浏览器入口 |
| --- | --- | --- |
| 改后，`flow-editor-preview` | `pnpm --filter @unfour/desktop dev --host 127.0.0.1 --port 1427` | [打开改后预览](http://127.0.0.1:1427/flow-preview.html) |
| 改前，`flow-editor-before` | `pnpm --filter @unfour/desktop dev --host 127.0.0.1 --port 1426` | [打开改前对照](http://127.0.0.1:1426/flow-preview.html) |

## 点击路径

1. 打开预览，点击左侧「发布就绪检查」。选中「服务已就绪？」后点「适应画布」。点左侧已激活的 Flow 图标可以收起资源列表，得到截图里的视野。
2. 在改后版选中「等待服务就绪」，点侧栏「最近运行」。首屏显示记录版本 r3、失败、1248 ms 和探针返回的 `Readiness probe timed out`。展开「完整步骤 JSON」能看到两次探测。切到「等待流量稳定」可以看到「此次未执行此步骤」。
3. 切回「配置」，改一下步骤名称，再往返一次「最近运行 / 配置」查看草稿。点「适应画布」，将指针移到「不满足」的连线，点出现的 `+`，再在菜单中选「等待」。也可用 Tab 聚焦连线及按钮，按 Enter 打开菜单。
4. 拖动一个节点后点「整理画布」。手动拖过的点位保存在当前浏览器，以工作区和 Flow 区分。其他节点根据分支重新排列。

在 900 × 760 的窗口里，按「运行历史 → 失败记录 → 定位：等待服务就绪 → 修改此步骤」进入该节点，再切「最近运行 → 配置」和在线上插入。资源列表展开时，侧栏位于画布下方。改前版使用同一条运行历史查看失败详情。

## 对照口径

- 基线为 `zyqzyq/Unfour` 的 `main@77ec789d`。改前 worktree 停在 `aab0631c`，这个提交只增加浏览器预览入口和测试记录。两版截图均为 1680 × 900、简体中文、Unfour 浅色主题、相同的资源栏状态。
- 数据沿用现有部署就绪测试的 API 探针，增加了真假路径、共同后继及一次固定的失败记录。探针 HTTP 状态为 200，响应体中的服务状态为 `failed`，命中步骤的失败条件。浏览器刷新可以恢复演示定义，拖动坐标会保留。此记录由 fixture 提供，本轮没有向部署服务发起请求。
- 交互参考了 Dify 1.20.0 的节点侧栏切换和连线上插入方式。界面使用 Unfour 的模式切换、菜单、状态徽标与主题。 [节点面板](https://github.com/langgenius/dify/blob/1.20.0/web/app/components/workflow/nodes/_base/components/workflow-panel/index.tsx) · [边上插入](https://github.com/langgenius/dify/blob/1.20.0/web/app/components/workflow/custom-edge.tsx)

## 验证结果

- Chromium 在 900 × 760 窗口完成失败定位、查看记录、展开 JSON、切回草稿、从不满足出口插入并保存到 r4。新步骤继续指向原失败节点，满足出口仍指向「等待流量稳定」。[窄窗口回归](../../../../apps/desktop/tests/smoke/flow-editor-preview.spec.ts)
- 实际鼠标覆盖两种出口、从长弯线斜穿空白到按钮、进入菜单后选择。键盘覆盖 Tab、Enter、Escape 与焦点回到触发按钮。另验证拖动后整理并刷新，坐标仍然保留。[连线回归](../../../../apps/desktop/tests/smoke/flow-canvas.spec.ts) · [布局回归](../../../../apps/desktop/tests/smoke/flow-canvas-layout.spec.ts)
- Flow 与浏览器 mock 的 229 项单测通过，桌面 TypeScript、前端构建和大文件检查通过。额外单独对整个 Flow 包运行 `tsc` 会报告 110 条既有诊断，与基线逐项一致。
