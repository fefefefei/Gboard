import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubResizeObserver } from './helpers/stub-dom.js';

// 分段选择与二态开关行为测试：Seam 为 view-effects 弹性指示器机制（mountElasticSegmented/
// syncElastic）、segmented-control 选择组件（createSegmentedCore/mountSegmented/mountToggleSwitch）
// 与 motion.js 的 engine.advance 可控时间。运动值与速度经只读运动句柄观察，不断言像素、帧数或耗时。

installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;

const { createMotionEngine, TOKENS } = await import('../../WebUI/modules/motion.js');
const { mountElasticSegmented, syncElastic, viewDisposers } = await import('../../WebUI/modules/view-effects.js');
const { createSegmentedCore, mountSegmented, mountToggleSwitch } = await import('../../WebUI/modules/segmented-control.js');
const { StubElement } = await import('./helpers/stub-dom.js');

// 选项几何替身：offsetLeft/offsetWidth 是注入的布局输入，不是渲染测量。
function buildGroup(geometry, { initialOn = 0 } = {}) {
  const group = new StubElement('div');
  group.setAttribute('role', 'group');
  const buttons = geometry.map(({ left, width }, index) => {
    const button = new StubElement('button');
    button.classList.add('seg-pill');
    button.setAttribute('data-value', `opt${index}`);
    button.innerHTML = `<span>opt${index}</span>`;
    if (index === initialOn) button.classList.add('on');
    button.offsetLeft = left;
    button.offsetWidth = width;
    group.appendChild(button);
    return button;
  });
  return { group, buttons };
}

const GEOMETRY = [{ left: 0, width: 40 }, { left: 44, width: 60 }, { left: 108, width: 50 }];

test('弹性指示器挂载后立即落位到当前选中项', () => {
  const motion = createMotionEngine();
  const { group } = buildGroup(GEOMETRY);
  const controls = mountElasticSegmented(group, { engine: motion });
  assert.equal(controls.motion.left.value, 0, '左边缘落位到选中项左缘');
  assert.equal(controls.motion.right.value, 40, '右边缘落位到选中项右缘');
  assert.equal(controls.motion.left.target, 0);
  assert.equal(controls.motion.right.target, 40);
  assert.equal(controls.motion.left.active, false, '初始落位是已完成的转换');
  assert.ok(group.querySelector('.seg-pills-track'), '挂载建立指示器轨道结构');
  assert.ok(group.classList.contains('elastic-mounted'));
});

test('选中类变化经 sync 重定目标并收敛；重复同步相同状态不重建转换', () => {
  const motion = createMotionEngine();
  const { group, buttons } = buildGroup(GEOMETRY);
  const controls = mountElasticSegmented(group, { engine: motion });
  buttons[1].classList.add('on');
  buttons[0].classList.remove('on');
  controls.sync(false);
  assert.equal(controls.motion.left.target, 44, '重定目标跟随最新选中项');
  assert.equal(controls.motion.right.target, 104);
  assert.ok(controls.motion.left.active, '新转换进行中');
  motion.advance(4);
  assert.equal(controls.motion.left.value, 44);
  assert.equal(controls.motion.right.value, 104);
  const secondSyncActive = (controls.sync(false), controls.motion.left.active);
  assert.equal(secondSyncActive, false, '相同状态重复同步不产生新转换（不重播动画）');
  assert.equal(controls.motion.left.value, 44);
});

test('往返途中反向：从当前值与速度继续，不回到起点', () => {
  const motion = createMotionEngine();
  const { group, buttons } = buildGroup(GEOMETRY);
  const controls = mountElasticSegmented(group, { engine: motion });
  buttons[1].classList.add('on');
  buttons[0].classList.remove('on');
  controls.sync(false);
  motion.advance(0.05);
  assert.notEqual(controls.motion.left.velocity, 0, '前置条件：采样点速度非零');
  const x0 = controls.motion.left.value;
  const v0 = controls.motion.left.velocity;
  buttons[0].classList.add('on');
  buttons[1].classList.remove('on');
  controls.sync(false);
  assert.equal(controls.motion.left.value, x0, '反向瞬间值连续（C⁰）');
  assert.equal(controls.motion.left.velocity, v0, '反向瞬间速度连续（C¹）');
  motion.advance(4);
  assert.equal(controls.motion.left.value, 0, '最终回到 A');
  assert.equal(controls.motion.right.value, 40);
});

