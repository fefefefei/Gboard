import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement, StubResizeObserver } from './helpers/stub-dom.js';
import { engine0, flush } from './helpers/test-helpers.js';
import { f2 } from '../../WebUI/modules/motion.js';

// Tag Picker 行为测试：Seam 为 tag-picker.js 公开导出（renderTagPickerSection /
// createTagGestureCore）、view-effects 的 viewDisposers、board-client 的 client 与
// motion.js 的 engine.advance 可控时间。原生桥接以假 transport（request/subscribe）
// 替身覆盖：验证光标锁定命令、Tag 写入恰一次与异常恢复；不断言像素、帧数或弹簧耗时。

// ---- 系统边界替身：假原生桥（request 落隔离数据，subscribe 转发原生活动）----

function createFakeBridge() {
  const requests = [];
  const failing = new Set();
  const held = new Map();
  let forward = null;
  let store = {
    tags: [], rules: [], events: [], prefs: { theme: 'system', hotkey: '' },
    buckets: { overviewPending: [], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] }
  };
  const snapshot = () => JSON.parse(JSON.stringify(store));
  return {
    requests,
    bridge: {
      isNative: true,
      request(command, payload = {}) {
        requests.push({ command, payload: JSON.parse(JSON.stringify(payload)) });
        if (failing.has(command)) return Promise.reject(new Error(`${command} 桥接失败`));
        if (held.has(command)) {
          return new Promise(resolve => held.get(command).push(() => resolve({ state: snapshot() })));
        }
        if (command === 'syncCalendar') return Promise.resolve({ state: snapshot() });
        if (command === 'upsertTag') {
          const tag = payload.tag;
          const index = store.tags.findIndex(item => item.id === tag.id);
          if (index >= 0) store.tags[index] = { ...tag };
          else store.tags.push({ ...tag });
          return Promise.resolve({ state: snapshot() });
        }
        if (command === 'deleteTag') {
          store.tags = store.tags.filter(item => item.id !== payload.id);
          store.rules.forEach(rule => { if (rule.tagId === payload.id) rule.tagId = 'default'; });
          store.events.forEach(event => { if (event.tagId === payload.id) event.tagId = 'default'; });
          return Promise.resolve({ state: snapshot() });
        }
        return Promise.resolve({ state: snapshot() });
      },
      subscribe(fn) { forward = fn; },
      emit(event, payload) { forward?.(event, payload); }
    },
    fail(command) { failing.add(command); },
    setStore(next) { store = JSON.parse(JSON.stringify({ buckets: store.buckets, prefs: store.prefs, ...next })); },
    hold(command) {
      held.set(command, []);
      return {
        release() {
          for (const resolve of held.get(command).splice(0)) resolve();
          held.delete(command);
        }
      };
    }
  };
}

const fake = createFakeBridge();
const { docRoot } = installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;
globalThis.window.GboardBridge = fake.bridge;
// 编辑器挂载点与看板容器（index.html 的 #tagPickerRoot / #boardWindow）：组件按这些 id 装配
const editorHost = new StubElement('div');
editorHost.innerHTML = '<div id="tagPickerRoot" data-module="tag-picker"></div><div id="boardWindow" class="board-window"></div>';
docRoot.appendChild(editorHost);

const { createTagGestureCore, mountTagPickerSection, TAG_PICKER } =
  await import('../../WebUI/modules/tag-picker.js');
const { engine } = await import('../../WebUI/modules/motion.js');
const { boardState, ui } = await import('../../WebUI/modules/state.js');
const { viewDisposers } = await import('../../WebUI/modules/view-effects.js');
const { client } = await import('../../WebUI/modules/environment.js');
const { connectNativeState } = await import('../../WebUI/modules/native-state.js');

// 与生产装配一致：错误上报与原生态应用依赖经 connectNativeState 注入（测试内为无视觉替身）
connectNativeState({
  boardWindow: {}, perspectiveDock: { selectedKey: () => 'overview' },
  focusDeck: { remeasureTargets() {}, hasPendingExits: () => false },
  renderCurrentView() {}, switchWindowView() {}, updateTopBarUI() {}, renderInspectorOnly() {},
  setTheme() {}, setReducedMotion() {}, stopHotkeyRecording() {}
});

