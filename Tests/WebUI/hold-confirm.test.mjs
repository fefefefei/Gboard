import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs } from './helpers/stub-dom.js';

// Hold Confirmation 共享行为测试：Seam 为 createHoldConfirmCore / mountHoldConfirm /
// bindHoldConfirmBtn 公开接口与注入 motion 引擎的可控时间（engine.advance）。
// 观察阈值两侧、提前释放、失焦取消、键盘重复与销毁释放，不断言像素、帧数或弹簧耗时。

installBrowserStubs();

const holdConfirm = await import('../../WebUI/modules/hold-confirm.js');
const { createMotionEngine } = await import('../../WebUI/modules/motion.js');

const engine0 = () => createMotionEngine();

test('阈值前松开即取消：不触发确认，进度回到空，运动资源无残留，可再次长按', () => {
  const motion = engine0();
  const confirmed = [];
  const core = holdConfirm.createHoldConfirmCore({ engine: motion, onConfirm: () => confirmed.push('go') });

  assert.equal(core.press(), true);
  motion.advance(0.3);
  assert.ok(core.progress > 0 && core.progress < 1, '长按中段进度在开与满之间');
  core.lift();
  assert.equal(core.progress, 0, '取消后进度回到空');
  assert.equal(motion.springs.size, 0, '取消后无残留运动任务');
  motion.advance(3);
  assert.deepEqual(confirmed, [], '阈值前松开不得触发确认');
  assert.equal(motion.springs.size, 0);

  assert.equal(core.press(), true, '取消后可再次长按');
  motion.advance(0.9);
  assert.deepEqual(confirmed, ['go'], '再次长按达阈值正常确认');
});

test('达阈值提交恰一次：进度满格，重复按压被拒绝', () => {
  const motion = engine0();
  const confirmed = [];
  const core = holdConfirm.createHoldConfirmCore({ engine: motion, holdSeconds: 0.8, onConfirm: () => confirmed.push('go') });

  core.press();
  motion.advance(0.79);
  assert.deepEqual(confirmed, [], '阈值前一瞬不得确认');
  assert.equal(core.progress < 1, true);
  motion.advance(0.01);
  assert.deepEqual(confirmed, ['go'], '达到阈值立即确认');
  assert.equal(core.progress, 1, '确认时进度满格');
  motion.advance(3);
  assert.deepEqual(confirmed, ['go'], '确认恰一次');
  assert.equal(core.press(), false, '已确认的按钮不接受再次长按');
  assert.equal(core.confirmed, true);
});

test('长按中途销毁：确认不再触发，运动与计时资源全部释放', () => {
  const motion = engine0();
  const confirmed = [];
  const core = holdConfirm.createHoldConfirmCore({ engine: motion, onConfirm: () => confirmed.push('go') });

  core.press();
  motion.advance(0.3);
  core.destroy();
  assert.equal(core.released, true);
  assert.equal(motion.springs.size, 0, '销毁释放进度运动');
  motion.advance(3);
  assert.deepEqual(confirmed, [], '销毁后阈值计时不得再触发确认');
  assert.equal(core.press(), false, '销毁后不接受按压');
});

test('抬手即释放环句柄：反复按压/松开不累积句柄，销毁后无残留', () => {
  const motion = engine0();
  const confirmed = [];
  const core = holdConfirm.createHoldConfirmCore({ engine: motion, onConfirm: () => confirmed.push('go') });
  const before = motion.handles.size;

  for (let cycle = 0; cycle < 5; cycle++) {
    core.press();
    motion.advance(0.3);
    core.lift();
    assert.equal(motion.handles.size, before, `第 ${cycle + 1} 次抬手后句柄集合回到原尺寸`);
    assert.equal(motion.springs.size, 0, '抬手后无残留运动');
    assert.equal(core.progress, 0, '抬手后进度归零');
  }
  core.destroy();
  assert.equal(motion.handles.size, before, '销毁后无残留句柄');
  assert.deepEqual(confirmed, [], '全程未达阈值不确认');
});

// 可控时间按 1/30s 帧切片累积，断言时刻统一留出一帧以上的余量
test('确认后立即销毁不丢失动作：确认已同步发起，反馈计时随销毁失效', () => {
  const motion = engine0();
  const confirmed = [];
  const feedbackEnds = [];
  const core = holdConfirm.createHoldConfirmCore({
    engine: motion, onConfirm: () => confirmed.push('go'), feedbackSeconds: 0.54, onFeedbackEnd: () => feedbackEnds.push('end')
  });

  core.press();
  motion.advance(0.81);
  assert.deepEqual(confirmed, ['go'], '确认在阈值瞬间已发起');
  core.destroy();
  motion.advance(3);
  assert.deepEqual(feedbackEnds, [], '销毁后不再驱动确认反馈收尾');
  assert.equal(motion.springs.size, 0, '销毁释放全部运动资源');
});

