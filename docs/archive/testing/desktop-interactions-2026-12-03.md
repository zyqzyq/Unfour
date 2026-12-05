# 桌面交互验收 · 2026-12-03

> Archived 2026-12-05. Historical design or measurement record. Current reference: [design and desktop regressions](../../testing/integration/desktop-performance.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/desktop-interactions-2026-12-03.md).

在 Windows 上使用 Chromium 操作桌面端 React 界面。Flow 使用录制的运行记录，API 使用分段计时样例，SQL 使用工作区历史 fixture 和浏览器剪贴板。

| 场景 | 验收结果 |
| --- | --- |
| Flow 变量 | 两个 API 均提供 `status`。用方向键选择第二个来源，保存后重新打开流程，能定位同一节点。连续查看两层来源再返回，恢复原字段焦点和未保存输入。900px 窗口下可手填长路径。 |
| Flow 关联 | 从分支和汇合点分别查看，只有直接相连的节点和边高亮。退出后选中项与视口变换一致。键盘切换、拖动、选边和边上插入通过。[深色画布](../../testing/artifacts/desktop-interactions/flow-relations.png) |
| Wait Until | 在折叠行直接读出 `pending → pending → ready` 和 `503 → pending → ready`。单行可用 Enter 展开、空格收起。缺失的上游输出和对象内的显式 `null` 分别展示。[运行记录](../../testing/artifacts/desktop-interactions/wait-attempts.png) |
| API 耗时 | 两条样例的四个主阶段各合计 1000 ms。第一条输入占 780 ms，第二条远端执行与回传占 880 ms。展开明细可读 ACK 和 curl 时间。已验证直连、零耗时、缺失字段和窄窗口。[远端执行慢的样例](../../testing/artifacts/desktop-interactions/api-terminal-timing.png) |
| SQL 历史 | 依次展开三条失败记录，复制的错误与原文逐字一致，查询标签保持 1 个。打开第二条后变为 2 个，恢复的 SQL、连接、数据库与 schema 均匹配。 |

## 复跑 Chromium 验收

在仓库根目录运行。命令覆盖以上五项、Flow 画布布局与编辑器预览，以及 SQL 查询结果回归，共 19 个用例。

```sh
pnpm exec playwright test flow-variable-sources.spec.ts flow-relations.spec.ts flow-wait-attempts.spec.ts api-terminal-timing.spec.ts database-history-preview.spec.ts flow-editor-preview.spec.ts flow-canvas-layout.spec.ts database-query-results.spec.ts --workers 1
```

复核时额外验证了手动密钥的子字段遮蔽、含 `}` 的结构化引用、含字面点的键在重开后的编辑，以及轮询摘要中 `"true"` 与 `true` 的区别。三步嵌套分支和镜像流程中，直达结束节点的 SVG 连线均绕开了共享后继卡片。

相关 Vitest 共 26 个文件、296 个用例通过。桌面 TypeScript 检查、生产构建、共享主题 token 和大文件检查通过。Vite 提示有压缩产物超过 500 kB。

原生 Tauri WebView 的焦点与系统剪贴板、真实 SSH 转发的采样数值、真实数据库驱动返回的错误文本，仍需在安装版中确认。