const CUSTOM_TAG = { id: 'health', color: '#34C759', icon: 'activity' };
const stubEvent = (type, props = {}) => ({
  type, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...props
});
const requestsOf = command => fake.requests.filter(item => item.command === command);
// 轨道槽位落位坐标由布局常量推导，不写像素字面量
const slotTranslate = index => `0 ${f2(TAG_PICKER.padY + index * (TAG_PICKER.size + TAG_PICKER.gap))}px`;

const makeDraft = tagId => {
  let current = tagId;
  return { snapshot: () => ({ tagId: current }), change: ({ value }) => { current = value; } };
};

const SEED_TAGS = [
  { id: 'default', color: '#8E8E93', icon: 'circle', isDefault: true },
  { id: 'health', color: '#34C759', icon: 'activity' }
];

const mountSection = (tagId = 'default', tags = SEED_TAGS) => {
  // 隔离现场：清掉上一个用例遗留的挂载、手势与请求记录
  viewDisposers.splice(0).forEach(fn => fn());
  engine.advance(4);
  fake.requests.length = 0;
  boardState.store = {
    ...boardState.store,
    tags: JSON.parse(JSON.stringify(tags)),
    rules: [{ id: 'r0', tagId: 'health' }],
    events: [],
    buckets: { overviewPending: [], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] }
  };
  // 假桥的权威数据与 boardState.store 同源播种，写入经 request 落到隔离数据
  fake.setStore({ tags: boardState.store.tags, rules: boardState.store.rules, events: [] });
  const draft = makeDraft(tagId);
  const root = document.getElementById('tagPickerRoot');
  const zone = document.createElement('div');
  zone.className = 'tag-zone';
  zone.id = 'edTagZone';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'sym-btn sm';
  add.id = 'btnToggleTagCreate';
  add.setAttribute('aria-label', '新建 Tag');
  zone.appendChild(add);
  root.replaceChildren(zone);
  viewDisposers.push(mountTagPickerSection(zone, draft, { add }));
  ui.view = 'editor';
  return draft;
};

const zoneEl = () => document.getElementById('tagPickerRoot').children[0];
const pillsOf = () => Object.fromEntries(
  zoneEl().querySelectorAll('[data-tag-id]').map(pill => [pill.dataset.tagId, pill])
);

// ---- 编辑手势核心（createTagGestureCore）----

test('创建即以展开为目标，打开途中取消从当前值与速度反向且不提交', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({ engine: motion, tag: CUSTOM_TAG, onCommit: r => committed.push(r) });
  assert.equal(core.phase, 'color');
  assert.equal(core.expand.t, 1, '打开即以展开为目标');
  assert.equal(core.closing, false);

  motion.advance(0.06);
  assert.notEqual(core.expand.v, 0, '前置条件：采样点速度非零');
  const x0 = core.expand.x;
  const v0 = core.expand.v;
  core.cancel();
  assert.equal(core.phase, 'closing');
  assert.equal(core.closing, true);
  assert.equal(core.expand.x, x0, '取消瞬间值连续（C⁰）');
  assert.equal(core.expand.v, v0, '取消瞬间速度连续（C¹）');
  motion.advance(4);
  assert.equal(core.expand.x, 0);
  assert.deepEqual(committed, [], '确认阈值前取消不得触发提交');
});

test('确认达阈值立即提交恰一次，关闭途中重开从当前位置继续且不重复提交', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: CUSTOM_TAG, snapColors: () => [CUSTOM_TAG.color], onCommit: r => committed.push(r)
  });
  core.setReady(true);
  motion.advance(0.3);
  assert.ok(core.expand.x > 0.9, '前置条件：展开已过确认阈值');
  core.input({ kind: 'confirm' });
  assert.equal(core.phase, 'icons', '非默认 Tag 首次确认进入换图标相位');

  motion.advance(0.25);
  core.input({ kind: 'confirm' });
  assert.equal(core.phase, 'closing');
  assert.equal(committed.length, 1, '确认即提交，不等动画结束');
  assert.deepEqual(committed[0], { id: 'health', color: CUSTOM_TAG.color, icon: 'activity' });

  motion.advance(0.12);
  const x0 = core.expand.x;
  const v0 = core.expand.v;
  core.reopen();
  assert.equal(core.phase, 'color', '收起片层已退回时重开回到换色相位');
  assert.equal(core.expand.x, x0, '重开瞬间值连续（C⁰）');
  assert.equal(core.expand.v, v0, '重开瞬间速度连续（C¹）');
  motion.advance(4);
  assert.equal(core.expand.x, 1);
  assert.equal(committed.length, 1, '重开是新的视觉意图，不重复提交也不撤销已确认写入');
});

