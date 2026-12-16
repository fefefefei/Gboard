import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement } from './helpers/stub-dom.js';

// Bell Button 行为测试：Seam 为 mountBellButton（注入隔离 engine）+ DOM transform 属性 +
// engine.frameHooks 订阅数。可控时间用 engine.advance；不断言帧率或弹簧耗时。
// 契约：铃铛物理由公共机制帧驱动（慢放随 timeScale、暂停随公共 tick 冻结），
// 静止或元素断连后自静默退订，不占用公共帧循环。

installBrowserStubs();

const { createMotionEngine } = await import('../../WebUI/modules/motion.js');
const { mountBellButton } = await import('../../WebUI/modules/bell-button.js');

const REST = 'rotate(0.00 12 2.5)';

const mountBell = ({ subscribed = false } = {}) => {
  const engine = createMotionEngine();
  const root = installBrowserStubs().docRoot;
  const btn = new StubElement('button');
  root.appendChild(btn);
  const setSubscribed = mountBellButton(btn, subscribed, () => {}, { engine });
  return { engine, root, btn, setSubscribed };
};

const transformOf = (btn, cls) => btn.querySelector(`.${cls}`).getAttribute('transform');
// 尚未绘制过的元素 transform 为 null：与静止归零等价视为「无运动」。
const atRestOrNeverDrawn = t => t === null || t === REST;

test('铃铛由公共机制帧驱动：kick 后随 engine.advance 摆动，静止后自静默退订', () => {
  const { engine, btn, setSubscribed } = mountBell();
  assert.equal(engine.frameHooks.size, 0, '初始不占用公共帧');
  setSubscribed(true); // 订阅提醒：RING_KICK 触发摆动
  assert.equal(engine.frameHooks.size, 1, '摆动期间持有公共帧订阅');
  engine.advance(0.15);
  assert.notEqual(transformOf(btn, 'bell-body'), REST, 'engine 帧推进时铃身摆动（自建 rAF 已移除）');
  engine.advance(6);
  assert.equal(transformOf(btn, 'bell-body'), REST, '静止后精确归零');
  assert.equal(engine.frameHooks.size, 0, '静止后自静默退订，不占用公共帧');
});

test('铃铛不被墙钟驱动：kick 后不推进引擎则保持静止', async () => {
  const { btn, setSubscribed } = mountBell();
  setSubscribed(true);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(atRestOrNeverDrawn(transformOf(btn, 'bell-body')), '没有引擎帧就没有运动（暂停/慢放随公共机制）');
});

test('元素断连即停：帧订阅随退场释放，不空转', () => {
  const { engine, btn, setSubscribed } = mountBell();
  setSubscribed(true);
  assert.equal(engine.frameHooks.size, 1);
  btn.remove();
  engine.advance(0.1);
  assert.equal(engine.frameHooks.size, 0, '断连后下一帧退订');
  assert.ok(atRestOrNeverDrawn(transformOf(btn, 'bell-body')));
});

test('静音瞬间铃舌跟随铃身：不敲击', () => {
  const { engine, btn, setSubscribed } = mountBell();
  setSubscribed(true);
  engine.advance(0.05);
  setSubscribed(false); // 静音：MUTE_KICK 且 muffled
  engine.advance(0.1);
  assert.equal(transformOf(btn, 'bell-clapper'), transformOf(btn, 'bell-body'), '静音态铃舌与铃身同步（无敲击反弹）');
});
