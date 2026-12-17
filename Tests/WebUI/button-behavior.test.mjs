import test from 'node:test';
import assert from 'node:assert/strict';
import { engine0 } from './helpers/test-helpers.js';
import { ICONS } from '../../WebUI/modules/icons.js';
import { readFile } from 'node:fs/promises';
import { createButtonCore, mountButton, buttonHtml } from '../../WebUI/modules/button.js';

// 可控时间驱动：与 motion-contract 套件同一积分路径，advance 按 1/30s 帧切片推进。

test('按压反馈从静止缩放收敛到按压目标', () => {
  const motion = engine0();
  const core = createButtonCore({ engine: motion });
  assert.equal(core.scale, 1, '静止时缩放为 1');
  core.press();
  motion.advance(4);
  assert.equal(core.scale, 0.88);
  assert.equal(core.active, false, '到达目标后转换结束');
});

test('释放恰好完成一次激活并回到静止目标，重复释放不重复激活', () => {
  const motion = engine0();
  const activated = [];
  const core = createButtonCore({ engine: motion, onActivate: () => activated.push('go') });
  core.press();
  motion.advance(0.03);
  core.release();
  core.release();
  motion.advance(4);
  assert.equal(activated.length, 1, '一次按压释放只触发一次激活');
  assert.equal(core.scale, 1);
});

test('按压途中释放：从当前值与速度反向，不重置到起点', () => {
  const motion = engine0();
  const core = createButtonCore({ engine: motion });
  core.press();
  motion.advance(0.03);
  assert.notEqual(core.velocity, 0, '前置条件：采样点速度非零');
  const x0 = core.scale;
  const v0 = core.velocity;
  core.release();
  assert.equal(core.scale, x0, '释放瞬间值连续（C⁰）');
  assert.equal(core.velocity, v0, '释放瞬间速度连续（C¹）');
  motion.advance(4);
  assert.equal(core.scale, 1);
});

test('输入取消不触发激活，反馈从当前位置回到静止', () => {
  const motion = engine0();
  const activated = [];
  const core = createButtonCore({ engine: motion, onActivate: () => activated.push('go') });
  core.press();
  motion.advance(0.02);
  core.cancel();
  motion.advance(4);
  assert.equal(activated.length, 0, '取消不得触发激活');
  assert.equal(core.scale, 1);
});

test('悬停目标生效；按压中悬停不干扰按压目标，释放后回到悬停目标', () => {
  const motion = engine0();
  const core = createButtonCore({ engine: motion });
  core.setHover(true);
  motion.advance(4);
  assert.equal(core.scale, 1.06, '悬停收敛到悬停缩放');
  core.press();
  motion.advance(4);
  assert.equal(core.scale, 0.88, '按压目标优先于悬停');
  core.release();
  motion.advance(4);
  assert.equal(core.scale, 1.06, '释放后指针仍在按钮上，回到悬停目标');
  core.setHover(false);
  motion.advance(4);
  assert.equal(core.scale, 1);
});

test('快速重复操作（悬停→按压→释放→再按压）：最终收敛最新目标，激活恰两次', () => {
  const motion = engine0();
  const activated = [];
  const core = createButtonCore({ engine: motion, onActivate: () => activated.push('go') });
  core.setHover(true);
  core.press();
  motion.advance(0.02);
  core.release();
  core.setHover(false);
  core.press();
  motion.advance(0.015);
  core.release();
  motion.advance(4);
  assert.equal(activated.length, 2, '两次完整按压各激活一次');
  assert.equal(core.scale, 1, '最终收敛到静止目标');
});

test('重复指定相同输入不重启：第二次 press 幂等', () => {
  const motion = engine0();
  const core = createButtonCore({ engine: motion });
  core.press();
  motion.advance(0.02);
  const x0 = core.scale;
  const v0 = core.velocity;
  core.press();
  assert.equal(core.scale, x0, '重复按压不重启运动');
  assert.equal(core.velocity, v0, '重复按压不改写速度');
  motion.advance(4);
  assert.equal(core.scale, 0.88);
});

test('禁用立即取消按压输入，释放不激活；恢复后可用', () => {
  const motion = engine0();
  const activated = [];
  const core = createButtonCore({ engine: motion, onActivate: () => activated.push('go') });
  core.press();
  motion.advance(0.02);
  core.setEnabled(false);
  assert.equal(core.enabled, false);
  motion.advance(4);
  core.release();
  assert.equal(activated.length, 0, '禁用后释放不得激活');
  assert.equal(core.scale, 1, '禁用反馈回到静止');
  core.setEnabled(true);
  core.press();
  motion.advance(0.02);
  core.release();
  motion.advance(4);
  assert.equal(activated.length, 1, '恢复启用后恢复正常激活');
  assert.equal(core.scale, 1);
});

