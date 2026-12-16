// 组件展示环境清单：term 只取 GLOSSARY.md 词条（唯一名称来源），
// modules 只指向生产模块；Tests/WebUI/showcase-registry.test.mjs 校验与术语表逐字一致。
export const DEV_REGISTRY = [
  {
    id: 'overview-rail',
    case: 'overview',
    term: { en: 'Tag Rail', zh: '标签轨' },
    purpose: 'Overview 左侧互补状态列表的窄竖向圆形 Tag 图标轨，点击在两栏间原位切换。',
    modules: ['WebUI/modules/overview.js', 'WebUI/modules/state.js'],
    usages: ['Focus Card', 'Hold Confirmation', 'Hold-to-Complete', 'Hold-to-Archive', 'Perspective Dock', 'Tag'],
    variants: ['待办 ↔ 已完成互补列表', '按压 0.97× / 释放回弹', '键盘聚焦切换']
  },
  {
    id: 'focus-card',
    case: 'overview',
    term: { en: 'Focus Card', zh: '聚焦展开卡' },
    purpose: '卡片点击后原位微幅上浮的专注交互态，右侧显现操作按钮，同栏其余卡片退居后景。',
    modules: ['WebUI/modules/focus-card.js', 'WebUI/modules/record-components.js'],
    usages: ['Hold Confirmation', 'Hold-to-Complete', 'Hold-to-Archive', 'Perspective Dock', 'Tag'],
    variants: ['聚焦上浮与操作显现', '同栏退居后景', '单列/两列网格（随宽度）', '栏切换列表补位']
  },
  {
    id: 'hold-confirm',
    case: 'hold',
    term: { en: 'Hold Confirmation', zh: '长按确认' },
    purpose: '打卡、归档、停用与永久清理共用的确认手势；阈值前松开即取消，达到阈值立即提交。',
    modules: ['WebUI/modules/hold-confirm.js', 'WebUI/modules/record-components.js'],
    usages: ['Focus Card', 'Hold-to-Complete', 'Hold-to-Archive', 'Tag'],
    variants: ['complete / archive / danger 变体', '对照打卡礼花 / 归档中性 / 清理警示反馈', 'sm / lg 尺寸', '禁用态', '阈值前松手取消', '确认即提交与反馈窗口日志']
  },
  {
    id: 'hold-to-complete',
    case: 'hold',
    term: { en: 'Hold-to-Complete', zh: '长按打卡按钮' },
    purpose: '全应用唯一的完成打卡控件，确认后播放所属 Tag 色彩确认动效。',
    modules: ['WebUI/modules/record-components.js'],
    usages: ['Focus Card', 'Hold Confirmation', 'Tag'],
    variants: ['Tag 色礼花确认动效', '卡片内真实用途见 Overview 用例']
  },
  {
    id: 'hold-to-archive',
    case: 'hold',
    term: { en: 'Hold-to-Archive', zh: '长按归档按钮' },
    purpose: '外部 Focus Card 的中性长按归档控件：Overview 跳过实例，Plans 停用循环计划。',
    modules: ['WebUI/modules/record-components.js'],
    usages: ['Focus Card', 'Hold Confirmation', 'Tag'],
    variants: ['中性配色无礼花', '确认后卡片退场见 Overview 用例']
  },
  {
    id: 'perspective-dock',
    case: 'dock',
    term: { en: 'Perspective Dock', zh: '视角切换坞' },
    purpose: '顶栏左侧可展开的视角切换组件，在 Overview、Plans 与 Archive Box 之间切换后自动收拢。',
    modules: ['WebUI/modules/perspective-dock.js'],
    usages: ['Overview', 'Plans', 'Archive Box'],
    variants: ['展开 / 收拢（可中途反向）', '选中图标弹跳', '3 秒空闲自动收拢']
  },
  {
    id: 'overdue-trigger',
    case: 'overdue',
    term: { en: 'Overdue Trigger', zh: '逾期入口' },
    purpose: '仅存在逾期 Event 或处于 Overdue Board 时显示的条件式入口，双向切换逾期视角。',
    modules: ['WebUI/modules/desktop-board.js'],
    usages: ['Overview', 'Overdue Board', 'Tag Rail'],
    variants: ['隐藏 / 显示与角标计数', 'active 按下态', '禁用态']
  },
  {
    id: 'tag-picker',
    case: 'tag-picker',
    term: { en: 'Tag Picker', zh: '图标标签器' },
    purpose: 'Event Editor 右侧的标签控件，通过原位色球与球面图标网格完成创建、换色、换图标与拖拽删除。',
    modules: ['WebUI/modules/tag-picker.js', 'WebUI/modules/event-editor.js'],
    usages: ['Alert Switch', 'Base Button', 'Base Selection', 'Perspective Dock', 'Tag'],
    variants: ['选中态与轨道滚动', '超出后循环轨道', '新建 / 换色 / 换图标', '长按拖拽删除']
  },
  {
    id: 'alert-switch',
    case: 'alert-switch',
    term: { en: 'Alert Switch', zh: '底栏排期与提醒控制' },
    purpose: 'Event Editor 底栏的排期与提醒控制区，组合 Number Dial、Analog Clock、提醒铃铛与循环频次开关。',
    modules: ['WebUI/modules/alert-switch.js'],
    usages: ['Analog Clock', 'Base Selection', 'Magical Reveal', 'Number Dial'],
    variants: ['单次 ↔ 循环粘液分裂', '截止日期 / 时刻卡片', '每周触发日选择', '日期 → 提醒 → 日期跨卡直切（运动状态延续）', '收起途中重开反向', '快速连打最后一个目标生效']
  },
  {
    id: 'number-dial',
    case: 'dial',
    term: { en: 'Number Dial', zh: '数字拨盘' },
    purpose: '在 Alert Switch 的年、月、小时或分钟数值上原位展开的滚轮控件，支持滚轮、纵向移动与方向键。',
    modules: ['WebUI/modules/number-dial.js', 'WebUI/modules/analog-clock.js'],
    usages: ['Analog Clock'],
    variants: ['滚轮 / 纵向鼠标移动 / 方向键', '展开收拢弹簧', '连续步进打断']
  },
  {
    id: 'analog-clock',
    case: 'clock',
    term: { en: 'Analog Clock', zh: '模拟钟表' },
    purpose: '设置截止时刻和提醒时刻的共用表盘：五分钟步进，分钟跨整点同步更新小时。',
    modules: ['WebUI/modules/analog-clock.js', 'WebUI/modules/alert-switch.js'],
    usages: ['Base Selection', 'Number Dial'],
    variants: ['全天 ↔ 时刻滑动切换', '表盘拖拽与五分钟步进', '跨整点小时联动']
  },
  {
    id: 'tag-orb',
    case: 'tag-orb',
    term: { en: 'Tag', zh: '标签' },
    purpose: '由圆形渐变底与图标组成的无文字视觉分类标识，附在 Rule 或 Event 上。',
    modules: ['WebUI/modules/tag.js'],
    usages: [],
    variants: ['内置默认 Tag', '自定义色 / 图标', '中性色球']
  },
  {
    id: 'magical-reveal',
    case: 'magical-reveal',
    term: { en: 'Magical Reveal', zh: '神奇揭示' },
    purpose: '锚点与上拉按钮通过 gooey 分离拉出，内容卡片再以 genie 变形原位揭示；揭示和目标切换可连续打断并按最终目标收拢。',
    modules: ['WebUI/modules/magical-reveal.js'],
    usages: ['Alert Switch'],
    variants: ['gooey 锚点分离', 'genie 卡片揭示', '展开途中反向与目标直切', '慢放与暂停']
  },
  {
    id: 'base-button',
    case: 'base-button',
    term: { en: 'Base Button', zh: '基础按钮' },
    purpose: '顶栏入口与 Event Editor 保存等按钮类控件共享的基础交互实现；缩放运动由公共动效机制驱动，语义变体只声明操作名称与外观差异。',
    modules: ['WebUI/modules/button.js'],
    usages: ['Event Editor'],
    variants: ['默认 / 主操作 / 警示', '禁用', '键盘 Space / Enter / Escape 取消', '按住移出即取消']
  },
  {
    id: 'base-selection',
    case: 'selection',
    term: { en: 'Base Selection', zh: '基础选择控件' },
    purpose: '分段选择与二态开关共用的基础选择实现：最新选择立即成为指示器目标，重复同步不重播，键盘与鼠标同规则。',
    modules: ['WebUI/modules/segmented-control.js'],
    usages: ['App Settings', 'Event Editor'],
    variants: ['互斥选择（role=group）', '二态开关（role=switch）', '快速反向与跨目标连续切换', '相同状态同步不重播', '禁用项点击无效']
  }
];