test('跨目标连续切换：无需复位，最终收敛最后一个目标', () => {
  const motion = createMotionEngine();
  const { group, buttons } = buildGroup(GEOMETRY);
  const controls = mountElasticSegmented(group, { engine: motion });
  buttons[1].classList.add('on');
  buttons[0].classList.remove('on');
  controls.sync(false);
  motion.advance(0.04);
  buttons[2].classList.add('on');
  buttons[1].classList.remove('on');
  controls.sync(false);
  assert.equal(controls.motion.left.target, 108, '新目标立即取得运动权');
  motion.advance(4);
  assert.equal(controls.motion.left.value, 108);
  assert.equal(controls.motion.right.value, 158);
});

test('syncElastic 注册表路径：按组元素分发重定目标，未挂载组为无操作', () => {
  const motion = createMotionEngine();
  const { group, buttons } = buildGroup(GEOMETRY);
  const controls = mountElasticSegmented(group, { engine: motion });
  buttons[1].classList.add('on');
  buttons[0].classList.remove('on');
  syncElastic(group, false);
  assert.equal(controls.motion.left.target, 44, '注册表分发与组上 sync 等价');
  motion.advance(4);
  assert.equal(controls.motion.left.value, 44);
  const detached = new StubElement('div');
  assert.doesNotThrow(() => syncElastic(detached, false), '未挂载组同步为无操作');
  syncElastic(group, true);
  assert.equal(controls.motion.left.value, 44, '立即落位保持目标');
});

test('dispose 释放运动状态与帧写入，销毁后输入与同步不再生效', () => {
  const motion = createMotionEngine();
  const { group, buttons } = buildGroup(GEOMETRY);
  const controls = mountElasticSegmented(group, { engine: motion });
  const indicator = group.querySelector('.elastic-seg-ind');
  buttons[1].classList.add('on');
  buttons[0].classList.remove('on');
  controls.sync(false);
  motion.advance(0.05);
  controls.dispose();
  assert.equal(controls.motion.left.released, true, '句柄随 dispose 释放');
  assert.equal(controls.motion.right.released, true);
  const frozenTransform = indicator.style.transform;
  motion.advance(1 / 30);
  assert.equal(indicator.style.transform, frozenTransform, '销毁后不再有帧写入');
  buttons[2].classList.add('on');
  buttons[1].classList.remove('on');
  assert.doesNotThrow(() => controls.sync(false), '销毁后同步为无操作');
  assert.equal(controls.motion.left.target, 44, '销毁后重定目标不再生效');
  controls.dispose();
  assert.equal(controls.motion.left.released, true, '重复 dispose 安全');
});

test('减弱动态效果注入：重定目标无过冲且保留打断能力', () => {
  const motion = createMotionEngine({ reduceMotion: true });
  const { group, buttons } = buildGroup(GEOMETRY);
  const controls = mountElasticSegmented(group, { engine: motion });
  buttons[1].classList.add('on');
  buttons[0].classList.remove('on');
  controls.sync(false);
  for (let i = 0; i < 60; i++) {
    motion.advance(1 / 30);
    assert.ok(controls.motion.left.value <= 44 + 1e-9, `减弱动态效果下不得越过目标（x=${controls.motion.left.value}）`);
  }
  assert.equal(controls.motion.left.value, 44);
});

test('少于两个选项的组不挂载机制', () => {
  const motion = createMotionEngine();
  const { group } = buildGroup([{ left: 0, width: 40 }]);
  const controls = mountElasticSegmented(group, { engine: motion });
  assert.equal(controls, undefined);
  assert.ok(!group.classList.contains('elastic-mounted'));
});