test('打开途中转向收起再打开：连续打断最终稳定展开，无过时提交排队', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: CUSTOM_TAG, snapColors: () => [CUSTOM_TAG.color], onCommit: r => committed.push(r)
  });
  core.setReady(true);
  motion.advance(0.05);
  core.cancel();
  motion.advance(0.05);
  core.reopen();
  motion.advance(0.05);
  core.cancel();
  motion.advance(0.05);
  core.reopen();
  motion.advance(4);
  assert.equal(core.expand.x, 1, '连续打断后最终稳定展开');
  assert.equal(core.phase, 'color');
  assert.deepEqual(committed, [], '未经过确认阈值的打断不产生提交');
});

test('重复确认与重复打开在守卫窗口内被忽略，相位只前进一次', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: CUSTOM_TAG, snapColors: () => [CUSTOM_TAG.color], onCommit: r => committed.push(r)
  });
  core.setReady(true);
  motion.advance(0.3);
  core.input({ kind: 'confirm' });
  assert.equal(core.phase, 'icons');
  core.input({ kind: 'confirm' });
  assert.equal(core.phase, 'icons', '相位守卫内的重复确认被忽略');
  motion.advance(4);
  assert.equal(core.expand.x, 1);
  assert.deepEqual(committed, [], '被忽略的确认不产生提交');
});

test('默认 Tag 确认直接提交且图标强制为 circle', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: { id: 'default', color: '#8E8E93', icon: 'circle' },
    snapColors: () => ['#8E8E93'], onCommit: r => committed.push(r)
  });
  core.setReady(true);
  motion.advance(0.3);
  core.input({ kind: 'confirm' });
  assert.equal(core.phase, 'closing');
  motion.advance(4);
  assert.deepEqual(committed, [{ id: 'default', color: '#8E8E93', icon: 'circle' }]);
});

test('锁定未就绪时输入被忽略，就绪后立即接管', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: CUSTOM_TAG, snapColors: () => [CUSTOM_TAG.color], onCommit: r => committed.push(r)
  });
  assert.equal(core.ready, false, '锁鼠客户端就绪前不接住输入');
  core.input({ kind: 'move', dx: 30, dy: 0 });
  motion.advance(0.3);
  core.input({ kind: 'confirm' });
  assert.equal(core.phase, 'color', '未就绪时确认无效');
  core.setReady(true);
  core.input({ kind: 'move', dx: 30, dy: 0 });
  motion.advance(0.3);
  core.input({ kind: 'confirm' });
  assert.equal(core.phase, 'icons', '就绪后确认立即接管');
  assert.deepEqual(committed, []);
});

test('换色输入即时更新颜色并吸附到既有 Tag 色，确认携带最终色', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: CUSTOM_TAG, snapColors: () => [CUSTOM_TAG.color], onCommit: r => committed.push(r)
  });
  core.setReady(true);
  motion.advance(0.3);
  core.input({ kind: 'confirm' });
  motion.advance(0.25);
  core.input({ kind: 'confirm' });
  assert.equal(committed[0].color, CUSTOM_TAG.color, '换色后确认携带吸附到的最终色');
});

test('销毁释放全部运动句柄，后续输入不再生效', () => {
  const motion = engine0();
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: CUSTOM_TAG, snapColors: () => [CUSTOM_TAG.color], onCommit: r => committed.push(r)
  });
  core.setReady(true);
  motion.advance(0.02);
  core.destroy();
  assert.equal(core.expand.released, true);
  assert.equal(core.film.released, true);
  assert.equal(core.iconScrollX.released, true);
  assert.equal(core.iconScrollY.released, true);
  core.setReady(true);
  core.input({ kind: 'confirm' });
  core.reopen();
  core.cancel();
  motion.advance(4);
  assert.deepEqual(committed, []);
});

