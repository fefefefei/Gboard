# Gboard

面向 macOS 个人的轻量事件驱动桌面看板，用于实时展示并直接操作固定周期触发及临时创建的个人事项。

## Language

### 核心领域对象

**Rule（触发规则）**:
在 **Plans** 中统一创建、编辑与停用的循环触发规则，声明每日或每周指定星期的重复频次（`schedule.time` 可选，默认全天；需要定时提醒时统一通过 **Alert Switch** 铃铛配置 `remindTime`）。按周期生成独立 **Scheduled Event** 实例并保留历史快照；编辑 **Rule** 时同步更新未单独微调（`instanceEdited = false`）的未完成实例；停用 **Rule** 时连带归档关联未完成实例；若彻底删除某个循环实例，将其日期记入 `skippedDays` 防止再次生成。
_Avoid_: 模板、循环任务、定时任务、Routine

**Event（事件）**:
**Desktop Board** 上的核心可操作对象，统一承载标题、必选 **Tag**、可选 Markdown 备注、完成与归档状态，以及可选的单次排期（全天截止日期或精确日期时刻）、关联 **Rule** 实例与通知属性（`silent` / `alert`）。
_Avoid_: 待办、任务、Todo、日程项

**Scheduled Event（固定触发事件）**:
由活跃 **Rule** 按日期生成并落入 **Overview**「今日待办」的循环实例，支持当日独立编辑备注、时间与提醒（保存后标记 `instanceEdited = true` 不再被上级 **Rule** 覆盖）、打卡完成，或通过 **Hold-to-Archive** 仅跳过这一次而不停用 **Rule**；所有 **Scheduled Event** 统一跨日未完成才判逾期。
_Avoid_: 周期事件、日历块

**Ad-hoc Event（临时轻量事件）**:
不隶属循环 **Rule** 的单次 **Event**，可无排期（随时事项，`silent`）或配置截止时间（日期全天 DDL 或日期+时刻 DDL）与独立提醒时间（`silent` / `alert`）。无排期及今日到期的未完成项展示于 **Overview**「今日待办」，截止日在明日及以后的单次项集中展示于 **Plans**「未来事项」，全天 DDL 跨日 `00:00` 判逾期、精确时刻过点即判逾期。
_Avoid_: 便签、临时待办、Inbox 项

**Tag（标签）**:
由圆形弥散噪点粒子渐变底与 **Lucide Icons** 预设图标组成的无文字视觉分类标识，可附加在 **Rule** 或 **Event** 上；任意 **Event** 均默认选中位于首位的默认 **Tag**（ID `"default"`，空心圆圈图标、受保护不可删除、支持原地更换渐变背景色），其余 **Tag** 支持自定义新增颜色及拖拽蓄力删除（删除时事务回迁关联对象至默认 **Tag**）。
_Avoid_: 项目、分组、清单、文件夹、文字标签、色点、方形色块

### 单窗口视角与分区

**Desktop Board（桌面看板）**:
由原生 `AppKit` `NSPanel` 承载、内置离线 `WKWebView` 渲染并常驻于 macOS 桌面层的单窗口交互界面（默认与最小 `364 × 382` pt），支持跨显示器通过顶栏空白区手动拖拽移动与外框自由缩放（拖拽时按轴吸附对齐 **Size Preset**，并在 **App Settings** 一键复位至 `Default`），不随视角切换、卡片展开或内容增减自动伸缩；所有视角与编辑操作均在同一窗口内原位切换并由内框自适应滚动承载溢出内容，支持通过全局快捷键或重开应用浮出顶层后退回桌面，窗口层级位于原生桌面 Widgets 之上、常规窗口之下。
_Avoid_: 小组件、Widget、主窗口、弹窗

**Size Preset（尺寸档位）**:
**Desktop Board** 用于与 macOS 原生桌面组件视觉对齐的三档推荐尺寸：`Default`（`364 × 382` pt，对应原生 Large，作为首次启动与复位默认尺寸及最小可用尺寸）、`Extra Large`（`752 × 382` pt，对应原生 Extra Large）与 `Board`（`752 × 518` pt，延续宽画布高度）。不设独立档位切换控件，通过外框边缘拖拽按轴吸附命中，与自由手动缩放共存。
_Avoid_: 小组件尺寸、Widget 档位、窗口预设弹窗

