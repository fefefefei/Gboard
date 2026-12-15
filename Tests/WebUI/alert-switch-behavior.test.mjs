import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement, StubResizeObserver, createDocRoot } from './helpers/stub-dom.js';

// Alert Switch（底栏排期与提醒控制）行为测试：Seam 为 mountScheduleFields 公开返回值
// （syncMode/reveal/motion 只读运动句柄）、event-draft 真源与 motion.js 的 createMotionEngine
// 可控时间。运动值与速度经只读句柄观察，交互权经 inert/aria-expanded 观察；
// 不断言像素、帧数、耗时或私有实现。genie 定制绘制依赖 WebGL，替身环境无 WebGL，
// 组件按公开契约退回非定制绘制路径——两条路径由同一运动句柄驱动，契约在此已覆盖。

installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;

const { createMotionEngine } = await import('../../WebUI/modules/motion.js');
const { mountScheduleFields, renderScheduleFields } = await import('../../WebUI/modules/alert-switch.js');
const { createEventDraft } = await import('../../WebUI/modules/event-draft.js');
const { simNow } = await import('../../WebUI/modules/environment.js');
const { cancelTopTransient, disposeViewEffects } = await import('../../WebUI/modules/view-effects.js');

const click = el => el.dispatchEvent({ type: 'click', target: el, detail: 1, stopPropagation() {}, preventDefault() {} });

// 挂载替身：真实 renderScheduleFields 输出 + 隔离可控时间引擎 + 展示层 dim 记录。
function setup({ notifyOnce = false, scheduled = true, reduceMotion = false } = {}) {
  disposeViewEffects(); // 隔离：清空上一用例的 disposers 与 transient 栈
  const motion = createMotionEngine({ reduceMotion });
  const draft = createEventDraft({ now: simNow });
  draft.change({ field: 'scheduled', value: scheduled });
  if (scheduled && notifyOnce) draft.change({ field: 'notifyOnce', value: true });
  const foot = new StubElement('div');
  foot.innerHTML = renderScheduleFields(draft.snapshot());
  createDocRoot().appendChild(foot); // 组件以 root.isConnected 守卫帧绘制，替身需挂到文档根
  const presentation = [];
  const controls = mountScheduleFields(foot, draft, () => {}, {
    setPresentation(opacity, inert) { presentation.push([opacity, inert]); },
    engine: motion
  });
  return {
    motion, draft, controls, presentation,
    pull: key => foot.querySelector(`[data-schedule-card="${key}"]`),
    card: () => foot.querySelector('#scheduleCard'),
    row: mode => foot.querySelector(`[data-schedule-mode="${mode}"]`),
    flight: () => controls.motion().card
  };
}

test('打开截止日期卡片：最新目标立即取得飞行目标，落位后卡片可交互', () => {
  const { motion, pull, card, flight } = setup();
  click(pull('due'));
  const handle = flight();
  assert.ok(handle, '挂载后公开只读飞行句柄');
  assert.equal(handle.target, 1, '点击即以最新目标为目标');
  assert.equal(handle.active, true, '展开转换立即启动');
  motion.advance(0.05);
  assert.ok(handle.value > 0, '展开沿目标推进');
  motion.advance(3);
  assert.equal(handle.value, 1);
  assert.equal(handle.active, false, '稳定到达后转换完成');
  assert.equal(card().hidden, false, '落位后卡片显示');
  assert.equal(card().inert, false, '落位后卡片接收输入');
  assert.equal(pull('due').getAttribute('aria-expanded'), 'true');
});

test('再次点击正在展开的卡片即收起（开 → 关往返）', () => {
  const { motion, pull, card, flight, presentation } = setup({ notifyOnce: true });
  click(pull('due'));
  motion.advance(0.05);
  click(pull('due'));
  assert.equal(flight().target, 0, '再次点击以收起为目标');
  motion.advance(3);
  assert.equal(card().hidden, true, '收起完成后卡片隐藏');
  assert.equal(card().inert, true);
  assert.equal(pull('due').getAttribute('aria-expanded'), 'false');
  assert.deepEqual(presentation.at(-1), [1, false], '收起后展示层恢复');
});