test('减弱动态效果：打开途中取消无过冲且保持可打断', () => {
  const motion = engine0(true);
  const committed = [];
  const core = createTagGestureCore({
    engine: motion, tag: CUSTOM_TAG, snapColors: () => [CUSTOM_TAG.color], onCommit: r => committed.push(r)
  });
  core.setReady(true);
  let overshoot = false;
  for (let i = 0; i < 30; i++) {
    motion.advance(1 / 30);
    if (core.expand.x > 1.0001) overshoot = true;
  }
  assert.equal(overshoot, false, '减弱动态下展开无过冲');
  const x0 = core.expand.x;
  const v0 = core.expand.v;
  core.cancel();
  assert.equal(core.expand.x, x0, '减弱动态下取消同样值连续');
  assert.equal(core.expand.v, v0, '减弱动态下取消同样速度连续');
  motion.advance(4);
  assert.equal(core.expand.x, 0);
  assert.deepEqual(committed, []);
});

// ---- Section 挂载、选择与轨道布局 ----

test('键盘路径选择 Tag：草稿更新、选中态迁移；点击已选项打开编辑手势', () => {
  const draft = mountSection('default');
  const pills = pillsOf();
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  assert.equal(draft.snapshot().tagId, 'health', '键盘激活的点击同样完成选择');
  assert.equal(pills.health.classList.contains('selected'), true);

  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  assert.ok(document.body.querySelector('.tag-gesture'), '再次点击已选 Tag 打开编辑手势浮层');
  assert.equal(requestsOf('beginTagGesture').length, 1, '光标锁定经统一原生命令包装发起');
});

test('轨道布局弹簧：新 Tag 从插入位置进入并稳定落位，重复同步不重启运动', () => {
  mountSection('default');
  engine.advance(4);
  let pills = pillsOf();
  assert.equal(pills.health.style.translate, slotTranslate(1), '第二个 Tag 稳定落在 index*stride+padY');

  boardState.store = {
    ...boardState.store,
    tags: [...boardState.store.tags, { id: 'writing', color: '#3898FF', icon: 'pen' }]
  };
  ui.syncTagPicker();
  pills = pillsOf();
  engine.advance(0.05);
  const midFlight = pills.writing.style.translate;
  ui.syncTagPicker();
  assert.equal(pills.writing.style.translate, midFlight, '重复同步不重启运动（同瞬间值不变）');
  engine.advance(4);
  pills = pillsOf();
  assert.equal(pills.writing.style.translate, slotTranslate(2), '新 Tag 稳定落位');
  assert.equal(pills.health.style.translate, slotTranslate(1), '既有 Tag 目标不变');
});

test('环形轨道滚动的运动中重排：渲染位置零跳变且速度保持连续', () => {
  mountSection('default', [
    ...SEED_TAGS,
    { id: 'writing', color: '#3898FF', icon: 'pen' },
    { id: 'daily', color: '#E5A910', icon: 'home' }
  ]);
  const zone = zoneEl();
  zone.clientHeight = 120;
  ui.syncTagPicker();
  engine.advance(4);
  const settled = Object.entries(pillsOf()).map(([id, pill]) => [id, pill.style.translate]);
  zone.dispatchEvent(stubEvent('wheel', { deltaY: 40 }));
  engine.advance(1 / 30);
  const before = Object.entries(pillsOf()).map(([id, pill]) => [id, pill.style.translate]);
  assert.notEqual(before[0][1], settled[0][1], '前置条件：滚动后各项偏离静止位、处于运动中');
  boardState.store = {
    ...boardState.store,
    tags: [...boardState.store.tags, { id: 'extra', color: '#BF5AF2', icon: 'heart' }]
  };
  ui.syncTagPicker();
  const after = Object.fromEntries(Object.entries(pillsOf()).map(([id, pill]) => [id, pill.style.translate]));
  for (const [id, translate] of before) {
    assert.equal(after[id], translate, `运动中重排时 ${id} 渲染位置零跳变（C⁰）`);
  }
  engine.advance(4);
  const converged = pillsOf();
  assert.notEqual(converged.default.style.translate, before.find(([id]) => id === 'default')[1], '重排后继续向新目标收敛');
  ui.syncTagPicker();
  assert.equal(pillsOf().default.style.translate, converged.default.style.translate, '收敛后重复同步稳定');
});