**Overview（总览视角 / 今日）**:
**Desktop Board** 的默认双栏视角，以今日为单一中心：左侧固定为简略圆形 **Tag** 图标轨（无底部状态图标，仅保留纵向图标列表与上下边界整枚淡出），右侧固定为详细内容区。默认右侧展示 **今日待办**（今日排期与循环实例按时间排序 + 无排期随时事项按创建时间倒序）、左侧图标轨展示 **今日已完成**；点击图标轨时左侧图标依次下落交换，右侧栏题与卡片一同渐变切换为 **今日已完成**（支持撤销完成），图标轨伴随轻微按压回弹；栏头均不显示数量计数。
_Avoid_: 首页、主列表、三栏看板、对称双栏、Daily Rhythm、今日节律、Ad-hoc Stream、临时事件栏

**Plans（计划视角）**:
通过 **Perspective Dock** 切换的长期排期管理视角，上下两段展示所有活跃 **Rule**（**循环计划**）与截止日在明日及以后的单次 **Ad-hoc Event**（**未来事项**）；支持编辑与 **Hold-to-Archive**（停用整个 **Rule** 并连带归档未完实例，或归档未来单次事项），不展示 **Hold-to-Complete** 完成按钮。
_Avoid_: Rules View、触发规则视图、日程表、Calendar View

**Overdue Board（逾期视角）**:
集中展示所有未完成且已逾期 **Event** 的独立视角，由 **Overdue Trigger** 双向切换进入与退出（无临时交互态时亦支持按 `Esc` 关闭）；在其中补打完卡的旧项完成后直接移入 **Archive Box**「历史已完成」。
_Avoid_: 逾期栏、红卡列、过期弹窗

**Archive Box（归档箱）**:
通过 **Perspective Dock** 切换的容器视角，分为 **已停用 / 已归档**（手动归档的 **Event** 与停用的 **Rule**，适用自动清理周期）与 **历史已完成**（隔日零点自动归档与逾期补打完卡的已完成 **Event**，永久保留且豁免自动清理）两区；箱内对象不展示在 **Overview** / **Plans** 且不触发提醒，支持恢复为活跃/未完成（恢复已逾期项写入 `reopenedOn` 使其当天回到「今日待办」、恢复 **Rule** 重启规则并触发当日生成）或通过 `800ms` 红圈长按手势彻底清理。
_Avoid_: 回收站、暂停列表、垃圾箱、Completed View

**Event Editor（统一事件编辑器）**:
新建与编辑任意 **Event** 或 **Rule** 的唯一单窗口编辑视角：新建时由顶栏左上 `单次 / 循环` 初筛分段切换意图，编辑既有对象时锁定类型（编辑 **Rule**、编辑今日循环实例或编辑单次 **Event**）；采用布局 A「直排」结构，主体仅含标题、Markdown 备注（失焦原位渲染、点击回原文）与 **Tag Picker**；排期与提醒统一收口至底栏三锚点 + 粘液分裂 + 自制可折叠设置卡片（**Alert Switch**）；由顶栏 `+` 按钮双向切换开合（无临时交互态时亦支持按 `Esc` 关闭），主动点击 `+`、按 `Esc` 或切换视角直接放弃未保存修改，仅因失焦退回桌面层时保留草稿；全应用归档统一收口至外部 **Focus Card**。
_Avoid_: 新建弹窗、编辑弹窗、行内表单、Schedule Switch

**App Settings（应用设置）**:
由顶栏右侧齿轮入口双向切换开合的视角（无独立返回按钮，再次点击齿轮或无临时态时按 `Esc` 关闭，采用布局 A 直排），仅收纳应用本体配置（全局快捷键原生录制、呼出显示位置、外观「跟随系统 / 深色 / 浅色」、窗口位置与尺寸复位、通知权限状态检测、归档自动清理周期、开机自启、应用数据目录打开与退出应用），不含 **Rule** 与 **Tag** 管理。
_Avoid_: 设置中心、偏好弹窗

### 统一交互组件