test('收起途中重开同一卡片：从当前值与速度继续（C⁰/C¹），不回到起点', () => {
  const { motion, pull, card, flight } = setup();
  click(pull('due'));
  motion.advance(0.12);
  click(pull('due'));
  motion.advance(0.07);
  const handle = flight();
  assert.ok(handle.active, '前置条件：收起转换进行中');
  const x0 = handle.value;
  const v0 = handle.velocity;
  assert.ok(Math.abs(v0) > 1e-4, '前置条件：采样点速度非零');
  click(pull('due'));
  assert.equal(handle.value, x0, '重定目标同瞬间值连续（C⁰）');
  assert.equal(handle.velocity, v0, '重定目标同瞬间速度连续（C¹）');
  assert.equal(handle.target, 1);
  motion.advance(3);
  assert.equal(handle.value, 1);
  assert.equal(card().hidden, false, '反向到达展开目标');
});

test('跨卡片直切：截止 → 提醒（A→B），运动状态延续且只有提醒内容在卡上', () => {
  const { motion, pull, card, flight } = setup({ notifyOnce: true });
  click(pull('due'));
  motion.advance(0.1);
  const x0 = flight().value;
  click(pull('reminder'));
  const handle = flight();
  assert.equal(handle.value, x0, '换卡不复位运动状态（同一视觉对象延续）');
  assert.equal(handle.target, 1, '换卡仍以展开为目标');
  assert.equal(pull('due').getAttribute('aria-expanded'), 'false', '旧目标退出');
  assert.equal(pull('reminder').getAttribute('aria-expanded'), 'true', '新目标立即取得交互权');
  const face = card().querySelector('.analog-face');
  assert.equal(face.hasAttribute('aria-pressed'), false, '提醒卡片内容（时刻表盘不可全天）已挂载');
  motion.advance(3);
  assert.equal(handle.value, 1);
  assert.equal(face.hasAttribute('aria-pressed'), false, '落位后仍是提醒内容');
});

test('跨卡片折返：提醒 → 截止（B→A），最终只有截止内容', () => {
  const { motion, pull, card, flight } = setup({ notifyOnce: true });
  click(pull('due'));
  motion.advance(3);
  click(pull('reminder'));
  motion.advance(0.08);
  click(pull('due'));
  assert.equal(flight().target, 1);
  motion.advance(3);
  assert.equal(flight().value, 1);
  const face = card().querySelector('.analog-face');
  assert.equal(face.hasAttribute('aria-pressed'), true, '回到截止内容（表盘可全天）');
});

test('连续打断 日期→提醒→提醒时刻→日期（A→B→C→A）：最终回到 A，无过时回放', () => {
  const { motion, pull, card, flight } = setup({ notifyOnce: true });
  click(pull('due'));
  click(pull('reminder'));
  click(pull('recurringReminder'));
  click(pull('due'));
  const handle = flight();
  assert.equal(handle.target, 1, '最新逻辑目标保持展开');
  motion.advance(3);
  assert.equal(handle.value, 1);
  const face = card().querySelector('.analog-face');
  assert.equal(face.hasAttribute('aria-pressed'), true, '最终内容是截止卡片');
  assert.equal(pull('due').getAttribute('aria-expanded'), 'true');
  assert.equal(pull('reminder').getAttribute('aria-expanded'), 'false');
  assert.equal(pull('recurringReminder').getAttribute('aria-expanded'), 'false');
});

test('失效回调不恢复旧面板：连续打断后草稿与展示层一致', () => {
  const { motion, pull, card, flight, draft, presentation } = setup({ notifyOnce: true });
  click(pull('due'));
  motion.advance(0.04);
  click(pull('reminder'));
  click(pull('due'));
  click(pull('reminder'));
  motion.advance(3);
  assert.equal(flight().value, 1);
  assert.equal(card().querySelector('.analog-face').hasAttribute('aria-pressed'), false, '只有最后目标的面板在场');
  const snapshot = draft.snapshot();
  assert.equal(snapshot.scheduled, true, '切换不改动草稿');
  assert.equal(snapshot.notifyOnce, true);
  assert.equal(presentation.at(-1)[1], true, '面板在场时编辑器内容仍让出输入');
});

test('单次 ↔ 循环模式行直切：从当前运动状态继续（C⁰/C¹），行交互权随最新目标', () => {
  const { motion, controls, draft, row } = setup();
  const mode = controls.motion().mode;
  assert.equal(mode.value, 0, '初始单次行在场');
  draft.change({ field: 'type', value: 'rule' });
  controls.syncMode();
  assert.equal(mode.target, 1);
  assert.equal(mode.active, true, '模式切换立即启动');
  motion.advance(0.06);
  const x0 = mode.value;
  const v0 = mode.velocity;
  assert.ok(Math.abs(v0) > 1e-4, '前置条件：采样点速度非零');
  draft.change({ field: 'type', value: 'once' });
  controls.syncMode();
  assert.equal(mode.value, x0, '反向同瞬间值连续（C⁰）');
  assert.equal(mode.velocity, v0, '反向同瞬间速度连续（C¹）');
  assert.equal(mode.target, 0);
  motion.advance(3);
  assert.equal(mode.value, 0);
  assert.equal(mode.active, false);
  assert.equal(row('once').inert, false, '单次行接收输入');
  assert.equal(row('recurring').inert, true, '循环行退出输入');
  assert.equal(row('recurring').style.visibility, 'hidden');
});

