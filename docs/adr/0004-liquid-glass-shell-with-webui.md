---
status: accepted
---

# v0.2 采用原生 Liquid Glass 外壳并保留 WebUI

2026-12-04，用户在 [#27](https://github.com/fefefefei/Gboard/issues/27) 的双方案实机原型验收后明确选择 A：「实机验收：A！必须 A」。v0.2 延续 [ADR-0003](./0003-appkit-host-with-wkwebview-ui.md) 的 AppKit `NSPanel` 与透明 `WKWebView`，在 macOS 26+ 使用 `NSGlassEffectView` 承担外壳材质；最低兼容基线保留 macOS 15，低版本使用降级材质。既有 WebUI 控件与定制动效继续复用，不整体迁移 SwiftUI。

选择 A 的直接依据是用户的实机视觉验收。工程依据是原型已验证原生玻璃外壳可以包裹现有 WebUI，得到该外壳无需重写 Perspective Dock、Alert Switch、Tag Picker、长按确认、礼花与退场补位。B 的最小样本展示了原生内部玻璃控件，但未完成这些定制动效的等价移植，因此不能据此给出全量迁移工期或性能收益。

原型作为主证据保留在 [codex/prototype-27-liquid-glass](https://github.com/fefefefei/Gboard/tree/codex/prototype-27-liquid-glass)，固定提交为 [f9cab4f](https://github.com/fefefefei/Gboard/commit/f9cab4f)。主线只记录已接受决策，不合并抛弃式原型。

## Consequences

- **外壳与合成边界**：原生外壳承担 `NSGlassEffectView` 与底层 `CABackdropLayer` 滤镜，不叠加顶层黑纱，也不对外层壳体做 `masksToBounds` 裁边以保留玻璃边缘高光；WebUI 保持透明合成边界并在原生宿主内禁用整窗 CSS `backdrop-filter`。
- **桌面层级与空间行为**：桌面层级使用 `desktopIcon + 3`（实测原生 Widgets 的投影与内容分别占 `+1` 与 `+2`）；`collectionBehavior` 使用 `.transient`；显示桌面、Mission Control 与 Stage Manager 行为以实机验收为准。
- **锁定活跃玻璃外观**：覆写 `NSGlassEffectView` 相关的私有 `_hasActiveAppearance` 返回 `true`，防止非 key 桌面层面板退回平面材质（若未来系统移除该 selector，仅退回平面外观而不崩溃）。
- **呼出与退回动效**：AppKit 宿主通过弹簧驱动原位缩放与降层时机，保持窗口 frame 不变并支持中途反向；减弱动态效果模式下切换为等时长临界阻尼。
- **桌面层手势聚焦**：**Tag Picker** 选色/选图标手势在桌面层静默激活窗口取得 Key 焦点后锁定光标，不呼出看板。
- **参数真源与实机验收**：深浅色主题 token、滤镜默认值、间距与圆角参数以源码为唯一真源（历史调参过程保留在 git 历史），开发期通过 Debug 专用调色盘实时试调；macOS 15 降级材质、亮/暗外观观感与鼠标交互属于发布前实机验收项。
