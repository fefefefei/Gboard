---
status: accepted
---

# v0.2 采用原生 Liquid Glass 外壳并保留 WebUI

2026-12-04，用户在 [#27](https://github.com/fefefefei/Gboard/issues/27) 的双方案实机原型验收后明确选择 A：「实机验收：A！必须 A」。v0.2 延续 [ADR-0003](./0003-appkit-host-with-wkwebview-ui.md) 的 AppKit `NSPanel` 与透明 `WKWebView`，在 macOS 26+ 使用 `NSGlassEffectView` 承担外壳材质；最低兼容基线保留 macOS 15，低版本使用降级材质。既有 WebUI 控件与定制动效继续复用，不整体迁移 SwiftUI。

选择 A 的直接依据是用户的实机视觉验收。工程依据是原型已验证原生玻璃外壳可以包裹现有 WebUI，得到该外壳无需重写 Perspective Dock、Alert Switch、Tag Picker、长按确认、礼花与退场补位。B 的最小样本展示了原生内部玻璃控件，但未完成这些定制动效的等价移植，因此不能据此给出全量迁移工期或性能收益。

原型作为主证据保留在 [codex/prototype-27-liquid-glass](https://github.com/fefefefei/Gboard/tree/codex/prototype-27-liquid-glass)，固定提交为 [f9cab4f](https://github.com/fefefefei/Gboard/commit/f9cab4f)。主线只记录已接受决策，不合并抛弃式原型。本 ADR 记录 v0.2 目标路线，不表示 v0.1.1 生产宿主已经接入玻璃外壳。

## Consequences

- 原生外壳负责 Liquid Glass；WebUI 内部控件继续使用现有 CSS 材质，不会自动获得系统玻璃效果。v0.2 接入外壳时去掉 WebUI 最外层遮挡玻璃的底色，保持透明合成边界，并保留 v0.1.1 禁用原生宿主内整窗 CSS backdrop-filter 的约束。
- 保留 macOS 15 是支持目标，不是已完成的兼容性验收。本轮运行环境为 macOS 27.2.1；macOS 15 的降级材质、macOS 26 的原生玻璃以及长期透明稳定性仍须在发布前实机验证。
- Spotlight 风格原位呼出与退回桌面的实现继续由 AppKit 宿主承担。原型使用的缩放比例和弹簧参数只用于受控比较，最终参数另行规格化。
- 2026-12-05 用户反馈退回停顿。窗口测试复现了内容几乎静止后仍等待约 `480` ms 才降层的空档；弹簧稳定判定改用屏幕像素位移、像素速度和透明度差，避免等待不可见的数值尾部。缩放命中层按玻璃的实际变换计算可见边界，不能继续沿用未缩放窗口边框的几何。
- 2026-12-05 用户继续验收后要求更接近 Spotlight 的聚焦与失焦观感。此反馈取代 #35 中「弹簧稳定后降层」的时序：退回进入收尾阶段时降层，缩放继续收稳，以运动掩盖玻璃采样背景随层级切换产生的突变。呼出与退回复用同一组更接近临界阻尼的弹簧参数，原位缩放与透明度连续变化，桌面停留态保持清晰。动画跟随原生视图所在屏幕的刷新节奏；窗口 frame 不变，中途反向保留速度，减弱动态效果使用临界阻尼。
- 2026-12-05 桌面层级升到 `desktopIcon + 3`：实测原生 Widgets 的投影与内容分别占 `desktopIcon + 1` 和 `+2`，旧层级会让看板沉到小组件内容之下，重叠处小组件还会吃掉点击；遮挡测试现在断言遮挡窗口必须真的盖住看板。常规窗口压在看板之上、点击壁纸显示桌面、Stage Manager、呼出与退回的层级切换仍待实机验证。
- 2026-12-05 `collectionBehavior` 的 `.stationary` 改为 `.transient`，预期 Mission Control 里看板随桌面一起隐去，尚未实机验证；优先级是显示桌面时看板必须可见，若 `.transient` 连「点击壁纸显示桌面」也把看板藏掉，需要回退或改方案。
- 2026-12-05 缩放热区内的光标更新不再进入网页视图：实测 `WKWebView` 的 tracking area 覆盖整个视图并订阅 `cursorUpdate`，AppKit 默认实现会在热区内把光标重置成箭头，这条路径有自动红灯并已修复。合成 `mouseMoved` 在测试宿主里被 WebKit 丢弃，页面悬停经 IPC 改光标的路径没有自动红灯，拦截 `mouseMoved` / `mouseEntered` 依赖 tracking area 不理会兄弟视图遮挡的机制推断；真实鼠标在边缘拖拽时的光标稳定性仍待实机验收。
- 2026-12-05 用户反馈亮色壁纸下圆角玻璃外侧有一圈浅色矩形残边。逐像素量图否定了「缩放采样边」的猜测：桌面态 `0.94` 缩放给窗口边界留出边距，玻璃投影在这段边距里露出半截，被窗口边界切平成矩形硬边；呼出态玻璃铺满窗口，投影整个被裁掉，所以看不到。`NSGlassEffectView` 没有投影开关，投影由私有子层画在视图边界之外，因此两个外壳分支统一把 `shell.layer` 裁进圆角边界（`cornerRadius` 加 `masksToBounds`）。自动化测试看不到 Window Server 像素，残边是否消失、玻璃边缘 1–2 px 的高光是否被裁掉，仍待用户在亮色壁纸下截图验证。
- 2026-12-05 用户要求深色外观下看板玻璃接近原生桌面小组件的深色。深色外观时给 `NSGlassEffectView` 设深色 `tintColor`（sRGB `(0.07, 0.08, 0.10)`），浅色外观设回 `nil`；着色跟随窗口的有效外观，显式主题与跟随系统两条路径都由宿主视图的 `viewDidChangeEffectiveAppearance` 回调刷新，初始着色在 `init` 末尾显式刷新一次。不叠加 CSS 暗底，macOS 15 降级材质不变。alpha 是唯一的调节旋钮 `DesktopBoard.glassTintAlpha`，从 `0.6` 起；`tintColor` 的 alpha 到实际着色强度没有查到公开映射，起始值由亮度估算，需实机调整，卡片与底色的明度差可能要随之调整 `tokens.css`。
- 2026-12-06 用户实机反馈：聚焦时玻璃够深，失焦后却退回素玻璃的灰，要求失焦时颜色更深、更不透明。系统在窗口非 key 时丢弃 `NSGlassEffectView.tintColor`（独立证据见 Ghostty 的[讨论](https://github.com/ghostty-org/ghostty/discussions/10170)，与用户「聚焦深、失焦回灰」的现象一致），而看板平时停在桌面层不是 key 窗口，单靠着色覆盖不了停留态。移除 `tintColor` 路径，改为在 macOS 26+ 玻璃之下垫一层 layer-backed 原生底板，浓淡由表现弹簧输出：呼出（聚焦）态 sRGB `(0.07, 0.08, 0.10)`、opacity `0.96`，停留（桌面）态 sRGB `(0.045, 0.05, 0.065)`、opacity `1`，随弹簧进度对每个分量连续插值，中途反向保持连续，两档浓淡可在运行时整体替换。停留态不再整体淡到 `0.92`。浅色外观底板 opacity 归 `0`，维持素玻璃；macOS 15 降级材质分支不变，但该分支停留时也不再淡 `8%`。数值是起始估计，底板在玻璃之下能否保住玻璃边缘高光待用户实机验证。
- 2026-12-06 剩余写死在 token 之外的产品颜色收进 token，为开发调色盘让出单一来源：新增 `--on-accent`（八处强调底上的白字白图标）、`--picker-glow`（Tag 薄膜光晕五档色标改写为 `color-mix`）、`--confetti-tag` 与 `--confetti-gold`（礼花兜底色）；拖拽删除幽灵环改用 `var(--overdue)`（28% 混透明经 `color-mix`），逾期卡片操作蒙布的混色改用 `var(--overdue)`，礼花色改为放礼花时读取 `--green` / `--green-text` / `--on-accent` 的计算样式。唯一可见变化：浅色主题下逾期卡混色与礼花绿从深色主题值改为跟随浅色主题值。`--stage-bg`、`--board` 仅浏览器预览可见，不收编；Tag 颜色是用户数据，走应用内 Tag Picker。
- 2026-12-06 开发版提供独立的 Board Palette：呼出看板后按 ⌥⌘P 打开，临时调整深色底板的呼出与停留状态以及界面颜色 token，并复制参数。窗口只在 Debug 构建中创建，不持久化调整，重启恢复代码默认值；作为开发工具不受产品单窗口边界约束。现有数值是起始值，由用户在实机上调整。Tag 删除警示保留独立颜色，不与逾期色联动。
- 2026-12-06 用户要求对调两态底板：呼出态使用原停留态 sRGB `(0.045, 0.05, 0.065)`、opacity `1`，停留态使用原呼出态 sRGB `(0.07, 0.08, 0.10)`、opacity `0.96`。底板依旧位于玻璃之下；呼出态的最终画面是否实色，仍须实机验证。
- WebUI 模块化拆分仍需规划；领域引擎、存储与系统服务边界沿用现有决策。
