---
status: partially superseded by ADR-0005
---

# v0.2 采用原生 Liquid Glass 外壳并保留 WebUI

2026-12-04，用户在 [#27](https://github.com/fefefefei/Gboard/issues/27) 的双方案实机原型验收后明确选择 A：「实机验收：A！必须 A」。v0.2 延续 [ADR-0003](./0003-appkit-host-with-wkwebview-ui.md) 的 AppKit `NSPanel` 与透明 `WKWebView`，在 macOS 26+ 使用 `NSGlassEffectView` 承担外壳材质；最低兼容基线保留 macOS 15，低版本使用降级材质。既有 WebUI 控件与定制动效继续复用，不整体迁移 SwiftUI。

选择 A 的直接依据是用户的实机视觉验收。工程依据是 v0.2 起的实现：原生玻璃外壳包裹现有 WebUI，Perspective Dock、Alert Switch、Tag Picker、长按确认、礼花与退场补位无需重写。B 的最小样本展示了原生内部玻璃控件，但未完成这些定制动效的等价移植，因此不能据此给出全量迁移工期或性能收益。

主线只记录已接受决策，不合并抛弃式原型。

## Consequences

- **外壳与合成边界**：原生外壳承担 `NSGlassEffectView` 与底层 `CABackdropLayer` 滤镜，不叠加顶层黑纱，也不对外层壳体做 `masksToBounds` 裁边以保留玻璃边缘高光；WebUI 保持透明合成边界并在原生宿主内禁用整窗 CSS `backdrop-filter`。
- **桌面层级与空间行为**：桌面层级使用 `desktopIcon + 3`（实测原生 Widgets 的投影与内容分别占 `+1` 与 `+2`）。桌面态使用 `.stationary` 和 `.canJoinAllSpaces`，呼出态改用 `.fullScreenAuxiliary`；切换 Space 时立即退回桌面层。Mission Control 避让通过窗口列表中的 Dock 全屏覆盖层判定，不读取窗口名称或申请录屏权限。覆盖层属于系统实现细节，显示桌面、Mission Control、全屏 Space 与 Stage Manager 行为以实机验收为准。
- **锁定活跃玻璃外观**：覆写 `NSGlassEffectView` 相关的私有 `_hasActiveAppearance` 返回 `true`，防止非 key 桌面层面板退回平面材质（若未来系统移除该 selector，仅退回平面外观而不崩溃）。
- **呼出与退回动效**：AppKit 宿主在呼出时立即提升窗口层级。未被打断时，桌面态与呼出态在 120 毫秒内单调切换至 100% 和 102%。中途反向的连续性与时长约束由 [ADR-0005](0005-continuous-interaction.md#连续性与无障碍) 修订。窗口外框容纳缩放后的界面，放大前后的 WebUI 逻辑尺寸一致。退回时在过渡中途降层。开启减弱动态效果时立即切换尺寸与窗口层级。
- **桌面层手势聚焦**：**Tag Picker** 选色/选图标手势在桌面层静默激活窗口取得 Key 焦点后锁定光标，不呼出看板。
- **参数真源与实机验收**：深浅色主题 token、滤镜默认值、间距与圆角参数以源码为唯一真源（历史调参过程保留在 git 历史），开发期通过 Debug 专用调色盘实时试调；macOS 15 降级材质、亮/暗外观观感与鼠标交互属于发布前实机验收项。

## 修订记录

- 2026-12-16：窗口反向约束按 [ADR-0005](0005-continuous-interaction.md#连续性与无障碍) 修订并随 [#93](https://github.com/fefefefei/Gboard/issues/93) 落地。未打断时保留 120 毫秒内的单调切换；打断后从当前缩放值与速度继续运动（值与速度连续），优先速度连续与 100%–102% 尺寸边界，完成时间随当前运动状态变化；保留呼出立即升层、退回途中降层与 WebUI 逻辑尺寸；开启减弱动态效果时窗口尺寸与层级立即切换。