test('慢放语义：阈值按公共机制时钟推移，确认反馈收尾随慢放延后', () => {
  const motion = engine0();
  motion.timeScale = 0.25;
  const confirmed = [];
  const feedbackEnds = [];
  const core = holdConfirm.createHoldConfirmCore({
    engine: motion, onConfirm: () => confirmed.push('go'), feedbackSeconds: 0.54, onFeedbackEnd: () => feedbackEnds.push('end')
  });

  core.press();
  motion.advance(3.0);
  assert.deepEqual(confirmed, [], '慢放下机制时钟 0.75s 未达 0.8s 阈值');
  motion.advance(0.3);
  assert.deepEqual(confirmed, ['go'], '机制时钟累计到 0.8s 即确认');
  motion.advance(2.0);
  assert.deepEqual(feedbackEnds, [], '反馈收尾按机制时钟等待');
  motion.advance(0.1);
  assert.deepEqual(feedbackEnds, ['end'], '反馈窗口按机制时钟走完');
  motion.timeScale = 1;
});

test('确认反馈收尾恰一次，且在确认之后', () => {
  const motion = engine0();
  const events = [];
  const core = holdConfirm.createHoldConfirmCore({
    engine: motion, onConfirm: () => events.push('confirm'), feedbackSeconds: 0.54, onFeedbackEnd: () => events.push('feedback-end')
  });

  core.press();
  motion.advance(0.5);
  assert.deepEqual(events, []);
  motion.advance(0.4);
  assert.deepEqual(events, ['confirm'], '先确认');
  motion.advance(0.3);
  assert.deepEqual(events, ['confirm'], '反馈窗口未走完不收尾');
  motion.advance(0.2);
  assert.deepEqual(events, ['confirm', 'feedback-end'], '反馈窗口走完收尾恰一次');
  motion.advance(3);
  assert.deepEqual(events, ['confirm', 'feedback-end']);
  assert.equal(motion.springs.size, 0, '反馈收尾后进度句柄已释放');
});

// —— DOM 适配器（mountHoldConfirm）：假 element 是浏览器事件边界的替身 ——

function fakeHoldButton() {
  const listeners = new Map();
  const el = {
    style: { setProperty() {}, removeProperty() {} },
    attributes: {},
    isConnected: true,
    classSet: new Set(),
    listeners,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      arr.splice(arr.indexOf(fn), 1);
    },
    fire(type, event = {}) {
      (listeners.get(type) || []).forEach(fn => fn({
        button: 0, key: '', repeat: false, preventDefault() {}, stopPropagation() {}, ...event
      }));
    },
    getBoundingClientRect() { return { left: 0, top: 0, width: 10, height: 10 }; },
    querySelector() { return progCircle; },
    getAttribute() { return '16.5'; }
  };
  const classList = {
    add: (...names) => names.forEach(name => el.classSet.add(name)),
    remove: (...names) => names.forEach(name => el.classSet.delete(name)),
    contains: name => el.classSet.has(name)
  };
  el.classList = classList;
  const styleTarget = { writes: [], setProperty() {}, removeProperty() {} };
  const progCircle = {
    el,
    style: new Proxy(styleTarget, {
      set(target, prop, value) {
        if (prop !== 'writes') target.writes.push([prop, value]);
        target[prop] = value;
        return true;
      }
    }),
    setAttribute() {},
    getAttribute() { return '16.5'; }
  };
  el.progCircle = progCircle;
  return el;
}

test('礼花粒子随公共机制帧驱动：飞行中持有帧订阅，结束后退订并移除礼花点', () => {
  const motion = engine0();
  const el = fakeHoldButton();
  holdConfirm.mountHoldConfirm(el, { engine: motion, withConfetti: true, confettiColor: '#34C759', onConfirm() {} });
  el.fire('pointerdown');
  motion.advance(0.9);
  assert.ok(motion.frameHooks.size >= 1, '礼花飞行期间持有公共帧订阅（自建 rAF 已移除）');
  motion.advance(0.7);
  assert.equal(motion.frameHooks.size, 0, '礼花结束后自静默退订');
  const dots = document.body.children.filter(c => c.classList && c.classList.contains('confetti-dot'));
  assert.equal(dots.length, 0, '礼花点移除，无残留');
});