// —— 选择核心：互斥选择与二态开关共用的选择状态机 ——

test('互斥选择 A→B：选择回调恰一次，选中项立即更新', () => {
  const seen = [];
  const core = createSegmentedCore({ options: ['a', 'b', 'c'], selected: 'a', onSelect: key => seen.push(key) });
  assert.equal(core.selected, 'a');
  core.select('b');
  assert.deepEqual(seen, ['b']);
  assert.equal(core.selected, 'b');
  core.select('c');
  core.select('a');
  assert.deepEqual(seen, ['b', 'c', 'a'], '往返各产生一次选择回调');
  assert.equal(core.selected, 'a');
});

test('重复选择相同项与未知项为幂等无操作，不重复回调', () => {
  const seen = [];
  const core = createSegmentedCore({ options: ['a', 'b'], selected: 'a', onSelect: key => seen.push(key) });
  core.select('a');
  core.select('missing');
  core.select('a');
  assert.deepEqual(seen, [], '已选中项与未知项不得产生选择回调');
  assert.equal(core.selected, 'a');
});

test('禁用忽略选择，恢复后可用', () => {
  const seen = [];
  const core = createSegmentedCore({ options: ['a', 'b'], selected: 'a', onSelect: key => seen.push(key) });
  core.setEnabled(false);
  core.select('b');
  assert.deepEqual(seen, [], '禁用期间选择无效');
  assert.equal(core.selected, 'a');
  core.setEnabled(true);
  core.select('b');
  assert.deepEqual(seen, ['b']);
});

test('外部真源 setSelected 静默同步，不触发选择回调', () => {
  const seen = [];
  const core = createSegmentedCore({ options: ['a', 'b'], selected: 'a', onSelect: key => seen.push(key) });
  core.setSelected('b');
  assert.equal(core.selected, 'b');
  assert.deepEqual(seen, [], '真源同步不是用户选择');
  core.setSelected('b');
  assert.equal(core.selected, 'b');
  core.select('b');
  assert.deepEqual(seen, [], '同步后的重复选择仍幂等');
});

test('destroy 后选择输入不再生效', () => {
  const seen = [];
  const core = createSegmentedCore({ options: ['a', 'b'], selected: 'a', onSelect: key => seen.push(key) });
  core.destroy();
  assert.equal(core.released, true);
  core.select('b');
  core.setSelected('b');
  assert.deepEqual(seen, [], '销毁后无选择回调');
  assert.equal(core.selected, 'a', '销毁后选择状态冻结');
});

// —— 组适配器（mountSegmented）：互斥选择组，DOM .on 类为外部可写投影 ——

const fireClick = (el, target) => (el.listeners.click || []).forEach(fn =>
  fn({ target, preventDefault() {}, stopPropagation() {} }));

function mountGroup({ onSelect, engine: motion = createMotionEngine(), geometry = GEOMETRY } = {}) {
  const { group, buttons } = buildGroup(geometry);
  const controls = mountSegmented(group, { onSelect, engine: motion });
  return { group, buttons, controls, motion };
}

test('点击未选中项：立即接受为最新目标（乐观回显 + 指示器重定目标 + 单次回调）', () => {
  const seen = [];
  const { group, buttons, controls } = mountGroup({ onSelect: (key, el) => seen.push([key, el]) });
  fireClick(group, buttons[1]);
  assert.deepEqual(seen, [['opt1', buttons[1]]], '业务回调携带选项键与元素');
  assert.ok(buttons[1].classList.contains('on'), '选中投影立即跟随最新选择');
  assert.ok(!buttons[0].classList.contains('on'), '旧选中项立即退位');
  assert.equal(buttons[1].attrs['aria-pressed'], 'true', '无障碍状态与选中项一致');
  assert.equal(buttons[0].attrs['aria-pressed'], 'false');
  assert.equal(controls.elastic.motion.left.target, 44, '指示器立即重定目标');
  fireClick(group, buttons[2]);
  assert.deepEqual(seen, [['opt1', buttons[1]], ['opt2', buttons[2]]], '每次有效选择恰一次回调');
});

