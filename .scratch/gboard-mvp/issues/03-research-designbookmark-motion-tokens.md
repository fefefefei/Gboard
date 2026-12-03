> 迁移快照（2026-12-03）：当前票据为 [GitHub #3](https://github.com/fefefefei/Gboard/issues/3)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 调研 Design Bookmark 弹簧动效参数与 SwiftUI 映射

Type: research
Status: resolved

## Question

读取 `https://designbookmark.com/motion-src/shared/`（`tokens.css`、`base.css`、`motion.js`）及 `https://designbookmark.com/motion-src/morph-island/index.html`（及其同级 CSS/JS），提取真实的弹簧物理参数（stiffness、damping、mass、bezier/duration）与 `morph-island` 编排手法，并建立其到 `SwiftUI` `Spring(stiffness:damping:)` / `matchedGeometryEffect` / 卡片形变动画的精确映射表，供后续原型与原生应用统一复用。

## Answer

已完成 `designbookmark.com/motion-src/` 一手源码与 macOS `SwiftUICore` SDK 接口核验，结论如下：

1. **物理模型等价性**：`motion.js` 采用单位质量（$m = 1.0$）二阶阻尼谐振子，与 SwiftUI `Spring(mass: 1.0, stiffness: k, damping: c)`（macOS 14.0+）及 `Animation.interpolatingSpring(mass: 1.0, stiffness: k, damping: c)`（macOS 10.15+）完全等价；`tokens.css` 中全部 49 组弹簧令牌均为欠阻尼（$\zeta \in [0.3464, 0.8442]$），无障碍降级时采用临界阻尼 $c = 2\sqrt{k}$（对应 SwiftUI `bounce = 0.0`）。
2. **`morph-island` 编排核心**：通过宽高分轴弹簧（`--island-w: 380 24`、`--island-h: 300 22`）、收缩高度刚度 $\times 1.3$、体积守恒耦合 `give = clamp(-H.v / 7000, -0.05, 0.05)`、按压与状态切换冲量弹簧 `S(1, 520, 18)`，以及内容 `0.09s` 延迟 + `6px` 模糊交叉过渡实现液态形变质感。
3. **完整参数与映射表**：已整理全部 49 组 CSS 弹簧令牌 + 3 组内联弹簧的精确 SwiftUI 转换参数、`Animation.timingCurve` 映射与 `matchedGeometryEffect` 选型建议，详见 [designbookmark-motion-tokens.md](../research/designbookmark-motion-tokens.md)。