test('销毁：反馈冻结在当前值，销毁后输入不产生新运动或激活', () => {
  const motion = engine0();
  const activated = [];
  const core = createButtonCore({ engine: motion, onActivate: () => activated.push('go') });
  core.press();
  motion.advance(0.02);
  const x0 = core.scale;
  core.destroy();
  assert.equal(core.released, true);
  motion.advance(4);
  assert.equal(core.scale, x0, '销毁后反馈冻结在当前值，不再向目标收敛');
  core.release();
  core.press();
  motion.advance(4);
  assert.equal(activated.length, 0, '销毁后释放与按压都不得激活');
  assert.equal(core.scale, x0, '销毁后输入不产生新运动');
});

// —— DOM 适配器（mountButton）：假 element/window 是浏览器事件边界的替身 ——

function fakeElement() {
  const listeners = new Map();
  const el = {
    style: { setProperty(key, value) { el.writes.push([key, value]); }, removeProperty() {} },
    writes: [],
    attributes: [],
    addEventListener(type, fn, opts) {
      const key = type + (opts === true || opts?.capture ? ':capture' : '');
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(fn);
    },
    removeEventListener(type, fn, opts) {
      const key = type + (opts === true || opts?.capture ? ':capture' : '');
      const arr = listeners.get(key) || [];
      arr.splice(arr.indexOf(fn), 1);
    },
    setAttribute(name, value) { el.attributes.push([name, value]); },
    fire(type, event = {}, capture = false) {
      (listeners.get(type + (capture ? ':capture' : '')) || []).forEach(fn => fn({ button: 0, preventDefault() {}, stopPropagation() {}, ...event }));
    }
  };
  return el;
}

function fakeWindow() {
  const listeners = new Map();
  const win = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      arr.splice(arr.indexOf(fn), 1);
    },
    fire(type, event = {}) {
      (listeners.get(type) || []).forEach(fn => fn({ button: 0, ...event }));
    },
    listenerCount(type) { return (listeners.get(type) || []).length; }
  };
  return win;
}

test('挂载：写入基础按钮标记并按帧把缩放写入 --button-scale', () => {
  const motion = engine0();
  const el = fakeElement();
  const win = fakeWindow();
  mountButton(el, { engine: motion, targetWindow: win });
  assert.deepEqual(el.attributes, [['data-base-button', '']]);
  el.fire('pointerdown');
  motion.advance(1 / 30);
  const writes = el.writes.filter(([key]) => key === '--button-scale');
  assert.ok(writes.length >= 1, '运动期间至少写入一次缩放');
  assert.ok(Number(writes.at(-1)[1]) < 1 && Number(writes.at(-1)[1]) > 0.88, '一帧后反馈正向按压目标移动');
  motion.advance(4);
  assert.equal(el.writes.filter(([key]) => key === '--button-scale').at(-1)[1], '0.880', '收敛后写入按压缩放');
  const settled = el.writes.length;
  motion.advance(4);
  assert.equal(el.writes.length, settled, '静止后不再重复写入');
});

test('键盘与鼠标同规则：Space 与指针按压产生相同的反馈与单次激活', () => {
  const motion = engine0();
  const run = seed => {
    const el = fakeElement();
    const win = fakeWindow();
    const activated = [];
    const button = mountButton(el, { engine: motion, targetWindow: win, onActivate: () => activated.push('go') });
    seed(el, win);
    motion.advance(4);
    button.dispose();
    return { activations: activated.length, finalScale: Number(el.writes.filter(([k]) => k === '--button-scale').at(-1)?.[1]) };
  };
  const keyboard = run(el => {
    el.fire('keydown', { key: ' ' });
    el.fire('keyup', { key: ' ' });
  });
  const pointer = run((el, win) => {
    el.fire('pointerdown');
    win.fire('pointerup');
  });
  assert.deepEqual(pointer, keyboard, '两种输入路径的外部结果一致');
  assert.equal(keyboard.activations, 1);
  assert.equal(keyboard.finalScale, 1);
});

