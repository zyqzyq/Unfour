# C 与紫色焦点微调对比

> Archived 2026-12-05. Historical design or measurement record. Current reference: [design and desktop regressions](../../testing/integration/desktop-performance.md). [Source at 58787930](https://github.com/zyqzyq/Unfour/blob/587879303b98e8e16b289cf9c8c3464888e8c972/docs/testing/color-focus-experiment-2026-11-08.md).

> 历史比较记录：后续已采用 C2（C 中性底色＋浅色紫色交互强调；深色保留 C）。
> 临时 URL 配色切换已移除；以下分支状态、预览方式与结论均保留实验当时语境。
> 本文和截图用于历史对比，当前规范见[设计系统](../../ui/design-system.md)。

日期：2026-11-08。分支：`codex/ui-redesign-experiment`。未提交、未合并。

[打开 B / C / C+ 对比页](artifacts/color-focus-2026-11-08/index.html)。

C+ 在 C 的基础上，仅把浅色 `--u-color-focus` 从 `#4452b4` 改为 B 的 `#7640cd`。
大面积背景、文字、主按钮、选中填充、语法文字、语义状态、布局和图标均保留 C。
原有 B、C 及上一轮对比资料完整保留；D 不参与本轮比较。

焦点令牌沿用原有组件消费方式：影响输入框焦点边框、当前结果单元格轮廓、
Monaco 光标/括号边界，以及共用该令牌的分割线悬停提示。
数据库 active cell 的边框原本就会持续显示，失去键盘焦点不会自动清除它。
本轮没有改变这些交互行为。

## 临时切换

- B：`?palette=B`
- C：`?palette=C`
- C+：`?palette=C&focus=violet`

在现有开发地址后使用对应查询参数并刷新；请先保存正在编辑的内容。
通过原设置选择浅色。深色 C+ 与原 C 完全相同，继续沿用已有主题持久化。
查询参数不写入存储，也没有增加正式主题管理入口。

## 比较条件与证据

使用真实 React 工作台和同一套隔离浏览器测试数据，固定 1440×900、1× 像素比例。
API 点击 Send 显示相同 200 响应，URL 保持焦点；Database 在 Monaco 编辑后点击 Run All，
显示相同五行数据并选中相同单元格。局部图直接从运行页面截图裁切。
这些截图用于比较前端配色，不验证真实数据库、SSH 或原生 Tauri 执行。

不透明焦点色对 9 个常用表面的最低对比度：C 浅色 4.72:1，C+ 浅色 4.34:1，
均高于本次非文字焦点色检查的 3:1；深色保持 4.99:1。
此项只计算原始颜色配对，不代表对所有透明焦点环的完整无障碍认证。
[焦点色计算与源文件哈希](artifacts/color-focus-2026-11-08/focus-contrast.json)。

本轮开始前保存了两个接入文件和所有 184 个已有改动文件的哈希：
`docs/testing/artifacts/color-focus-2026-11-08/baseline/manifest.json`。
该 `baseline/` 目录仅保留为原工作区的本地恢复副本，不纳入 Git 交付。
旧候选 CSS 与截图未覆盖。

## 检查结果

- 生产构建及 TypeScript：PASS，保留已有大 chunk 提示。
- 共享 UI 单测：15 个文件、68 项 PASS。
- 浏览器比较回归：1 项矩阵测试 PASS，包含 B/C/C+ 三个独立上下文。
- 6 张完整页面、6 张页面直接裁切局部图，以及 4 张补充失焦图已归档。
- C/C+ 共享应用 tokens 仅 `--u-color-focus` 及其既有别名 `--focus` 不同；深色完全一致。
- B/C/C+ 控件位置、字体、尺寸、间距、圆角一致。
- 已挂载编辑器的浅色→深色→浅色切换通过，光标、括号边界及画布颜色正确。
- ESLint、共享 token 规则、`git diff --check`：PASS。
- 对比查看器的 12 张主要图片、场景切换、全图/局部、三方案总览、叠加比较：PASS。

失焦后 Monaco 仍可能保留焦点色驱动的位置提示，本轮没有把“失焦截图逐像素完全相同”
作为结论；具体像素差异范围保存在测量文件中。截图中没有改变原组件的提示行为。

证据：[构建日志](artifacts/color-focus-2026-11-08/build.txt)、
[单测日志](artifacts/color-focus-2026-11-08/unit-tests.txt)、
[浏览器日志](artifacts/color-focus-2026-11-08/browser-checks.txt)、
[测量结果](artifacts/color-focus-2026-11-08/measurements.json)、
[本轮修改范围核对](artifacts/color-focus-2026-11-08/scope-audit.json)。

本轮未重新抽查 SSH/Flow 浅色及原生 Tauri 窗口；代码改动限定于共享配色实验接入。