test('重复 syncMode 相同类型：不产生新转换（幂等）', () => {
  const { motion, controls, draft, row } = setup();
  const mode = controls.motion().mode;
  draft.change({ field: 'type', value: 'rule' });
  controls.syncMode();
  motion.advance(3);
  assert.equal(mode.active, false);
  controls.syncMode();
  assert.equal(mode.active, false, '相同目标重复同步不重启');
  assert.equal(mode.value, 1);
  motion.advance(1);
  assert.equal(row('recurring').inert, false);
  assert.equal(row('once').inert, true);
});

test('Esc 经 transient 栈收起面板，栈空后 Esc 不再作用', () => {
  const { motion, pull, card, flight } = setup();
  click(pull('due'));
  motion.advance(0.06);
  assert.equal(cancelTopTransient(), true, '顶部 transient 是面板收起');
  assert.equal(flight().target, 0);
  motion.advance(3);
  assert.equal(card().hidden, true);
  assert.equal(cancelTopTransient(), false, '收起后栈已清空');
});

test('编辑器卸载：运动句柄释放，无残留帧任务或输入捕获', () => {
  const { motion, pull, card, flight, controls } = setup({ notifyOnce: true });
  click(pull('due'));
  motion.advance(0.05);
  disposeViewEffects();
  assert.equal(flight(), null, '飞行句柄已随卸载释放');
  assert.equal(controls.motion().mode.released, true, '模式句柄已释放');
  assert.equal(card().hidden, true);
  motion.advance(1);
  assert.equal(card().hidden, true, '卸载后推进无异常任务改写面板');
});

test('退场中重开随后销毁：反向连续，销毁后无残留视觉任务', () => {
  const { motion, pull, card, flight } = setup();
  click(pull('due'));
  motion.advance(0.2);
  click(pull('due'));
  motion.advance(0.05);
  const x0 = flight().value;
  const v0 = flight().velocity;
  assert.ok(Math.abs(v0) > 1e-4, '前置条件：退场中速度非零');
  click(pull('due'));
  assert.equal(flight().value, x0, '退场中重开从当前值继续');
  assert.equal(flight().velocity, v0);
  assert.equal(flight().target, 1);
  disposeViewEffects();
  assert.equal(flight(), null);
  assert.equal(card().hidden, true);
  motion.advance(1);
  assert.equal(card().hidden, true, '销毁后无残留任务改写面板');
});

test('减弱动态效果：无过冲展开，打断与反向仍连续可用', () => {
  const { motion, pull, card, flight } = setup({ reduceMotion: true });
  click(pull('due'));
  assert.equal(flight().active, true);
  let max = 0;
  for (let i = 0; i < 90; i++) {
    motion.advance(1 / 30);
    max = Math.max(max, flight().value);
  }
  assert.ok(max <= 1, '临界阻尼无过冲');
  assert.equal(flight().value, 1);
  assert.equal(card().hidden, false, '减弱动态下仍完整到达展开目标');
  click(pull('due'));
  motion.advance(0.05);
  const x0 = flight().value;
  click(pull('due'));
  assert.equal(flight().value, x0, '减弱动态下打断仍值连续');
  motion.advance(3);
  assert.equal(card().hidden, false, '减弱动态下反向仍可达目标');
});

test('reveal 打开每周触发日卡：返回拉出按钮，落位后可交互', () => {
  const { motion, controls, card, flight } = setup();
  const btn = controls.reveal('weekdays');
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  assert.ok(card().querySelector('.schedule-card-weekdays'), '工作日选择内容挂载');
  motion.advance(3);
  assert.equal(flight().value, 1);
  assert.equal(card().inert, false);
});

test('点击面板外收起，面板内点击不收起', () => {
  const { motion, pull, card, flight } = setup();
  click(pull('due'));
  motion.advance(3);
  document.dispatchEvent({ type: 'click', target: card(), stopPropagation() {} });
  assert.equal(flight().target, 1, '面板内点击不收起');
  document.dispatchEvent({ type: 'click', target: new StubElement('div'), stopPropagation() {} });
  assert.equal(flight().target, 0, '面板外点击收起');
  motion.advance(3);
  assert.equal(card().hidden, true);
});