test('键盘按压途中 Escape 取消：反馈回弹且随后的激活点击被拦截', () => {
  const motion = engine0();
  const el = fakeElement();
  const win = fakeWindow();
  const activated = [];
  mountButton(el, { engine: motion, targetWindow: win, onActivate: () => activated.push('go') });
  el.fire('keydown', { key: ' ' });
  motion.advance(1 / 30);
  const blocked = [];
  el.fire('keydown', { key: 'Escape' });
  motion.advance(4);
  assert.equal(el.writes.filter(([k]) => k === '--button-scale').at(-1)[1], '1.000', '取消后反馈回到静止');
  el.fire('keyup', { key: ' ' });
  el.fire('click', {
    preventDefault() { blocked.push('default'); },
    stopPropagation() { blocked.push('propagation'); }
  }, true);
  assert.deepEqual(blocked, ['default', 'propagation'], '已取消输入的点击被拦截');
  assert.equal(activated.length, 0);
  el.fire('keydown', { key: ' ' });
  el.fire('keyup', { key: ' ' });
  el.fire('click', {
    preventDefault() { blocked.push('default'); },
    stopPropagation() { blocked.push('propagation'); }
  }, true);
  assert.deepEqual(blocked, ['default', 'propagation'], '下一次正常输入的点击放行');
  assert.equal(activated.length, 1);
});

test('指针按压中移出取消、移回再按、在内释放恰好激活一次', () => {
  const motion = engine0();
  const el = fakeElement();
  const win = fakeWindow();
  const activated = [];
  mountButton(el, { engine: motion, targetWindow: win, onActivate: () => activated.push('go') });
  el.fire('pointerdown');
  motion.advance(1 / 30);
  el.fire('pointerleave');
  motion.advance(4);
  assert.equal(el.writes.filter(([k]) => k === '--button-scale').at(-1)[1], '1.000', '移出即取消按压反馈');
  el.fire('pointerenter');
  motion.advance(0.02);
  assert.ok(core_moving_toward_pressed(el.writes), '按住移回应恢复按压反馈');
  win.fire('pointerup');
  motion.advance(4);
  assert.equal(activated.length, 1, '在内释放恰好一次激活');
  assert.equal(win.listenerCount('pointerup'), 0, '按压结束后不留全局监听');
  function core_moving_toward_pressed(writes) {
    const last = Number(writes.filter(([k]) => k === '--button-scale').at(-1)[1]);
    return last < 1;
  }
});

test('指针在外释放不激活：从外部结束的输入视为取消', () => {
  const motion = engine0();
  const el = fakeElement();
  const win = fakeWindow();
  const activated = [];
  mountButton(el, { engine: motion, targetWindow: win, onActivate: () => activated.push('go') });
  el.fire('pointerdown');
  motion.advance(1 / 30);
  el.fire('pointerleave');
  win.fire('pointerup');
  motion.advance(4);
  assert.equal(activated.length, 0, '外部释放不得激活');
});

test('销毁适配器：监听与帧写入全部撤除，无残留写入', () => {
  const motion = engine0();
  const el = fakeElement();
  const win = fakeWindow();
  const button = mountButton(el, { engine: motion, targetWindow: win });
  el.fire('keydown', { key: ' ' });
  button.dispose();
  const writesBefore = el.writes.length;
  motion.advance(1 / 30);
  assert.equal(el.writes.length, writesBefore, '销毁后不再写入帧反馈');
  el.fire('keyup', { key: ' ' });
  el.fire('pointerdown');
  win.fire('pointerup');
  motion.advance(4);
  assert.equal(win.listenerCount('pointerup'), 0, '销毁清掉按压期全局监听');
  const after = el.writes.length;
  motion.advance(1 / 30);
  assert.equal(el.writes.length, after, '销毁后输入不产生新反馈');
});

test('挂载级 setEnabled 收口忙态：core 交互权与 disabled 投影同步', () => {
  const motion = engine0();
  const el = fakeElement();
  const win = fakeWindow();
  const activated = [];
  const button = mountButton(el, { engine: motion, targetWindow: win, onActivate: () => activated.push('go') });
  button.setEnabled(false);
  assert.equal(el.disabled, true, '禁用投影到元素（忙态外观与原生表单语义）');
  el.fire('pointerdown');
  motion.advance(0.02);
  el.fire('pointerup');
  motion.advance(4);
  assert.equal(activated.length, 0, '禁用中按压不激活');
  assert.equal(Number(el.writes.filter(([k]) => k === '--button-scale').at(-1)?.[1]), 1, '禁用中不产生按压反馈');
  button.setEnabled(true);
  assert.equal(el.disabled, false, '恢复启用同步移除禁用投影');
  el.fire('keydown', { key: 'Enter' });
  el.fire('keyup', { key: 'Enter' });
  motion.advance(4);
  assert.equal(activated.length, 1, '恢复启用后激活正常');
});