**Perspective Dock（视角切换坞）**:
顶栏左侧单图标可展开切换组件，收拢 **Overview**（今日）、**Plans**（计划）与 **Archive Box**（归档）；外框壳体与白色选中高亮胶囊在展开与收拢时同步对称回弹，当前高亮按钮不越过左侧边界、且收缩回弹不抖动右侧 **Overdue Trigger** 位置，在其他次级视角点击时先直接返回当前选中视角并保持收拢，再点才展开；切换后保持展开以便连续浏览，点击空白或静置 3 秒后自动收拢。
_Avoid_: 底部 Dock、左侧菜单、Tab 栏

**Overdue Trigger（逾期入口）**:
位于 **Perspective Dock** 右侧的条件式圆形按钮，仅在存在未处理逾期 **Event**（或当前正处于 **Overdue Board**）时出现，按钮右上角允许保留等宽数字逾期数量角标作为高优先级警示，用于在正常视角与 **Overdue Board** 间双向切换。
_Avoid_: 红点提示框

**Focus Card（聚焦展开卡）**:
点击 **Overview**、**Plans**、**Overdue Board** 或 **Archive Box** 内单条卡片后的专注交互态：卡片在原位微幅上浮，右侧显现适用于当前视角的操作，不向下拉伸；仅同栏其余卡片略微下沉退居后景，左侧图标轨保持可见，收拢时沿原路径回位。
_Avoid_: 详情弹窗、胶囊按钮条、展开菜单

**Hold-to-Complete（长按打卡按钮）**:
全应用唯一的完成打卡圆形控件；长按 `800ms` 时按钮内缩腾出外圈进度环，进度闭合后向外弹出散射圆点礼花（取自该对象所属 **Tag** 渐变色），待确认动效完成后事件卡片渐隐退场并由其余卡片平滑补上空缺，在 **Focus Card** 与系统通知快捷动作等全部完成语义处保持同一最终效果。
_Avoid_: 完成复选框、点击打勾

**Hold-to-Archive（长按归档按钮）**:
全应用唯一的中性圆形归档控件，仅位于外部 **Focus Card**（不置于 **Event Editor** 内）；使用与 **Hold-to-Complete** 相同的 `800ms` 长按确认手势，按住完成进度环后平滑退场并移入 **Archive Box**：在 **Overview** 归档单次或循环实例仅归档该对象（跳过当天），在 **Plans** 归档 **Rule** 则停用整个循环并连带归档其未完成实例；提前松开或移出即取消。
_Avoid_: 删除按钮、归档确认框

**Tag Picker（图标标签器）**:
仅内嵌于 **Event Editor** 的标签控件；首位固定为可原地换色的空心圆圈默认 **Tag**，后续展示各自定义圆形粒子渐变图标块。点击 `+` 或再次点击当前已选 **Tag** 时，原位弹簧放大成 `1.3×`（`32` pt 至 `41.6` pt）色球（展开中心距窗边不足薄膜半径时向窗口内轻推以防裁切）；进入选色/选图标手势时不呼出看板，强制激活并聚焦窗口后锁定并隐藏光标，并在确认、右键、`Esc`、失焦或退出时无条件恢复。选色阶段以鼠标任意方向滑动调节色相、明度固定在高质感档位、滚轮上下滑动调节饱和度，默认开启已有 **Tag** 颜色 `10/20` pt 滞回自动吸附；左键定色后在色球外浮现半透明哑光塑料球面图标薄膜（原型半径 `46` pt），以圆形九宫格呈现中央图标与周围八枚 **Lucide Icons**，`25` 个预设按 `5×5` 循环索引，鼠标横、纵移动分别转动两个球面轴（停止后弹簧吸附中央图标），再左键完整反向回缩稳定后提交并通过 FLIP 平滑补位，右键或 `Esc` 取消且不写回。默认 **Tag** 复用选色流程但仅允许空心圆且不可删除；非默认自定义 **Tag** 保留拖拽蓄力删除与平滑补位；不再保留底部展开调色/选图标隔间、颜色上拉面板与 `tagPaletteColors` 持久化。
原生 **Tag Picker** 的 `TagPickerCursor` 是 AppKit / Quartz 光标接口边界，`NativeTagPickerCursor` 负责应用激活、Key Window 检查、鼠标分离与隐藏计数配平；`GboardSystemServices` 负责手势生命周期与桥接输入。测试在此系统接口边界替换 Window Server 操作，真实窗口聚焦与光标恢复另做实机验收。
_Avoid_: 标签管理页、文字标签输入框