test('点击已选中项为幂等无操作：不回调、不改投影、不重播指示器', () => {
  const seen = [];
  const { group, buttons, controls } = mountGroup({ onSelect: key => seen.push(key) });
  fireClick(group, buttons[0]);
  assert.deepEqual(seen, [], '已选中项不产生选择回调');
  fireClick(group, buttons[1]);
  controls.sync(false);
  const targets = [controls.elastic.motion.left.target, controls.elastic.motion.right.target];
  fireClick(group, buttons[1]);
  assert.deepEqual(seen, ['opt1'], '选中途中重复点击同一项不重复回调');
  assert.equal(controls.elastic.motion.left.target, targets[0], '指示器目标不变');
  assert.ok(controls.elastic.motion.left.active || controls.elastic.motion.left.value === targets[0], '运动不被重启');
});

test('外部真源改写选中类后点击以 DOM 为准，不产生冗余回调', () => {
  const seen = [];
  const { group, buttons } = mountGroup({ onSelect: key => seen.push(key) });
  buttons[1].classList.add('on');
  buttons[0].classList.remove('on');
  buttons[1].setAttribute('aria-pressed', 'true');
  buttons[0].setAttribute('aria-pressed', 'false');
  fireClick(group, buttons[1]);
  assert.deepEqual(seen, [], '真源已指向该项，点击是幂等无操作');
  fireClick(group, buttons[2]);
  assert.deepEqual(seen, ['opt2'], '切换到真源之外的目标仍产生回调');
});

test('禁用选项忽略点击', () => {
  const seen = [];
  const { group, buttons } = mountGroup({ onSelect: key => seen.push(key) });
  buttons[1].disabled = true;
  fireClick(group, buttons[1]);
  assert.deepEqual(seen, [], '禁用项不产生选择回调');
  assert.ok(!buttons[1].classList.contains('on'), '禁用项不改写选中投影');
});

test('点击选项内部元素与点击选项本身同路径（同一手势规则）', () => {
  const seen = [];
  const { group, buttons } = mountGroup({ onSelect: key => seen.push(key) });
  const inner = new StubElement('span');
  buttons[1].appendChild(inner);
  fireClick(group, inner);
  assert.deepEqual(seen, ['opt1'], 'closest 解析后与直接点击等价');
});

test('sync 刷新 aria 与选中类一致；dispose 后点击与运动全部失效', () => {
  const seen = [];
  const { group, buttons, controls } = mountGroup({ onSelect: key => seen.push(key) });
  buttons[0].classList.add('on');
  buttons[1].classList.remove('on');
  controls.sync(true);
  assert.equal(buttons[0].attrs['aria-pressed'], 'true', 'sync 以 DOM 类刷新 aria');
  assert.equal(controls.elastic.motion.left.value, 0, '立即落位到最新投影');
  controls.dispose();
  fireClick(group, buttons[1]);
  assert.deepEqual(seen, [], '销毁后点击无回调');
  assert.equal(controls.elastic.motion.left.released, true, '指示器运动状态随 dispose 释放');
});

// —— 开关适配器（mountToggleSwitch）：二态语义，任意点击切换到另一状态 ——

const SWITCH_CONFIG = { once: { label: '一次性事件' }, rule: { label: '循环计划' } };

const switchOption = (el, key) =>
  el.querySelectorAll('[data-switch-opt]').find(option => option.dataset.switchOpt === key);

function buildSwitch(initial) {
  const el = new StubElement('button');
  el.setAttribute('role', 'switch');
  const geometry = [{ left: 0, width: 40 }, { left: 44, width: 60 }];
  Object.keys(SWITCH_CONFIG).forEach((key, index) => {
    const option = new StubElement('span');
    option.classList.add('seg-pill');
    option.setAttribute('data-switch-opt', key);
    if (key === initial) option.classList.add('on');
    option.offsetLeft = geometry[index].left;
    option.offsetWidth = geometry[index].width;
    el.appendChild(option);
  });
  return el;
}

