# Gboard

面向 macOS 个人的轻量事件驱动桌面看板，用于实时展示并直接操作固定周期触发及临时创建的个人事项。

## Language

### 核心领域对象

**Rule（触发规则）**:
在 **Plans** 中统一创建、编辑与停用的循环触发规则，按每日或每周指定星期生成 **Scheduled Event** 实例并保留历史快照；支持关联可选 **Alert Switch** 提醒时间，停用时连带归档未完成实例。
_Avoid_: 模板、循环任务、定时任务、Routine

**Event（事件）**:
**Desktop Board** 上的核心可操作对象，承载标题、必选 **Tag**、可选 Markdown 备注、完成与归档状态，以及可选单次排期、关联 **Rule** 实例与提醒属性。
_Avoid_: 待办、任务、Todo、日程项

**Scheduled Event（固定触发事件）**:
由活跃 **Rule** 按日期生成并落入 **Overview**「今日待办」的循环实例，支持当日独立微调（不再被上级 **Rule** 覆盖）、打卡完成或通过 **Hold-to-Archive** 仅跳过当日，跨日未完成判逾期。
_Avoid_: 周期事件、日历块

**Ad-hoc Event（临时轻量事件）**:
不隶属循环 **Rule** 的单次 **Event**，可无排期（随时事项）或配置全天/精确时刻截止时间与独立提醒，按今日/随时/未来三级归入 **Overview**「今日待办」，未来项同时展示于 **Plans**「未来事项」。
_Avoid_: 便签、临时待办、Inbox 项

**Tag（标签）**:
由圆形渐变底与图标组成的无文字视觉分类标识，可附加在 **Rule** 或 **Event** 上；内置受保护的默认 **Tag**，自定义 **Tag** 删除时将关联对象事务回迁至默认 **Tag**。
_Avoid_: 项目、分组、清单、文件夹、文字标签、色点、方形色块

### 单窗口视角与分区

**Desktop Board（桌面看板）**:
常驻于 macOS 桌面层的单窗口交互界面，支持跨显示器移动与按 **Size Preset** 网格（或自由）手动缩放；所有视角与编辑操作均在窗口内原位切换并支持全局快捷键呼出顶层。
_Avoid_: 小组件、Widget、主窗口、弹窗

**Size Preset（尺寸档位）**:
**Desktop Board** 对齐桌面栅格的尺寸网格及默认、加宽、看板三档参考落点，拖拽外框边缘时自动吸附并与自由缩放共存。
_Avoid_: 小组件尺寸、Widget 档位、窗口预设弹窗

**Overview（总览视角 / 今日）**:
**Desktop Board** 的默认双栏视角，以今日为中心：左侧简略圆形 **Tag** 图标轨展示与右侧互补的状态列表，右侧详细区展示「今日待办」（今日排期与循环实例、随时事项、未来事项）或「今日已完成」。
_Avoid_: 首页、主列表、三栏看板、对称双栏、Daily Rhythm、今日节律、Ad-hoc Stream、临时事件栏

**Plans（计划视角）**:
通过 **Perspective Dock** 切换的长期排期管理视角，展示所有活跃 **Rule**（循环计划）与未来单次 **Ad-hoc Event**（未来事项），支持编辑与 **Hold-to-Archive**。
_Avoid_: Rules View、触发规则视图、日程表、Calendar View

**Overdue Board（逾期视角）**:
集中展示所有未完成且已逾期 **Event** 的独立视角，由 **Overdue Trigger** 双向切换开合；在其中完成的旧项直接移入 **Archive Box**「历史已完成」。
_Avoid_: 逾期栏、红卡列、过期弹窗

**Archive Box（归档箱）**:
通过 **Perspective Dock** 切换的收纳视角，分为「已停用 / 已归档」（适用自动清理周期）与「历史已完成」（永久保留且豁免自动清理）两区，支持恢复或彻底清理。
_Avoid_: 回收站、暂停列表、垃圾箱、Completed View

**Event Editor（统一事件编辑器）**:
新建与编辑任意 **Event** 或 **Rule** 的唯一单窗口编辑视角，提供标题、Markdown 备注、**Tag Picker** 与 **Alert Switch**，编辑既有对象时锁定类型。
_Avoid_: 新建弹窗、编辑弹窗、行内表单、Schedule Switch

**App Settings（应用设置）**:
由顶栏入口双向切换开合的应用本体配置视角，仅收纳快捷键、呼出位置、外观、窗口复位、通知权限、归档清理周期、开机自启、数据目录与退出应用，不含 **Rule** 与 **Tag** 管理。
_Avoid_: 设置中心、偏好弹窗

### 统一交互组件

**Perspective Dock（视角切换坞）**:
顶栏左侧可展开的视角切换组件，用于在 **Overview**、**Plans** 与 **Archive Box** 之间切换，切换后自动收拢。
_Avoid_: 底部 Dock、左侧菜单、Tab 栏

**Overdue Trigger（逾期入口）**:
位于 **Perspective Dock** 右侧的条件式入口按钮，仅在存在逾期 **Event** 或当前处于 **Overdue Board** 时显示，用于在正常视角与 **Overdue Board** 间双向切换。
_Avoid_: 红点提示框

**Focus Card（聚焦展开卡）**:
记录视角内按网格排列的卡片在点击后原位微幅上浮的专注交互态，在右侧显现适用于当前视角的操作按钮，同栏其余卡片略微退居后景。
_Avoid_: 详情弹窗、胶囊按钮条、展开菜单

**Hold-to-Complete（长按打卡按钮）**:
全应用唯一的完成打卡控件，长按确认后播放所属 **Tag** 色彩确认动效并由兄弟卡片平滑补位，在界面与通知快捷动作中保持同一完成语义。
_Avoid_: 完成复选框、点击打勾

**Hold-to-Archive（长按归档按钮）**:
位于外部 **Focus Card** 的中性长按归档控件，在 **Overview** 跳过单次或循环实例，在 **Plans** 停用整个 **Rule** 并归档关联未完实例。
_Avoid_: 删除按钮、归档确认框

**Tag Picker（图标标签器）**:
内嵌于 **Event Editor** 右侧的标签控件，支持在默认 **Tag** 与自定义 **Tag** 间切换，并通过原位色球与球面图标网格完成创建、换色、换图标与拖拽删除。
_Avoid_: 标签管理页、文字标签输入框

**Alert Switch（底栏排期与提醒控制）**:
**Event Editor** 底栏的排期与提醒控制区，在单次模式下切换无排期与截止日期/时刻并独立配置提醒，在循环模式下切换每日/每周频次并配置提醒时间。
_Avoid_: 订阅按钮、提醒复选框、Schedule Switch、定时管理台

### 应用身份

**App Identity（应用身份）**:
应用包的 Bundle ID，决定运行数据与偏好的归属而不依赖环境变量；正式版、开发版与测试宿主通过各自独立的身份隔离数据库与偏好域。
_Avoid_: 构建变体、Flavor、Profile、打包环境