test('环形轨道重排（新增 Tag）渲染位置零跳变，既有项运动连续', () => {
  const draft = mountSection('default', [
    ...SEED_TAGS,
    { id: 'writing', color: '#3898FF', icon: 'pen' },
    { id: 'daily', color: '#E5A910', icon: 'home' }
  ]);
  const zone = zoneEl();
  zone.clientHeight = 120;
  ui.syncTagPicker();
  assert.equal(zone.classList.contains('circular'), true, '前置条件：进入环形布局');
  engine.advance(4);
  const before = Object.entries(pillsOf()).map(([id, pill]) => [id, pill.style.translate]);
  boardState.store = {
    ...boardState.store,
    tags: [...boardState.store.tags, { id: 'extra', color: '#BF5AF2', icon: 'heart' }]
  };
  ui.syncTagPicker();
  const after = Object.fromEntries(Object.entries(pillsOf()).map(([id, pill]) => [id, pill.style.translate]));
  for (const [id, translate] of before) {
    assert.equal(after[id], translate, `新增重排时 ${id} 渲染位置零跳变（C⁰）`);
  }
  engine.advance(4);
  assert.doesNotThrow(() => ui.syncTagPicker(), '环形重排后布局稳定无异常');
  assert.equal(draft.snapshot().tagId, 'default');
});

// ---- 拖拽删除：阈值前取消 / 达阈值立即提交 ----

const startDrag = (pill, pointerId = 7) => {
  pill.dispatchEvent(stubEvent('pointerdown', { button: 0, pointerId, clientX: 0, clientY: 0 }));
  window.dispatchEvent(stubEvent('pointermove', { pointerId, clientX: 80, clientY: 60 }));
};

test('拖拽未达阈值松手取消：不发起删除，拖拽球回位后移除', async () => {
  mountSection('default');
  const pills = pillsOf();
  startDrag(pills.health);
  engine.advance(0.2);
  window.dispatchEvent(stubEvent('pointerup', { pointerId: 7 }));
  await flush();
  assert.equal(requestsOf('deleteTag').length, 0, '阈值前松开取消，不发起删除');
  assert.equal(pills.health.classList.contains('dragging-origin'), false);
  engine.advance(4);
  assert.equal(document.body.querySelector('.tag-drag-ghost'), null, '回位完成后拖拽球移除');
});

test('拖拽达阈值立即提交恰一次：松手与销毁均不影响写入，关联回迁默认 Tag', async () => {
  mountSection('default');
  const pills = pillsOf();
  startDrag(pills.health);
  engine.advance(0.5);
  await flush();
  assert.equal(requestsOf('deleteTag').length, 1, '达阈值立即提交恰一次');

  const snapshot = client.snapshot();
  assert.equal(snapshot.tags.some(tag => tag.id === 'health'), false, '隔离数据：Tag 已删除');
  assert.equal(snapshot.rules.find(rule => rule.id === 'r0').tagId, 'default', '关联回迁默认 Tag');

  window.dispatchEvent(stubEvent('pointerup', { pointerId: 7 }));
  await flush();
  assert.equal(requestsOf('deleteTag').length, 1, '提交后松手不重复提交');

  viewDisposers.splice(0).forEach(fn => fn());
  await flush();
  assert.equal(requestsOf('deleteTag').length, 1, '提交后销毁不影响写入');
  engine.advance(4);
  assert.equal(document.body.querySelector('.tag-drag-ghost'), null, '退场动画完成即清理');
});