function mountSwitch({ initial = 'once', getVisual, autoElastic = true, autoDispose = true, engine: motion = createMotionEngine() } = {}) {
  let value = initial;
  const el = buildSwitch(initial);
  const toggles = [];
  const controls = mountToggleSwitch(el, SWITCH_CONFIG, () => value, next => {
    toggles.push(next);
    value = next;
  }, { getVisual, autoElastic, autoDispose, engine: motion });
  return { el, controls, toggles, value: () => value };
}

test('二态开关任意点击切换到另一状态，与互斥选择语义不同', () => {
  const { el, controls, toggles } = mountSwitch();
  fireClick(el, switchOption(el, 'once'));
  assert.deepEqual(toggles, ['rule'], '点击当前态选项也切换（开关语义）');
  assert.equal(el.attrs['aria-checked'], 'true', '无障碍状态跟随逻辑真源');
  assert.equal(el.title, '循环计划');
  assert.ok(switchOption(el, 'rule').classList.contains('on'), '选中投影跟随最新状态');
  assert.ok(!switchOption(el, 'once').classList.contains('on'));
  const indicatorTarget = controls.elastic.motion.left.target;
  fireClick(el, switchOption(el, 'rule'));
  assert.deepEqual(toggles, ['rule', 'once'], '再次点击切回');
  assert.equal(el.attrs['aria-checked'], 'false');
  fireClick(el, switchOption(el, 'once'));
  assert.deepEqual(toggles, ['rule', 'once', 'rule'], '快速连续切换每次产生一次切换回调');
  assert.ok(switchOption(el, 'rule').classList.contains('on'), '连续切换后选中投影在 rule');
  assert.ok(controls.elastic.motion.left.target !== indicatorTarget || controls.elastic.motion.left.active, '指示器跟随最新目标');
});

test('重复同步相同状态不重播：sync 后指示器目标不变、无新转换', () => {
  const { el, controls } = mountSwitch({ initial: 'rule' });
  const targets = () => [controls.elastic.motion.left.target, controls.elastic.motion.right.target];
  controls.sync();
  const before = targets();
  controls.sync();
  controls.syncElastic(false);
  assert.deepEqual(targets(), before, '相同状态同步不改写指示器目标');
  assert.equal(controls.elastic.motion.left.active, false, '重复同步不产生新转换');
});

test('getVisual 分离视觉与逻辑真源：aria 跟逻辑，选中类跟视觉', () => {
  let visual = 'once';
  const { el, toggles } = mountSwitch({ initial: 'rule', getVisual: () => visual });
  assert.equal(el.attrs['aria-checked'], 'true', '逻辑真源为 rule');
  assert.ok(switchOption(el, 'once').classList.contains('on'), '视觉投影停在 once');
  assert.ok(!switchOption(el, 'rule').classList.contains('on'));
  assert.deepEqual(toggles, [], '纯视觉变化不产生切换回调');
});

test('syncElastic 默认立即落位并按逻辑真源刷新 aria', () => {
  const { el, controls } = mountSwitch({ initial: 'once' });
  controls.syncElastic(true);
  assert.equal(controls.elastic.motion.left.value, controls.elastic.motion.left.target, '立即落位');
  assert.equal(el.attrs['aria-checked'], 'false');
  assert.ok(switchOption(el, 'once').classList.contains('on'));
});

test('isAt 在落位后命中选项下标', () => {
  const { controls } = mountSwitch({ initial: 'rule' });
  controls.syncElastic(true);
  assert.equal(controls.isAt(1), true, '视觉选中项下标命中');
});

