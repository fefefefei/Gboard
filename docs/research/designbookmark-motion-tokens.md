# Design Bookmark 弹簧动效参数与 SwiftUI 映射调研

> **资料状态**：2026-12-03 的历史调研，仅作为 v0.2 [#27](https://github.com/fefefefei/Gboard/issues/27) 评估 SwiftUI 弹簧换算公式时的参考资料。现行动效与视觉物理参数以产品源码 `WebUI/modules/motion.js` 内的 `TOKENS` 为唯一真源；本文不是参数真源，也不与产品代码保持同步。

## 结论摘要

1. **物理模型完全对齐 SwiftUI**：Design Bookmark (`motion.js`) 采用单位质量（$m = 1.0$）二阶阻尼谐振子模型 $a = -k(x - t) - c\dot{x}$，与 `SwiftUI` 的 `Spring(mass: 1.0, stiffness: k, damping: c)` 及 `Animation.interpolatingSpring(mass: 1.0, stiffness: k, damping: c)` 在物理方程上完全等价。
2. **全部 49 组 CSS 弹簧令牌均为欠阻尼**：`tokens.css` 中定义的 7 组通用预设与 42 组组件专用弹簧（以及 `island.js` / `motion.js` 中的 3 组内联弹簧）的阻尼比 $\zeta$ 均落在 `0.3464 ~ 0.8442` 之间（无过阻尼），可直接映射为 `Spring(duration:bounce:)` 或 `Spring(mass:stiffness:damping:)`，无需启用 `allowOverDamping: true`。
3. **无障碍降级机制对齐**：`motion.js` 在 `prefers-reduced-motion: reduce` 时将阻尼强制设为临界阻尼 $c = 2\sqrt{k}$（即 $\zeta = 1.0$、`bounce = 0.0`），对应 SwiftUI 中的 `Spring.smooth(duration:)` 或基于 `@Environment(\.accessibilityReduceMotion)` 切换的零回弹弹簧。
4. **`morph-island` 的核心质感来自 4 个编排细节而非单一 `matchedGeometryEffect`**：宽高解耦刚度（宽快高慢，先横向展开再纵向落位）、收缩非对称刚度（收缩时高度刚度 $\times 1.3$）、体积守恒耦合（`give = clamp(-H.v / 7000, -0.05, 0.05)`）、内容带 90ms 延迟与 `6px` 高斯模糊的错峰交叉过渡。

---

## 一手来源与核查范围

| 来源 | 获取方式 | 状态 |
| --- | --- | --- |
| [`tokens.css`](https://designbookmark.com/motion-src/shared/tokens.css) | `curl -sL` | HTTP 200（完整读取 224 行） |
| [`base.css`](https://designbookmark.com/motion-src/shared/base.css) | `curl -sL` | HTTP 200（完整读取 30 行） |
| [`motion.js`](https://designbookmark.com/motion-src/shared/motion.js) | `curl -sL` | HTTP 200（完整读取 59 行） |
| [`morph-island/index.html`](https://designbookmark.com/motion-src/morph-island/index.html) | `curl -sL` | HTTP 200（完整读取 55 行） |
| [`morph-island/island.css`](https://designbookmark.com/motion-src/morph-island/island.css) | `curl -sL` | HTTP 200（完整读取 57 行） |
| [`morph-island/island.js`](https://designbookmark.com/motion-src/morph-island/island.js) | `curl -sL` | HTTP 200（完整读取 84 行） |
| macOS SDK `SwiftUICore.swiftinterface` | 本地 SDK `arm64e-apple-macos.swiftinterface` | 已核验 `Spring`、`Animation`、`MatchedGeometryProperties` 及内部换算函数实现 |

SDK 文件路径：`/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/System/Library/Frameworks/SwiftUICore.framework/Versions/A/Modules/SwiftUICore.swiftmodule/arm64e-apple-macos.swiftinterface`

---

## 1. 物理引擎与 SwiftUI 精确换算公式

### 1.1 `motion.js` 积分器与无障碍行为

来源：[motion.js](https://designbookmark.com/motion-src/shared/motion.js)

- **弹簧状态对象**：`S(x, k = 400, c = 30) => ({ x, v: 0, t: x, k, c })`，默认刚度 $k = 400$、阻尼 $c = 30$（对应 $\text{response} \approx 0.3142\text{ s}$，$\zeta = 0.75$，`bounce = 0.25`）。
- **动力学方程**：`const a = -s.k * (s.x - s.t) - s.c * s.v; s.v += a * dt; s.x += s.v * dt;`（单位质量 $m = 1$ 的半隐式欧拉积分）。
- **子步进（Substepping）**：主循环将帧间隔钳位在 `dt <= 1 / 30` 秒并乘以 `timeScale`（慢动作模式为 `0.25`），每帧执行 `sub = 4` 次子步进（每次 `dt / 4`），避免高刚度弹簧（如 `k = 1100`）在低帧率下发散。
- **减弱动态效果（Reduce Motion）**：`tune` 在 `prefers-reduced-motion: reduce` 命中时执行 `s.c = 2 * Math.sqrt(k)`，即临界阻尼（$\zeta = 1.0$，无任何过冲）。

### 1.2 macOS SwiftUI SDK 官方等价换算公式

来源：`SwiftUICore` `arm64e-apple-macos.swiftinterface`（第 17100–17130 行及第 3822–3940 行）：

```swift
internal func springStiffness(response: Double) -> Double {
    if response <= 0 { return .infinity }
    let freq = (2.0 * Double.pi) / response
    return freq * freq
}

internal func springDamping(fraction: Double, stiffness: Double) -> Double {
    let criticalDamping = 2 * stiffness.squareRoot()
    return criticalDamping * fraction
}

internal func springDampingFraction(bounce: Double) -> Double {
    if bounce <= -1.0 { return .infinity }
    else if bounce < 0.0 { return 1.0 / (bounce + 1.0) }
    else if bounce == 0.0 { return 1.0 }
    else { return 1.0 - min(bounce, 1.0) }
}
```

由此可得从 Design Bookmark token `(k, c)`（$m = 1.0$）到 SwiftUI 参数的精确逆向映射：

- **直接物理构造（推荐用于精确复现）**：
  - macOS 14.0+：`Spring(mass: 1.0, stiffness: k, damping: c)`（支持 `.spring(spring)`、`.interpolatingSpring(spring)` 以及逐帧 `spring.update(value:velocity:target:deltaTime:)`）
  - macOS 10.15+：`Animation.interpolatingSpring(mass: 1.0, stiffness: k, damping: c, initialVelocity: 0.0)`
- **语义参数等价转换（用于 `Spring(duration:bounce:)` 与 `.spring(response:dampingFraction:)`）**：
  - $\text{response} = \text{duration} = \dfrac{2\pi}{\sqrt{k}}$（单位：秒）
  - $\zeta = \text{dampingRatio} = \text{dampingFraction} = \dfrac{c}{2\sqrt{k}}$
  - 当 $\zeta \le 1.0$（欠阻尼/临界阻尼）：$\text{bounce} = 1.0 - \zeta$
  - 当 $\zeta > 1.0$（过阻尼）：$\text{bounce} = \dfrac{1.0}{\zeta} - 1.0$（且若用物理构造器需传 `allowOverDamping: true`）

### 1.3 SwiftUI API 选型要点（来自 `SwiftUICore.swiftinterface`）

| SwiftUI API | 可用性 | 核心语义差异 | 适用场景 |
| --- | --- | --- | --- |
| `Spring(mass: 1.0, stiffness: k, damping: c)` | macOS 14.0+ | 纯物理描述值类型，自带 `value(...)`、`velocity(...)`、`update(value:velocity:target:deltaTime:)` | 同时驱动声明式 `Animation` 与 `TimelineView` 逐帧耦合形变（如体积守恒） |
| `Animation.spring(_ spring: Spring, blendDuration: 0.0)` | macOS 14.0+ | 打断重定目标时按 `blendDuration` 混合速度 | 状态切换、视图显隐、`matchedGeometryEffect` |
| `Animation.interpolatingSpring(_ spring: Spring, initialVelocity: 0.0)` | macOS 14.0+ | 多段并发改变叠加弹簧激励/初速度，支持 `initialVelocity` 注入 | 手势松手惯性延续、速度脉冲（如 `press.v -= 1.6`） |
| `Animation.timingCurve(p1x, p1y, p2x, p2y, duration:)` | macOS 10.15+ | 对应 CSS `cubic-bezier(p1x, p1y, p2x, p2y)` | 复现 `island.css` 中非弹簧的内容缩放与按钮弹跳过渡 |
| `View.matchedGeometryEffect(id:in:properties:anchor:isSource:)` | macOS 11.0+ | 默认 `properties: .frame`、`anchor: .center`、`isSource: true` | 容器尺寸/位置跨层级平滑过渡（注意需配合内部圆角与内容错峰过渡） |

---

## 2. Design Bookmark 全量弹簧令牌与 SwiftUI 映射表

来源：[tokens.css](https://designbookmark.com/motion-src/shared/tokens.css) 第 70–182 行。

### 2.1 通用弹簧预设（Shared Presets）

| Token | `stiffness (k)` | `damping (c)` | `response / duration (s)` | `dampingRatio (ζ)` | `bounce` | SwiftUI `Spring` 定义 | 原始注释用途 |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| `--spring-follow` | 900 | 50 | 0.2094 | 0.8333 | +0.1667 | `Spring(mass: 1, stiffness: 900, damping: 50)` | 指针拖拽跟随：无过冲感、无拖滞 |
| `--spring-settle` | 280 | 22 | 0.3755 | 0.6574 | +0.3426 | `Spring(mass: 1, stiffness: 280, damping: 22)` | 释放落位：一次轻微过冲 |
| `--spring-soft` | 260 | 24 | 0.3897 | 0.7442 | +0.2558 | `Spring(mass: 1, stiffness: 260, damping: 24)` | 大幅度位移：面板、Sheet、整体移动 |
| `--spring-lead` | 620 | 36 | 0.2523 | 0.7229 | +0.2771 | `Spring(mass: 1, stiffness: 620, damping: 36)` | 弹性高亮前缘（面向移动方向） |
| `--spring-trail` | 190 | 19 | 0.4558 | 0.6892 | +0.3108 | `Spring(mass: 1, stiffness: 190, damping: 19)` | 弹性高亮后缘（滞后产生拉伸） |
| `--spring-pop` | 520 | 16 | 0.2755 | 0.3508 | +0.6492 | `Spring(mass: 1, stiffness: 520, damping: 16)` | 选中时图标或数字弹性弹出 |
| `--spring-fade` | 420 | 32 | 0.3066 | 0.7807 | +0.2193 | `Spring(mass: 1, stiffness: 420, damping: 32)` | 透明度与小幅位移动效 |

> 通用节奏令牌：`--stagger: 45` ms（列表项依次进入间隔）。

### 2.2 组件专用弹簧令牌与内联弹簧

| 组件 / Token | `stiffness (k)` | `damping (c)` | `response (s)` | `ζ` | `bounce` | SwiftUI 等价参考 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Morph Island** | | | | | | |
| `--island-w` | 380 | 24 | 0.3223 | 0.6156 | +0.3844 | `Spring(mass: 1, stiffness: 380, damping: 24)`（宽形变） |
| `--island-h` | 300 | 22 | 0.3628 | 0.6351 | +0.3649 | `Spring(mass: 1, stiffness: 300, damping: 22)`（高形变，更柔和） |
| `island-h` 收缩态 (`island.js` $\times 1.3$) | 390 | 22 | 0.3182 | 0.5570 | +0.4430 | `Spring(mass: 1, stiffness: 390, damping: 22)`（收缩加速） |
| `press` (`island.js` 内联) | 520 | 18 | 0.2755 | 0.3947 | +0.6053 | `Spring(mass: 1, stiffness: 520, damping: 18)`（按压/切换脉冲） |
| **Rubber Dock** | | | | | | |
| `--dock-lead` | 640 | 38 | 0.2484 | 0.7510 | +0.2490 | `Spring(mass: 1, stiffness: 640, damping: 38)` |
| `--dock-trail` | 150 | 16 | 0.5130 | 0.6532 | +0.3468 | `Spring(mass: 1, stiffness: 150, damping: 16)` |
| `--dock-drag-lead` | 1100 | 56 | 0.1894 | 0.8442 | +0.1558 | `Spring(mass: 1, stiffness: 1100, damping: 56)` |
| `--dock-drag-trail` | 320 | 26 | 0.3512 | 0.7267 | +0.2733 | `Spring(mass: 1, stiffness: 320, damping: 26)` |
| `--dock-open-w` | 340 | 21 | 0.3408 | 0.5694 | +0.4306 | `Spring(mass: 1, stiffness: 340, damping: 21)` |
| `--dock-open-h` | 230 | 21 | 0.4143 | 0.6923 | +0.3077 | `Spring(mass: 1, stiffness: 230, damping: 21)` |
| `--dock-close` | 420 | 30 | 0.3066 | 0.7319 | +0.2681 | `Spring(mass: 1, stiffness: 420, damping: 30)` |
| `--dock-pop` | 520 | 16 | 0.2755 | 0.3508 | +0.6492 | `Spring(mass: 1, stiffness: 520, damping: 16)` |
| **Goo Menu** | | | | | | |
| `--goo-out` | 230 | 15 | 0.4143 | 0.4945 | +0.5055 | `Spring(mass: 1, stiffness: 230, damping: 15)` |
| `--goo-in` | 520 | 34 | 0.2755 | 0.7455 | +0.2545 | `Spring(mass: 1, stiffness: 520, damping: 34)` |
| `--goo-release` | 300 | 12 | 0.3628 | 0.3464 | +0.6536 | `Spring(mass: 1, stiffness: 300, damping: 12)` |
| `--goo-toast` | 260 | 17 | 0.3897 | 0.5271 | +0.4729 | `Spring(mass: 1, stiffness: 260, damping: 17)` |
| **Hold Button / Jelly Slider / Swipe Deck** | | | | | | |
| `--hold-release` | 260 | 14 | 0.3897 | 0.4341 | +0.5659 | `Spring(mass: 1, stiffness: 260, damping: 14)` |
| `--hold-morph` | 320 | 20 | 0.3512 | 0.5590 | +0.4410 | `Spring(mass: 1, stiffness: 320, damping: 20)` |
| `--slider-follow` | 900 | 50 | 0.2094 | 0.8333 | +0.1667 | `Spring(mass: 1, stiffness: 900, damping: 50)` |
| `--slider-bubble` | 420 | 22 | 0.3066 | 0.5367 | +0.4633 | `Spring(mass: 1, stiffness: 420, damping: 22)` |
| `--slider-release` | 300 | 14 | 0.3628 | 0.4041 | +0.5959 | `Spring(mass: 1, stiffness: 300, damping: 14)` |
| `--deck-drag` | 900 | 50 | 0.2094 | 0.8333 | +0.1667 | `Spring(mass: 1, stiffness: 900, damping: 50)` |
| `--deck-return` | 280 | 16 | 0.3755 | 0.4781 | +0.5219 | `Spring(mass: 1, stiffness: 280, damping: 16)` |
| **Input / Pull / Tiles / Lens / Select / Ticket / Wheel** | | | | | | |
| `--input-caret` | 700 | 32 | 0.2375 | 0.6047 | +0.3953 | `Spring(mass: 1, stiffness: 700, damping: 32)` |
| `--input-morph` | 300 | 20 | 0.3628 | 0.5774 | +0.4226 | `Spring(mass: 1, stiffness: 300, damping: 20)` |
| `--pull-return` | 260 | 18 | 0.3897 | 0.5582 | +0.4418 | `Spring(mass: 1, stiffness: 260, damping: 18)` |
| `--tile-open` | 300 | 24 | 0.3628 | 0.6928 | +0.3072 | `Spring(mass: 1, stiffness: 300, damping: 24)` |
| `--lens-follow` | 180 | 17 | 0.4683 | 0.6336 | +0.3664 | `Spring(mass: 1, stiffness: 180, damping: 17)` |
| `--select-open` | 360 | 24 | 0.3312 | 0.6325 | +0.3675 | `Spring(mass: 1, stiffness: 360, damping: 24)` |
| `--select-hl` | 620 | 34 | 0.2523 | 0.6827 | +0.3173 | `Spring(mass: 1, stiffness: 620, damping: 34)` |
| `--select-reorder` | 260 | 21 | 0.3897 | 0.6512 | +0.3488 | `Spring(mass: 1, stiffness: 260, damping: 21)` |
| `--ticket-flip` | 170 | 15 | 0.4819 | 0.5752 | +0.4248 | `Spring(mass: 1, stiffness: 170, damping: 15)` |
| `--wheel-snap` | 240 | 24 | 0.4056 | 0.7746 | +0.2254 | `Spring(mass: 1, stiffness: 240, damping: 24)` |
| **Trends / Side Nav / Rolling Counter** | | | | | | |
| `--trend-menu` | 330 | 25 | 0.3459 | 0.6881 | +0.3119 | `Spring(mass: 1, stiffness: 330, damping: 25)` |
| `--trend-fly` | 260 | 20 | 0.3897 | 0.6202 | +0.3798 | `Spring(mass: 1, stiffness: 260, damping: 20)` |
| `--trend-row` | 300 | 28 | 0.3628 | 0.8083 | +0.1917 | `Spring(mass: 1, stiffness: 300, damping: 28)` |
| `--trend-expand` | 280 | 24 | 0.3755 | 0.7171 | +0.2829 | `Spring(mass: 1, stiffness: 280, damping: 24)` |
| `--trend-rank` | 260 | 22 | 0.3897 | 0.6822 | +0.3178 | `Spring(mass: 1, stiffness: 260, damping: 22)` |
| `--nav-lead` | 560 | 34 | 0.2655 | 0.7184 | +0.2816 | `Spring(mass: 1, stiffness: 560, damping: 34)` |
| `--nav-trail` | 220 | 21 | 0.4236 | 0.7079 | +0.2921 | `Spring(mass: 1, stiffness: 220, damping: 21)` |
| `--count-roll` | 320 | 24 | 0.3512 | 0.6708 | +0.3292 | `Spring(mass: 1, stiffness: 320, damping: 24)` |
| `--count-width` | 380 | 22 | 0.3223 | 0.5643 | +0.4357 | `Spring(mass: 1, stiffness: 380, damping: 22)` |
| `--count-press` | 600 | 18 | 0.2565 | 0.3674 | +0.6326 | `Spring(mass: 1, stiffness: 600, damping: 18)` |
| `--count-snap` | 260 | 24 | 0.3897 | 0.7442 | +0.2558 | `Spring(mass: 1, stiffness: 260, damping: 24)` |

### 2.3 非弹簧物理量、时间与几何令牌（`tokens.css`）

- **时间与节拍**：`--stagger: 45` ms、`--goo-stagger: 45` ms、`--goo-toast-ms: 2600` ms、`--island-cycle-ms: 2800` ms、`--hold-ms: 1200` ms、`--hold-done-ms: 1700` ms、`--pull-hold-ms: 1300` ms、`--trend-live-ms: 2200` ms、`--trend-tick-ms: 1100` ms、`--count-stagger: 45` ms、`--count-flip: 140` ms。
- **拖拽阈值与衰减**：`--deck-threshold: 110` px、`--pull-threshold: 88` px、`--wheel-decay: 5` /s、`--count-decay: 3.5` /s、`--tile-pull: 12` px、`--tile-tilt: 12` deg、`--ticket-tilt: 14` deg、`--ticket-depth: 12` px。
- **圆角阶梯（`tokens.css` 显式定义内圆角公式 `inner = outer - padding`）**：
  - `--r-card: 28px`、`--r-sheet: 24px`、`--r-panel: 18px`、`--r-tile: 14px`、`--r-row: 12px`、`--r-xs: 6px`、`--r-bar: 5px`、`--r-pill: 999px`、`--island-radius: 32` px。
- **阴影与描边哲学（`tokens.css` 注释明确记录）**：
  - `--rim: transparent; /* no strokes anywhere (Noah, 9 Nov 2026) */`
  - `--sh: 0; /* drop shadow strength multiplier; 0 = no shadows anywhere (Noah, 9 Nov 2026) */`
  - 层级完全依靠明度阶梯（`--stage: #000` → `--card: #171717` → `--surface: #262626` → `--object: #2c2c2c`）区分，浅色模式下独立对象使用 `--object: #e6e5e2`。

---

## 3. `morph-island` 编排手法深度拆解

来源：[morph-island/index.html](https://designbookmark.com/motion-src/morph-island/index.html)、[morph-island/island.css](https://designbookmark.com/motion-src/morph-island/island.css)、[morph-island/island.js](https://designbookmark.com/motion-src/morph-island/island.js)

### 3.1 尺寸状态机

| 状态 | 容器宽 $\times$ 高 (px) | 内容容器宽 (px) | 动态圆角 `min(h/2, 32)` (px) |
| --- | --- | --- | --- |
| `idle` | `126 × 36` | — | `18`（纯胶囊） |
| `timer` | `230 × 36` | `206` | `18`（纯胶囊） |
| `upload` | `290 × 56` | `262` | `28`（过渡圆角） |
| `call` | `340 × 84` | `312` | `32`（封顶在 `--island-radius`） |

### 3.2 五项关键编排手法

1. **宽高独立弹簧 + 方向非对称刚度（Asymmetric Axis Springs）**
   - 宽度弹簧 `W` 使用 `--island-w`（`k=380, c=24`, `response=0.3223s`），高度弹簧 `H` 使用 `--island-h`（`k=300, c=22`, `response=0.3628s`）。因为宽度更硬，每次形变都表现为“先横向到位、再纵向落位”。
   - 收缩时（`grow = w * h > W.t * H.t` 为 `false`），高度刚度乘以 `1.3`（`k = 390, c = 22`），使收拢动作更快更利落，避免拖泥带水。
2. **体积守恒耦合（Volume Give）**
   - `give = clamp(-H.v / 7000, -0.05, 0.05)`，最终宽度为 `W.x * (1 + give)`。
   - 高度高速扩张时（`H.v > 0`），宽度轻微内收（最多 `-5%`）；高度高速收缩时（`H.v < 0`），宽度轻微外鼓（最多 `+5%`），模拟液态囊泡体积守恒。
3. **点击与状态切换的呼吸感冲量（Press Scale Impulse）**
   - `press` 弹簧（`k=520, c=18`, `bounce=0.6053`）不仅响应按压（`pointerdown` 目标 `0.96`，`pointerup` 回弹 `1.0`），在状态切换 `go()` 时还会直接注入负初速度冲量：`press.v -= grow ? 1.6 : 1`（同态点击为 `press.v -= 2`），使容器在变化瞬间有一次微弱“下沉蓄力再弹起”的弹性呼吸。
4. **内容错峰交叉淡入与模糊过渡（Staggered Blur Crossfade + Bezier）**
   - 离开态（`.ic`）：`opacity .14s ease, filter .14s ease, transform .2s ease`，目标 `opacity: 0; filter: blur(6px); transform: scale(.9)`——先快速退场虚化，避免新旧内容在容器尺寸尚小时重叠裁切。
   - 进入态（`.ic.on`）：全部附带 **`0.09s`（90ms）延迟**——`opacity .35s ease .09s, filter .35s ease .09s, transform .6s cubic-bezier(.16,1,.3,1) .09s`。
   - SwiftUI `Animation.timingCurve` 精确映射：
     - 进入缩放：`Animation.timingCurve(0.16, 1.0, 0.3, 1.0, duration: 0.6).delay(0.09)`
     - 进入透明/模糊：`Animation.easeInOut(duration: 0.35).delay(0.09)`（或 `.easeOut(duration: 0.35)` 近似 CSS `ease` `cubic-bezier(0.25, 0.1, 0.25, 1.0)`，精确可用 `Animation.timingCurve(0.25, 0.1, 0.25, 1.0, duration: 0.35).delay(0.09)`）
     - 退出：`Animation.timingCurve(0.25, 0.1, 0.25, 1.0, duration: 0.14)`（opacity/blur）与 `duration: 0.20`（scale `.9`）
     - 按钮按压回弹（`.cbtn`）：`Animation.timingCurve(0.34, 1.56, 0.64, 1.0, duration: 0.2)`，`scale: 0.88`
5. **字体与动态圆角细节**
   - 数字采用 `font-variant-numeric: tabular-nums`（SwiftUI 对应 `.monospacedDigit()`），防止倒计时与百分比跳动引发宽度抖动。
   - `borderRadius = min(h / 2, 32)`，`h` 最小钳位 `20px`（SwiftUI 对应 `RoundedRectangle(cornerRadius: min(height / 2, 32), style: .continuous)`）。

---

## 4. Gboard 原生 SwiftUI 复用建议与模式映射

结合 [GLOSSARY.md](../../GLOSSARY.md) 中的项目领域对象，建议在后续原型与原生应用中统一建立如下动效映射：

### 4.1 语义令牌表（推荐封装为 `GboardMotion`）

```swift
import SwiftUI

enum GboardMotion {
    // 物理弹簧预设（1:1 复现 Design Bookmark tokens.css）
    static let follow = Spring(mass: 1, stiffness: 900, damping: 50)
    static let settle = Spring(mass: 1, stiffness: 280, damping: 22)
    static let soft   = Spring(mass: 1, stiffness: 260, damping: 24)
    static let lead   = Spring(mass: 1, stiffness: 620, damping: 36)
    static let trail  = Spring(mass: 1, stiffness: 190, damping: 19)
    static let pop    = Spring(mass: 1, stiffness: 520, damping: 16)
    static let fade   = Spring(mass: 1, stiffness: 420, damping: 32)

    // Morph 形变（卡片展开 / Critical Alert 浮层形态切换 / Desktop Board 状态变化）
    static let morphWidth       = Spring(mass: 1, stiffness: 380, damping: 24)
    static let morphHeightGrow  = Spring(mass: 1, stiffness: 300, damping: 22)
    static let morphHeightShrink = Spring(mass: 1, stiffness: 390, damping: 22)
    static let pressImpulse     = Spring(mass: 1, stiffness: 520, damping: 18)

    // 内容错峰曲线（morph-island/island.css）
    static let contentOutCurve = Animation.timingCurve(0.25, 0.1, 0.25, 1.0, duration: 0.14)
    static let contentInOpacity = Animation.timingCurve(0.25, 0.1, 0.25, 1.0, duration: 0.35).delay(0.09)
    static let contentInScale   = Animation.timingCurve(0.16, 1.0, 0.3, 1.0, duration: 0.60).delay(0.09)
    static let buttonBounce     = Animation.timingCurve(0.34, 1.56, 0.64, 1.0, duration: 0.20)
}
```

### 4.2 卡片形变与 `matchedGeometryEffect` 实现路径对比

| 实现方案 | 适用场景（Gboard） | 优点 | 局限与应对 |
| --- | --- | --- | --- |
| **方案 A：单容器宽高解耦动画 + 错峰内容过渡** | **Event** 卡片展开填写备注、**Critical Alert** 轻量状态切换、**Desktop Board** 顶层/桌面层模式切换 | 可直接实现 `morphWidth` / `morphHeightGrow` / `morphHeightShrink` 分轴不同步、圆角随高度 `min(h/2, 32)` 连续变化，以及 `0.09s` 延迟 + `.blur(radius: 6)` 内容切换 | 需要容器有明确或可测量的目标尺寸 |
| **方案 B：双视图 `matchedGeometryEffect(id:in:)`** | **Event** 列表项展开为独立浮层面板、**Tag** 胶囊在编辑器与卡片间迁移 | SwiftUI 自动接管跨层级源-目标几何插值（`.frame` / `.position` / `.size`） | 单一 `withAnimation` 会让宽高共享同一弹簧，无法直接呈现“先宽后高”与体积守恒；需外层补 `.blur`/延迟转场 |
| **方案 C：`Spring.update` 物理模拟驱动** | 需要完整复现 `island.js` 体积守恒 `give`（宽随高速度微缩）与点击速度脉冲 `press.v -= 1.6` | 100% 还原 `island.js` 物理质感，可精确响应 `@Environment(\.accessibilityReduceMotion)`（切为 `Spring.smooth`） | 需搭配 `TimelineView(.animation)` 逐帧步进，代码量略高于声明式写法，建议仅用于核心容器（如 **Critical Alert** 浮层或顶栏态切换） |

### 4.3 常见陷阱（来自源码与 SDK 核验）

1. **不要直接用 `Animation.spring(response:dampingFraction:)` 替代所有物理参数而不做换算**：Design Bookmark token 写的是 `stiffness damping`（单位：N/m 与 N·s/m），不是 `response dampingFraction`。必须用 `Spring(mass: 1, stiffness: k, damping: c)` 或经过 $\text{response} = 2\pi/\sqrt{k}$、$\zeta = c/(2\sqrt{k})$ 换算。
2. **多状态切换时务必加 `.clipped()` 与延迟淡入**：`island.css` 使用 `overflow: hidden` + `0.09s` 入场延迟 + `blur(6px)` 掩盖容器仍在形变时的内部文字重排；SwiftUI 中若缺少 `.clipShape(RoundedRectangle(...))` 与错峰过渡，子视图在展开初期会出现文字折行闪烁。
3. **无障碍兼容**：在 SwiftUI 中读取 `@Environment(\.accessibilityReduceMotion) var reduceMotion`，当为 `true` 时，将所有欠阻尼弹簧替换为 `Spring(duration: originalResponse, bounce: 0.0)`，与 `motion.js` 的 `2 * Math.sqrt(k)` 行为严格一致。


## 5. Gboard 原型本地交互参数（2026-12-02）

本节记录原型本地编排值，不将其视为 Design Bookmark 原站的新增令牌。

| 本地令牌 | 刚度 | 阻尼 | 用途 |
| --- | ---: | ---: | --- |
| `cardPosition` | 300 | 30 | 事件退场时，其余卡片平滑补位。 |
| `cardFade` | 300 | 30 | 事件退场与同栏景深的透明度。 |
| `columnFall` | 260 | 24 | Overview 左侧图标自下而上退场并从上方落回。 |
| `soft` | 260 | 24 | 左侧图标轨按下缩放到 `0.97`，松开回到 `1`。 |

共享退场逻辑等待透明度与补位位置、缩放弹簧稳定后才提交状态。左侧下落交换按自下而上的顺序间隔 `35ms` 启动；入场比同位置退场晚 `80ms`，两段交叠。右侧栏题和卡片采用 `420ms` 渐变，入场延迟为该时长的 `25%`，受慢放比例控制。时间设置由日历按钮双向展开；通知铃铛移至模式分段右侧，不再使用悬停分裂。归档复用完成按钮的 `800ms` 长按引擎，采用中性色与归档图标。