// —— 组合：生产入口（顶栏新建/设置、编辑器保存）经由公共实现 ——

test('保存按钮标记保留表单提交、可访问名称与主操作变体', () => {
  const html = buttonHtml({ id: 'btnEditorSave', className: 'md primary', label: '保存', type: 'submit', form: 'eventForm', icon: ICONS.check });
  assert.match(html, /^<button type="submit" form="eventForm" class="sym-btn md primary" id="btnEditorSave" aria-label="保存">/);
  assert.ok(html.includes('<svg'), '包含操作图标');
  assert.ok(html.endsWith('</button>'));
});

test('默认按钮标记：普通类型、无 form、保留可访问名称', () => {
  const html = buttonHtml({ id: 'btnToolNew', label: '新建事件', icon: ICONS.plus });
  assert.match(html, /type="button"/);
  assert.ok(!html.includes('form='), '默认不携带 form 属性');
  assert.match(html, /class="sym-btn"/);
  assert.match(html, /aria-label="新建事件"/);
});

test('顶栏与编辑器按钮经由公共入口挂载，生产文件无残余自建按压实现', async () => {
  const appSrc = await readFile(new URL('../../WebUI/modules/app.js', import.meta.url), 'utf8');
  const boardShellSrc = await readFile(new URL('../../WebUI/src/components/DesktopBoard.jsx', import.meta.url), 'utf8');
  const editorSrc = await readFile(new URL('../../WebUI/modules/event-editor.js', import.meta.url), 'utf8');
  const editorSliceSrc = await readFile(new URL('../../WebUI/src/components/EventEditor.jsx', import.meta.url), 'utf8');
  assert.match(boardShellSrc, /<BaseButton[\s\S]*id="btnToolNew"/, '顶栏新建按钮复用 React Base Button');
  assert.match(boardShellSrc, /<BaseButton[\s\S]*id="btnToolSettings"/, '顶栏设置按钮复用 React Base Button');
  assert.doesNotMatch(appSrc, /mountButton\(/, '组合根不再直接挂载旧按钮适配器');
  assert.doesNotMatch(boardShellSrc, /mountButton\(/, 'Desktop Board 外壳经 Base Button 间接复用公共状态机');
  assert.match(editorSrc, /mountViewSlot\(/, 'Event Editor 由 React 身份承载并复用公共挂载桥');
  assert.match(editorSliceSrc, /<BaseButton/, '保存按钮复用 React Base Button（共用 mountButton 状态机）');
  assert.doesNotMatch(editorSrc, /buttonHtml\(/, '保存按钮不再由模板字符串生成');
  assert.doesNotMatch(editorSrc, /mountButton\(/, '编辑器不再直挂按钮适配器');
  assert.doesNotMatch(appSrc, /--button-scale/, '按压缩放变量只允许公共按钮组件写入');
  assert.doesNotMatch(boardShellSrc, /--button-scale/, 'Desktop Board 外壳不自建按钮缩放变量');
  assert.doesNotMatch(editorSrc, /--button-scale/, '按压缩放变量只允许公共按钮组件写入');
  assert.doesNotMatch(editorSliceSrc, /--button-scale/, '视角切片不自建按钮缩放变量');
  assert.doesNotMatch(editorSrc, /pointerdown/, '编辑器内不得自建指针按压反馈');
});

test('Escape 取消后改用 Enter 激活：新输入的点击不被旧抑制拦截', () => {
  const motion = engine0();
  const el = fakeElement();
  const win = fakeWindow();
  const activated = [];
  mountButton(el, { engine: motion, targetWindow: win, onActivate: () => activated.push('go') });
  el.fire('keydown', { key: ' ' });
  el.fire('keydown', { key: 'Escape' });
  motion.advance(4);
  el.fire('keydown', { key: 'Enter' });
  const blocked = [];
  el.fire('click', {
    preventDefault() { blocked.push('default'); },
    stopPropagation() { blocked.push('propagation'); }
  }, true);
  assert.deepEqual(blocked, [], 'Enter 是新的有效输入，不得被上一次取消的抑制拦截');
  assert.equal(activated.length, 0, 'Enter 按压尚在进行，键盘释放才完成激活');
  el.fire('keyup', { key: 'Enter' });
  assert.equal(activated.length, 1, 'Enter 释放完成一次激活');
});