test('autoElastic 关闭时点击不驱动指示器，由 syncElastic 驱动', () => {
  const { el, controls, toggles } = mountSwitch({ autoElastic: false });
  fireClick(el, switchOption(el, 'once'));
  assert.deepEqual(toggles, ['rule'], '切换回调不受 autoElastic 影响');
  assert.ok(controls.elastic.motion.left.active === false || controls.elastic.motion.left.target === 0, '点击未驱动指示器（目标仍在初始位）');
  controls.syncElastic(false);
  assert.equal(controls.elastic.motion.left.target, 44, 'syncElastic 驱动重定目标');
});

test('dispose 后点击不再切换，运动状态释放；autoDispose 控制托管释放', () => {
  const disposersBefore = viewDisposers.length;
  const { el, controls, toggles } = mountSwitch({ autoDispose: true });
  assert.equal(viewDisposers.length, disposersBefore + 1, '默认托管进视图销毁队列');
  controls.dispose();
  fireClick(el, switchOption(el, 'once'));
  assert.deepEqual(toggles, [], '销毁后点击无切换回调');
  assert.equal(controls.elastic.motion.left.released, true);
  const unmanaged = mountSwitch({ autoDispose: false });
  assert.equal(viewDisposers.length, disposersBefore + 1, 'autoDispose 关闭时不进托管队列');
  unmanaged.controls.dispose();
});

// —— 组合：生产入口（App Settings 分段、编辑器类型开关）经由公共实现 ——

test('设置分段与编辑器类型开关经由 React 基础选择控件，业务面无残余自建实现', async () => {
  const { readFile } = await import('node:fs/promises');
  const settingsSrc = await readFile(new URL('../../WebUI/modules/app-settings.js', import.meta.url), 'utf8');
  const settingsSliceSrc = await readFile(new URL('../../WebUI/src/components/AppSettings.jsx', import.meta.url), 'utf8');
  const editorSrc = await readFile(new URL('../../WebUI/modules/event-editor.js', import.meta.url), 'utf8');
  const editorSliceSrc = await readFile(new URL('../../WebUI/src/components/EventEditor.jsx', import.meta.url), 'utf8');
  const controlSrc = await readFile(new URL('../../WebUI/modules/segmented-control.js', import.meta.url), 'utf8');
  assert.doesNotMatch(settingsSrc, /mountAppSettingsViewSlot\(|createElement\(AppSettings/, 'App Settings 由组合根直接渲染，不经临时挂载桥');
  assert.match(settingsSliceSrc, /<BaseSelection/, 'App Settings 分段复用 React 基础选择控件');
  assert.doesNotMatch(editorSrc, /mountViewSlot\(|createElement\(EventEditor/, 'Event Editor 由组合根直接渲染，不经临时挂载桥');
  assert.match(editorSliceSrc, /<BaseSelection/, '编辑器类型开关复用 React 基础选择控件');
  assert.doesNotMatch(settingsSrc, /mountSegmented\(/, 'App Settings 不再直挂组适配器');
  assert.doesNotMatch(editorSrc, /mountToggleSwitch\(/, '编辑器不再直挂开关适配器');
  assert.doesNotMatch(settingsSliceSrc, /mountSegmented\(/, '设置切片不直挂组适配器');
  assert.doesNotMatch(settingsSliceSrc, /mountElasticSegmented/, '业务面不得直挂弹性指示器机制');
  assert.doesNotMatch(editorSrc, /mountElasticSegmented/, '业务面不得直挂弹性指示器机制');
  assert.doesNotMatch(editorSliceSrc, /mountElasticSegmented/, 'Event Editor 不绕过基础选择控件直挂弹性机制');
  assert.doesNotMatch(settingsSrc, /engine\.reduceMotion\s*=/, '减弱动态效果直写收口于公共设置接口');
  assert.match(settingsSrc, /engine\.setReduceMotion\(/, '减弱动态效果经公共设置接口');
  assert.doesNotMatch(controlSrc, /autoClick/, '弹性指示器不再需要点击后补同步的旧适配');
});