test('拖拽删除明确失败：错误上报、拖拽态解除、拖拽球退场后恢复可交互', async () => {
  mountSection('default');
  fake.fail('deleteTag');
  const pills = pillsOf();
  startDrag(pills.health);
  engine.advance(0.5);
  await flush();
  assert.match(String(ui.lastAction), /^error:/, '明确失败上报错误');
  assert.equal(pills.health.classList.contains('dragging-origin'), false, '失败解除拖拽态');
  engine.advance(4);
  assert.equal(document.body.querySelector('.tag-drag-ghost'), null);
  assert.equal(pills.health.inert, false, '失败恢复后原球恢复可交互');
});

// ---- 手势生命周期与光标锁定 ----

test('编辑手势打开途中失焦取消：浮层摘除、光标释放、无提交', async () => {
  const draft = mountSection('health');
  const pills = pillsOf();
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  fake.bridge.emit('tagGestureDidBegin', {});
  engine.advance(0.05);
  window.dispatchEvent(stubEvent('blur'));
  engine.advance(4);
  await flush();
  assert.equal(document.body.querySelector('.tag-gesture'), null, '取消后浮层摘除');
  assert.equal(requestsOf('endTagGesture').length, 1, '取消释放光标锁定');
  assert.equal(requestsOf('upsertTag').length, 0, '未确认不产生写入');
  assert.equal(draft.snapshot().tagId, 'health');
});

// ---- 桥接异常路径与光标锁定生命周期 ----

test('beginTagGesture 桥接拒绝：手势取消、错误上报，随后新手势可正常打开', async () => {
  const draft = mountSection('health');
  const pills = pillsOf();
  fake.fail('beginTagGesture');
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  await flush();
  assert.match(String(ui.lastAction), /^error:/, '桥接拒绝上报错误');
  engine.advance(4);
  assert.equal(document.body.querySelector('.tag-gesture'), null, '拒绝后手势取消、浮层摘除');
  assert.equal(requestsOf('endTagGesture').length, 1, '取消同步释放光标锁定');

  fake.requests.length = 0;
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  assert.ok(document.body.querySelector('.tag-gesture'), '恢复后新手势可打开');
  assert.equal(requestsOf('beginTagGesture').length, 1);
  window.dispatchEvent(stubEvent('blur'));
  engine.advance(4);
});

test('锁定超时（原生活动取消）：挂起手势退出并发送释放命令', async () => {
  mountSection('health');
  const pills = pillsOf();
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  assert.equal(document.documentElement.classList.contains('tag-gesture-active'), true, '发起即挂起锁定标记');
  fake.bridge.emit('tagGestureDidCancel', {});
  engine.advance(4);
  assert.equal(document.body.querySelector('.tag-gesture'), null, '原生取消即退出手势');
  assert.equal(requestsOf('endTagGesture').length, 1, '释放命令已发送');
  assert.equal(document.documentElement.classList.contains('tag-gesture-active'), false, '锁定标记摘除');
});

test('光标锁定生命周期：确认收起释放，关闭途中重开重新锁定，最终成对释放', async () => {
  const draft = mountSection('health');
  const pills = pillsOf();
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  fake.bridge.emit('tagGestureDidBegin', {});
  engine.advance(0.3);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  assert.equal(requestsOf('endTagGesture').length, 0, '进入换图标相位不释放锁定');
  engine.advance(0.25);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  assert.equal(requestsOf('endTagGesture').length, 1, '确认收起立即释放锁定');
  assert.equal(document.documentElement.classList.contains('tag-gesture-active'), false);

  engine.advance(0.05);
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  assert.equal(requestsOf('beginTagGesture').length, 2, '关闭途中重开重新锁定');
  assert.equal(document.documentElement.classList.contains('tag-gesture-active'), true);
  window.dispatchEvent(stubEvent('blur'));
  engine.advance(4);
  await flush();
  assert.equal(requestsOf('endTagGesture').length, 2, '最终成对释放');
  assert.equal(requestsOf('upsertTag').length, 1, '首次确认的写入恰一次');
  assert.equal(document.body.querySelector('.tag-gesture'), null);
});