test('指针长按：帧写入进度反馈，达阈值确认，确认后松开与重复按键不再触发', () => {
  const motion = engine0();
  const confirmed = [];
  const el = fakeHoldButton();
  holdConfirm.mountHoldConfirm(el, { engine: motion, withConfetti: false, onConfirm: () => confirmed.push('go') });

  el.fire('pointerdown');
  motion.advance(0.3);
  const offsets = el.progCircle.style.writes.filter(([prop]) => prop === 'strokeDashoffset').map(([, value]) => Number(value));
  assert.ok(offsets.length >= 1, '长按中至少写入一次环形进度');
  assert.ok(offsets.at(-1) < 31.67 && offsets.at(-1) > 0, '进度从空环走向满环');
  motion.advance(0.6);
  assert.deepEqual(confirmed, ['go'], '指针长按达阈值确认');
  el.fire('pointerup');
  el.fire('pointerup');
  motion.advance(3);
  assert.deepEqual(confirmed, ['go'], '确认后松开不重复触发');
});

test('指针阈值前松开或移出即取消，不触发确认', () => {
  const motion = engine0();
  const confirmed = [];
  const el = fakeHoldButton();
  holdConfirm.mountHoldConfirm(el, { engine: motion, withConfetti: false, onConfirm: () => confirmed.push('go') });

  el.fire('pointerdown');
  motion.advance(0.3);
  el.fire('pointerup');
  motion.advance(3);
  assert.deepEqual(confirmed, []);

  el.fire('pointerdown');
  motion.advance(0.3);
  el.fire('pointerleave');
  motion.advance(3);
  assert.deepEqual(confirmed, [], '移出按钮视为取消');

  el.fire('pointerdown');
  motion.advance(0.3);
  el.fire('pointercancel');
  motion.advance(3);
  assert.deepEqual(confirmed, [], '系统取消指针视为取消');
});

test('键盘长按与指针同规则：key repeat 不重启，keyup 提前释放取消，失焦取消', () => {
  const motion = engine0();
  const confirmed = [];
  const el = fakeHoldButton();
  holdConfirm.mountHoldConfirm(el, { engine: motion, withConfetti: false, onConfirm: () => confirmed.push('go') });

  el.fire('keydown', { key: ' ' });
  el.fire('keydown', { key: ' ', repeat: true });
  el.fire('keydown', { key: ' ', repeat: true });
  motion.advance(0.3);
  el.fire('keyup', { key: ' ' });
  motion.advance(3);
  assert.deepEqual(confirmed, [], '提前释放取消，key repeat 不改变阈值结果');

  el.fire('keydown', { key: 'Enter' });
  motion.advance(0.3);
  el.fire('blur');
  motion.advance(3);
  assert.deepEqual(confirmed, [], '失焦取消长按');

  el.fire('keydown', { key: 'Enter' });
  motion.advance(0.9);
  assert.deepEqual(confirmed, ['go'], '键盘长按达阈值确认');
});

test('长按中元素断连：下一帧释放计时与捕获，不触发确认', () => {
  const motion = engine0();
  const confirmed = [];
  const el = fakeHoldButton();
  const mount = holdConfirm.mountHoldConfirm(el, { engine: motion, withConfetti: false, onConfirm: () => confirmed.push('go') });

  el.fire('pointerdown');
  motion.advance(0.3);
  el.isConnected = false;
  motion.advance(1 / 30);
  assert.equal(mount.core.released, true, '断连即释放');
  motion.advance(3);
  assert.deepEqual(confirmed, [], '断连后不得确认');
});

test('destroy 适配器撤除输入监听与帧写入；无礼花变体不产生礼花点', () => {
  const motion = engine0();
  const el = fakeHoldButton();
  const mount = holdConfirm.mountHoldConfirm(el, { engine: motion, withConfetti: false, onConfirm: () => {} });

  el.fire('pointerdown');
  mount.destroy();
  motion.advance(1 / 30);
  const writesAfter = el.progCircle.style.writes.length;
  motion.advance(1 / 30);
  assert.equal(el.progCircle.style.writes.length, writesAfter, '销毁后不再写入帧反馈');
  el.fire('pointerup');
  motion.advance(3);
  assert.equal(mount.core.released, true, '销毁后无残留计时');
  assert.ok([...el.listeners.values()].every(arr => arr.length === 0), '销毁撤除全部输入监听');
});
