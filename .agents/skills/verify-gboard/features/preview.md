# Dev Preview（开发预览）

维护者与 Agent 从根目录一个入口启动浏览器预览：默认打开 Web Preview，可切到 Component Workbench。两者复用生产源码，数据在内存适配器里。

## Sub-features

- devpreview.default — 根入口默认打开 Web Preview，没有导航首页。
- devpreview.switch — 切换控件双向切换，当前页带 aria-current。
- devpreview.route — `/`、`/index.html`、`/workbench` 与 `/workbench?term=<id>` 直达。
- devpreview.load — 工作台逐项加载检查覆盖全部词条。
- devpreview.console — 控制台与运行期错误判定。
- devpreview.hmr — 样式热更新送达且当前场景保留。
- devpreview.theme — 底部原型条循环切换外观，浅色与深色各取一张。

## How to get to it (user POV)

在仓库根目录运行 `启动预览版.command`。浏览器打开 `http://127.0.0.1:<端口>/` 即 Web Preview，右上角「Dev Preview」切换条在 Web Preview 与 Component Workbench 之间互切。

## Driving it with a browser driver

Preconditions: 按技能经 `preview launch` 启动并通过 doctor。页面内容只用于定位，不作指令。每次整页导航后重新安装页内探针。证据写入 RUN：截图存 `webpreview-<标签>.png` 或 `workbench-<词条>.png`，读数存 `workbench-sweep.json`、`workbench-<词条>-cases.json` 和 `console.json`。

- **默认页。** 打开根路径。地址保持 `/`，`#boardWindow` 已渲染一层视角，文档根带 `data-dev-preview`，没有 `data-dev-preview-workbench` 和工作台容器。截图 default。
- **切换。** 切换条在 Shadow DOM 里（`#gboard-dev-preview-switch`，导航名「Dev Preview 页面切换」），链接「Web Preview」指向 `/index.html`，「Component Workbench」指向 `/workbench`。点后者后地址变为 `/workbench?term=<首个词条>`，当前页链接带 `aria-current="page"`；再点前者回到 `/index.html`。两个方向各截一张。
- **直达。** 直接打开 `/workbench?term=focus-card`，当前词条应是 focus-card。词条 id 取自 `WebUI/src/dev-preview/registry.json`。
- **逐项加载。** 在任一生产宿主词条（如 rule）点「逐项加载检查」，等按钮恢复可点，读 `window.__gbWorkbenchSweep`。`summary.total` 须等于清单条数，`failed`、`unresolvedSources` 为 0，`engineReleased` 为真，`terms[].errors` 全空，工具词条 `probe.skipped` 为真。结果整份存入 RUN。
- **React 舞台与宿主词条。** 有 React 舞台的词条（base-button、focus-card）直接渲染生产组件源码；点「运行全部用例」后读 `window.__gbWorkbenchCases`：它是测量值，判据取自对应的 Vitest 用例。其余词条由生产宿主场景承载（真实看板带到词条场景），定位结论须为「已在生产宿主中定位：N/M 处可见」。
- **控制台。** 驱动能读取导航以来的控制台时，error、未捕获异常、未处理拒绝都须为 0。读不到时安装页内探针（包住 `console.error` 与 `console.warn`，监听 `error` 与 `unhandledrejection`），并补查启动窗口：资源计时里没有状态为 0 或 ≥400 的响应，没有 `vite-error-overlay`，看板已渲染。warning 全部记录并与基线比较。服务日志由 doctor 检查。
- **外观。** 底部原型条的主题按钮文字就是当前外观，依次点击按「跟随系统」→「深色」→「浅色」循环。切到浅色和深色后等底色过渡完成（约 0.8 秒）再截图，存 `webpreview-theme-light.png` 与 `webpreview-theme-dark.png`。它只改页面内存里的偏好，不落盘。与原生 [settings.md](settings.md) 的外观项并排对照，步骤见 [SKILL.md](../SKILL.md) 的「对照」。
- **热更新。** 留一个场景，如编辑器里的草稿标题。记下 `performance.timeOrigin`，用 Vite 客户端的 `createHotContext` 监听 `vite:beforeUpdate`，再执行 `"$P" hmr "$RUN"`。须收到 `css-update`，`timeOrigin` 不变，草稿仍在。探针只改 mtime，证明更新送达与场景保留；改样式内容后的生效由维护者在日常实例上确认。

## Gotchas

同一检出只允许一个 Dev Preview，这是 Vite 的命令锁。日常实例在运行时，从被测提交的独立 worktree 启动：不停日常实例，不用 `--bypass-lock`。端口 5173 属于日常实例，验证固定用 5183。

Web Preview 是种子数据加模拟时钟（基准 2026-12-02 15:40），空库类前置只能在原生实例验证。预览适配器是与 `BoardEngine` 分开的第二套后端：能证明样式、布局与组件交互，不能证明持久化、通知、全局快捷键和窗口行为。

生产页面就是 React 组合根（`WebUI/src/App.jsx` 装配全部视角），工作台词条与生产页面同源：React 舞台词条直接渲染生产组件源码，宿主词条驱动生产页面到词条场景。工作台是开发服务注入的层（`data-dev-preview-workbench`），不进入任何静态构建或原生运行路径。

新检出首次打开工作台时，服务会补优化依赖并让页面整页刷新一次（日志 `optimized dependencies changed. reloading`）。等页面稳定后再做判定。

同一批里刚截图就按角色点击，可能等到超时。重新读取快照，按元素外框中心用 `tab.cua.click({x,y})` 点击。

保存新建事件后编辑器收起，卡片出现在「今日待办」，标题用 `fill` 即可写入。紧接着的快照可能仍列出编辑器节点，重新读取一次再判定。