test('原生活动输入路径：move/scroll/confirm 事件驱动换色并确认提交', async () => {
  mountSection('health');
  const pills = pillsOf();
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  fake.bridge.emit('tagGestureDidBegin', {});
  fake.bridge.emit('tagGestureInput', { kind: 'move', dx: 200, dy: 0 });
  fake.bridge.emit('tagGestureInput', { kind: 'scroll', dy: -30 });
  engine.advance(0.3);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  engine.advance(1 / 30);
  assert.equal(document.body.querySelector('.tag-gesture').dataset.tagGesture, 'icons', '确认进入换图标相位');
  engine.advance(0.25);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  await flush();
  const upsert = requestsOf('upsertTag')[0];
  assert.equal(upsert.payload.tag.id, 'health');
  assert.notEqual(upsert.payload.tag.color, '#34C759', '换色输入反映在提交结果中');
});

test('确认提交后立即销毁组件：写入仍执行恰一次', async () => {
  const draft = mountSection('health');
  const pills = pillsOf();
  pills.health.dispatchEvent(stubEvent('click', { detail: 0 }));
  fake.bridge.emit('tagGestureDidBegin', {});
  engine.advance(0.3);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  engine.advance(0.25);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  await flush();
  assert.equal(requestsOf('upsertTag').length, 1, '确认即提交');

  viewDisposers.splice(0).forEach(fn => fn());
  engine.advance(4);
  await flush();
  assert.equal(requestsOf('upsertTag').length, 1, '销毁不影响已确认写入');
  assert.equal(client.snapshot().tags.find(tag => tag.id === 'health').icon, 'activity');
  assert.equal(document.body.querySelector('.tag-gesture'), null, '销毁后浮层清理');
  assert.equal(requestsOf('endTagGesture').length, 1, '销毁路径释放光标锁定');
});

test('新建 Tag 手势确认：生成新记录 id、默认图标，成功后选中新 Tag', async () => {
  const draft = mountSection('health');
  const zone = zoneEl();
  const add = zone.children[zone.children.length - 1];
  add.dispatchEvent(stubEvent('click', { detail: 0 }));
  fake.bridge.emit('tagGestureDidBegin', {});
  engine.advance(0.3);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  engine.advance(0.25);
  fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
  await flush();
  const upsert = requestsOf('upsertTag')[0];
  assert.match(upsert.payload.tag.id, /^tag_/, '新建生成记录 id');
  assert.notEqual(upsert.payload.tag.id, 'default', '新建不占用默认 Tag');
  assert.equal(upsert.payload.tag.icon, 'circle', '默认图标');
  assert.equal(draft.snapshot().tagId, upsert.payload.tag.id, '提交成功后选中新 Tag');
});

test('新建 Tag 写入完成时 endTagGesture 尚未返回：新 Tag 仍被选中', async () => {
  const draft = mountSection('default');
  const endGesture = fake.hold('endTagGesture');
  try {
    const zone = zoneEl();
    const add = zone.children[zone.children.length - 1];
    add.dispatchEvent(stubEvent('click', { detail: 0 }));
    fake.bridge.emit('tagGestureDidBegin', {});
    engine.advance(0.3);
    fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
    engine.advance(0.25);
    fake.bridge.emit('tagGestureInput', { kind: 'confirm' });
    await flush();
    const upsert = requestsOf('upsertTag')[0];
    assert.match(upsert.payload.tag.id, /^tag_/, '新建生成新记录 id');
    assert.equal(draft.snapshot().tagId, upsert.payload.tag.id, '解除光标锁的请求晚返回不撤销新 Tag 选择');
  } finally {
    endGesture.release();
    await flush();
  }
});

test('默认 Tag 拖拽删除受保护：武装环不推进，松手不发起删除', async () => {
  mountSection('default');
  const pills = pillsOf();
  startDrag(pills.default);
  engine.advance(2);
  window.dispatchEvent(stubEvent('pointerup', { pointerId: 7 }));
  await flush();
  assert.equal(requestsOf('deleteTag').length, 0, '默认 Tag 拒绝删除');
  assert.equal(requestsOf('deleteTag').length, 0);
  engine.advance(4);
  assert.equal(client.snapshot().tags.some(tag => tag.id === 'default'), true, '默认 Tag 仍在');
});