**Alert Switch（底栏排期与提醒控制）**:
**Event Editor** 底栏的三锚点与粘液分裂交互区：单次模式下左下日历按钮开关排期（关闭 = 无排期随时 `silent` 事项；开启时粘液分裂出日期/时刻上拉钮，配合自制 42 格月历与 24 小时双列时刻选择器设全天或精确 DDL），右下物理铃铛独立控制 `silent` / `alert`（开启时粘液分裂出提醒时间上拉钮，默认截止日或当天 `12:00`）；循环模式下左下 `每日 / 每周` 分段开关（切到每周时先完成胶囊滑移再由右侧粘液分裂出星期上拉钮，周模式至少选 1 天），右侧物理铃铛独立设置 `remindTime`。
_Avoid_: 订阅按钮、提醒复选框、Schedule Switch、定时管理台

### 应用身份

**App Identity（应用身份）**:
应用包的 Bundle ID，决定运行数据与偏好的归属，不依赖环境变量。正式版为 `com.fefefefei.Gboard`（Release 构建，数据目录 `~/Library/Application Support/Gboard`），开发版为 `com.fefefefei.Gboard.dev`（Debug 构建，显示名 Gboard Dev，数据目录 `~/Library/Application Support/Gboard-Dev`），测试宿主为 `com.fefefefei.Gboard.test`（仅供 XCTest 运行，不创建数据目录）。身份到数据目录名的映射以 `Sources/GboardSystem/BoardIdentity.swift` 为唯一来源。
_Avoid_: 构建变体、Flavor、Profile、打包环境

### 系统接缝

**BoardPresentationSpring（看板表现弹簧）**:
纯值弹簧状态机，持有 Desktop Board 呼出与退回的进度、速度、峰值及表现常量（桌面缩放 `0.94`、降层交叉点、静止阈值），并保管 **BoardGlassMaterial** 预设（`darkGlass` 与 `lightGlass`）；弹簧只输出缩放与降层时机。原生宿主只注入时间戳同步步进并应用其输出，测试在此边界以 `120` Hz 与 `60` Hz 同步步进，真实窗口仅保留一条 display link → 弹簧 → layer 的冒烟接线。
_Avoid_: 动画常量表、缩放动画管理器、透明度输出

**BoardGlassMaterial（看板玻璃材质）**:
描述 **Desktop Board** 在 macOS 26+ 原生外壳外观参数的值类型（分 `darkGlass` 与 `lightGlass` 两套），包含底层 `CABackdropLayer` 的高斯模糊、饱和度、亮度与对比度，以及 `NSGlassEffectView` 的样式（`clear` / `regular`）、`tintColor`、压暗状态（`_scrimState`）与降透开关（`_tintOpacityReduced`）。有效外观切换时刷新材质，不加黑纱也不对外层壳体做 `masksToBounds` 裁边，从而保留玻璃边缘高光。
_Avoid_: 黑纱、底板、背板、蒙布

**BoardFrameAnimating（看板复位动画器）**:
Desktop Board 复位 frame 动画的系统接口边界，默认实现 `NativeBoardFrameAnimating` 原样包装 `NSViewAnimation`（`0.3 s`、`120` fps、缓入缓出、非阻塞）；服务层在此边界注入测试替身同步断言复位决定，真实动画路径另做实机验收。
_Avoid_: 窗口动画类、复位动画管理器

**Board Palette（调色盘）**:
仅开发版提供的独立窗口，用于临时调整 **Desktop Board** 的颜色 token、原生玻璃样式（`clear` / `regular`）、`tintColor` 着色、压暗（`_scrimState`）、降透（`_tintOpacityReduced`）以及底层背景滤镜（高斯模糊、饱和度、亮度、对比度）；调整留在内存，复制参数后可用于更新代码。切换主题不清除任何调整，前景与背景都保留；`BoardPaletteController` 连接窗口与看板，页面和颜色目录共同构成调色盘。
_Avoid_: 产品设置、持久化主题
