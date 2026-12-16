import test from 'node:test';
import assert from 'node:assert/strict';
import { createMotionEngine, TOKENS } from '../../WebUI/modules/motion.js';
import { engine0 } from './helpers/test-helpers.js';

// 可控时间驱动：advance 按 1/30 帧切片推进模拟时间，不依赖真实帧率。

test('acquire 初始化运动状态，句柄暴露只读的值、速度与目标', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  assert.equal(handle.x, 1);
  assert.equal(handle.v, 0);
  assert.equal(handle.t, 1);
  assert.equal(handle.active, false);
  assert.equal(handle.released, false);
  handle.retarget(0.97);
  assert.equal(handle.t, 0.97);
  assert.equal(handle.active, true);
});

test('非零速度处重定目标保持 C⁰ 值连续与 C¹ 速度连续', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  handle.retarget(0.5);
  motion.advance(0.05);
  assert.notEqual(handle.v, 0, '前置条件：采样点速度非零');
  const x0 = handle.x;
  const v0 = handle.v;
  handle.retarget(1.2);
  assert.equal(handle.x, x0, '同一时刻值连续');
  assert.equal(handle.v, v0, '同一时刻速度连续，仅加速度允许改变');
});

test('重定目标后的首段运动从连续状态出发', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  handle.retarget(0.2);
  motion.advance(0.04);
  const x0 = handle.x;
  const v0 = handle.v;
  handle.retarget(1.4);
  motion.advance(1 / 120);
  const drift = Math.abs(handle.x - (x0 + v0 * (1 / 120)));
  const [k, c] = TOKENS.soft;
  const accelBound = (k * Math.abs(1.4 - x0) + c * Math.abs(v0)) * (1 / 120) ** 2;
  assert.ok(drift <= accelBound, `首段位移应等于 x0+v0·h（偏差 ${drift} ≤ ${accelBound}）`);
});

test('停止输入后稳定收敛到最终目标，completed 恰好一次', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  let results = [];
  handle.retarget(0.3, result => results.push(result));
  motion.advance(4);
  assert.equal(handle.x, 0.3);
  assert.equal(handle.v, 0);
  assert.equal(handle.active, false);
  assert.deepEqual(results, ['completed']);
});

test('A → B 途中返回 A：过时转换收到 superseded，不触发完成行为', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = { toB: [], backA: [] };
  handle.retarget(0.2, r => seen.toB.push(r));
  motion.advance(0.05);
  handle.retarget(1, r => seen.backA.push(r));
  motion.advance(4);
  assert.deepEqual(seen.toB, ['superseded']);
  assert.deepEqual(seen.backA, ['completed']);
  assert.equal(handle.x, 1);
});

test('A → B 途中转向 C：无需复位，只有 C 的转换完成', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['B', r]));
  motion.advance(0.03);
  handle.retarget(1.6, r => seen.push(['C', r]));
  motion.advance(4);
  assert.deepEqual(seen, [['B', 'superseded'], ['C', 'completed']]);
  assert.equal(handle.x, 1.6);
});

test('A → B → C → A 连续打断：最终回到 A，无过时操作排队回放', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['B', r]));
  motion.advance(0.02);
  handle.retarget(1.8, r => seen.push(['C', r]));
  motion.advance(0.02);
  handle.retarget(1, r => seen.push(['A', r]));
  motion.advance(4);
  assert.deepEqual(seen, [['B', 'superseded'], ['C', 'superseded'], ['A', 'completed']]);
  assert.equal(handle.x, 1);
});

test('A → B → B：重复指定目标不重启，完成行为只触发一次', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = { first: [], repeat: [] };
  handle.retarget(0.2, r => seen.first.push(r));
  motion.advance(0.05);
  const xAtRepeat = handle.x;
  const vAtRepeat = handle.v;
  handle.retarget(0.2, r => seen.repeat.push(r));
  assert.equal(handle.x, xAtRepeat, '重复指定目标瞬间值不变（不重启）');
  assert.equal(handle.v, vAtRepeat, '重复指定目标瞬间速度不变（不重启）');
  motion.advance(4);
  assert.deepEqual(seen.first, ['completed'], '原转换保留并完成，而非被取代');
  assert.deepEqual(seen.repeat, ['completed']);
});

test('A → B → A → B：第一次前往 B 的延迟回调即使目标再次相同也不生效', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  let staleFired = false;
  handle.retarget(0.2);
  handle.after(0.05, () => { staleFired = true; });
  motion.advance(0.02);
  handle.retarget(1);
  motion.advance(0.01);
  handle.retarget(0.2);
  motion.advance(4);
  assert.equal(staleFired, false, '被取代转换的延迟回调必须失效');
  assert.equal(handle.x, 0.2);
  assert.equal(handle.active, false);
});

test('转换作用域延迟回调在转换仍持有时触发，supersede 或 release 后失效', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  let firedDuring = 0;
  handle.retarget(0.2);
  handle.after(0.03, () => { firedDuring += 1; });
  motion.advance(0.04);
  assert.equal(firedDuring, 1, '转换未被取代时按期触发');
  let firedAfterCancel = 0;
  handle.retarget(1);
  handle.after(0.03, () => { firedAfterCancel += 1; });
  handle.cancel();
  motion.advance(4);
  assert.equal(firedAfterCancel, 0, '主动取消后延迟回调失效');
  let firedAfterRelease = 0;
  handle.retarget(0.5);
  handle.after(0.03, () => { firedAfterRelease += 1; });
  handle.release();
  motion.advance(4);
  assert.equal(firedAfterRelease, 0, '释放后延迟回调失效');
});

test('无在途转换时调度的延迟回调在 release 后失效', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  let fired = false;
  handle.after(0.05, () => { fired = true; });
  handle.release();
  motion.advance(1);
  assert.equal(fired, false, '已释放句柄上无在途转换的延迟任务不得触发（空转换不再比较 null === null）');
});

test('settle 立即落位：值与速度落位且当前转换同步 completed', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['B', r]));
  motion.advance(0.05);
  let settled = false;
  handle.settle(undefined, r => { settled = r === 'completed'; });
  assert.equal(settled, true, '落位同步送达 completed');
  assert.equal(handle.x, 0.2);
  assert.equal(handle.v, 0);
  assert.deepEqual(seen, [['B', 'completed']]);
});

test('settle 到不同目标：旧转换 superseded，新目标同步落位', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['B', r]));
  motion.advance(0.05);
  handle.settle(1.3, r => seen.push(['C', r]));
  assert.deepEqual(seen, [['B', 'superseded'], ['C', 'completed']]);
  assert.equal(handle.x, 1.3);
  assert.equal(handle.v, 0);
});

test('cancel 冻结当前运动状态，重定目标从冻结处连续继续', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['B', r]));
  motion.advance(0.05);
  const xFrozen = handle.x;
  const vFrozen = handle.v;
  handle.cancel(r => seen.push(['cancel', r]));
  motion.advance(1);
  assert.equal(handle.x, xFrozen, '取消后运动冻结');
  assert.equal(handle.v, vFrozen);
  handle.retarget(1, r => seen.push(['resume', r]));
  assert.equal(handle.x, xFrozen, '恢复时值连续');
  assert.equal(handle.v, vFrozen, '恢复时速度连续');
  motion.advance(4);
  assert.deepEqual(seen, [['B', 'cancelled'], ['cancel', 'cancelled'], ['resume', 'completed']]);
});

test('release 后运动状态冻结，输入捕获与延迟任务不再生效', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['B', r]));
  motion.advance(0.05);
  handle.after(0.5, () => seen.push(['stale-timer']));
  handle.release(r => seen.push(['release', r]));
  const xFrozen = handle.x;
  motion.advance(4);
  assert.deepEqual(seen, [['B', 'disposed'], ['release', 'disposed']]);
  assert.equal(handle.x, xFrozen, '释放后无残留运动');
  handle.retarget(1, r => seen.push(['input', r]));
  handle.settle(1, r => seen.push(['settle', r]));
  handle.cancel(r => seen.push(['cancel', r]));
  motion.advance(1);
  assert.deepEqual(seen.slice(2), [['input', 'disposed'], ['settle', 'disposed'], ['cancel', 'disposed']],
    '已销毁句柄的输入捕获只收到 disposed，不再生效');
});

test('转换中刷新或重排：重新声明相同目标幂等，运动与交互状态延续', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['B', r]));
  motion.advance(0.05);
  const x0 = handle.x;
  const v0 = handle.v;
  handle.retarget(0.2);
  assert.equal(handle.x, x0);
  assert.equal(handle.v, v0);
  motion.advance(4);
  assert.deepEqual(seen, [['B', 'completed']], '重新声明同一目标不产生 superseded');
  assert.equal(handle.x, 0.2);
});

test('退场中重新打开随后销毁：反向连续，销毁后无残留任务或输入', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  const seen = [];
  handle.retarget(0.2, r => seen.push(['exit', r]));
  motion.advance(0.05);
  const x0 = handle.x;
  const v0 = handle.v;
  handle.retarget(1, r => seen.push(['reopen', r]));
  assert.equal(handle.x, x0, '重新打开从退场当前状态反向（值连续）');
  assert.equal(handle.v, v0, '重新打开速度连续');
  motion.advance(0.05);
  handle.after(2, () => seen.push(['stale']));
  handle.release(r => seen.push(['destroy', r]));
  motion.advance(4);
  assert.deepEqual(seen, [['exit', 'superseded'], ['reopen', 'disposed'], ['destroy', 'disposed']]);
  assert.equal(handle.released, true);
});

test('多个句柄在同一个时钟上独立推进，互不干扰', () => {
  const motion = engine0();
  const a = motion.acquire({ value: 1, params: TOKENS.soft });
  const b = motion.acquire({ value: 0, params: TOKENS.soft });
  a.retarget(0.4);
  b.retarget(0.9);
  motion.advance(4);
  assert.equal(a.x, 0.4);
  assert.equal(b.x, 0.9);
  a.release();
  motion.advance(1);
  assert.equal(b.x, 0.9, '一个句柄释放不影响其他句柄');
});

test('触及合法范围上界时按需清零受限方向速度并钉在边界', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 0, params: TOKENS.soft, range: [0, 1] });
  let results = [];
  handle.retarget(1.6, r => results.push(r));
  assert.equal(handle.t, 1, '越界目标先钳制到合法上界（无不可达目标，转换不会悬挂）');
  motion.advance(2);
  assert.equal(handle.x, 1, '值钉在合法上界');
  assert.equal(handle.v, 0, '向外速度被按需清零');
  assert.deepEqual(results, ['completed'], '钳制后的目标可达，转换正常完成');
  handle.retarget(0.5);
  motion.advance(4);
  assert.equal(handle.x, 0.5, '回到可达目标后收敛');
  assert.equal(handle.v, 0);
});

test('retarget 钳制越界目标：越界请求收敛到边界并交付 completed', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft, range: [0, 1] });
  let results = [];
  handle.retarget(-0.4, r => results.push(r));
  assert.equal(handle.t, 0, '越界下界目标钳制到范围下界');
  motion.advance(4);
  assert.equal(handle.x, 0);
  assert.deepEqual(results, ['completed'], '越界目标收敛到边界并交付唯一结果');
});

test('边界处向内的速度不被调整', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 0, params: TOKENS.soft, range: [0, 1] });
  handle.retarget(1.6);
  motion.advance(2);
  assert.equal(handle.x, 1);
  handle.retarget(0.5, { velocity: -3 });
  assert.equal(handle.v, -3);
  motion.advance(1 / 120);
  assert.ok(handle.x < 1, '边界处向内速度保留，立即向内运动');
  motion.advance(4);
  assert.equal(handle.x, 0.5);
});

test('无范围声明时运动不受限制', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  handle.retarget(2.5);
  motion.advance(0.2);
  assert.ok(handle.x > 1, '未声明范围时不钳制');
});

test('减弱动态效果：临界阻尼无过冲且保持打断能力', () => {
  const motion = createMotionEngine({ reduceMotion: true });
  const handle = motion.acquire({ value: 0, params: TOKENS.soft });
  let saw = [];
  handle.retarget(1);
  for (let i = 0; i < 60; i++) {
    motion.advance(1 / 30);
    saw.push(handle.x);
  }
  const overshoot = saw.filter(x => x > 1 + 1e-9);
  assert.deepEqual(overshoot, [], '减弱动态效果下不得越过目标');
  assert.equal(handle.x, 1, '最终稳定到达目标');
  let second = [];
  handle.retarget(0.4, r => second.push(r));
  motion.advance(0.03);
  const xMid = handle.x;
  const vMid = handle.v;
  handle.retarget(0.9);
  assert.equal(handle.x, xMid, '减弱动态效果下打断仍保持值连续');
  assert.equal(handle.v, vMid, '减弱动态效果下打断保持速度连续');
  motion.advance(4);
  assert.deepEqual(second, ['superseded']);
  assert.equal(handle.x, 0.9);
});

test('减弱动态效果：向下重定目标同样无过冲', () => {
  const motion = createMotionEngine({ reduceMotion: true });
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  handle.retarget(0.3);
  for (let i = 0; i < 60; i++) {
    motion.advance(1 / 30);
    assert.ok(handle.x >= 0.3 - 1e-9, `不得越过目标（x=${handle.x}）`);
  }
  assert.equal(handle.x, 0.3);
});

test('可控时间确定性：相同操作序列产生相同运动轨迹', () => {
  const run = () => {
    const motion = engine0();
    const handle = motion.acquire({ value: 1, params: TOKENS.soft });
    handle.retarget(0.4);
    motion.advance(0.1);
    handle.retarget(1.1);
    motion.advance(0.07);
    return [handle.x, handle.v];
  };
  assert.deepEqual(run(), run());
});

test('retarget 显式 velocity 覆盖是已声明的特殊能力，仅在新转换生效', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 1, params: TOKENS.soft });
  handle.retarget(0.9, { velocity: -2 });
  assert.equal(handle.v, -2, '新转换以声明的初速度出发');
  handle.retarget(0.9);
  assert.equal(handle.v, -2, '同目标幂等调用不重复施加 velocity');
});

test('retarget 携带 params 更换弹簧参数：C⁰/C¹ 连续，新参数即时生效，同目标幂等调用忽略', () => {
  const motion = engine0();
  const withChange = motion.acquire({ value: 1, params: TOKENS.soft });
  const withoutChange = motion.acquire({ value: 1, params: TOKENS.soft });
  withChange.retarget(0.5);
  withoutChange.retarget(0.5);
  motion.advance(0.05);
  assert.equal(withChange.v, withoutChange.v, '前置条件：两句柄处于同一运动状态');
  const x0 = withChange.x;
  const v0 = withChange.v;
  withChange.retarget(0, { params: [150, 16] });
  withoutChange.retarget(0);
  assert.equal(withChange.x, x0, '换参数重定目标瞬间值连续');
  assert.equal(withChange.v, v0, '换参数重定目标瞬间速度连续');
  motion.advance(0.05);
  assert.notEqual(withChange.x, withoutChange.x, '新参数立即改变后续轨迹（加速度允许改变）');
  motion.advance(4);
  assert.equal(withChange.x, 0, '换参数后仍稳定收敛');

  const idempotent = motion.acquire({ value: 1, params: TOKENS.soft });
  const plain = motion.acquire({ value: 1, params: TOKENS.soft });
  idempotent.retarget(0.5);
  plain.retarget(0.5);
  motion.advance(0.02);
  plain.retarget(0.5);
  const x1 = plain.x;
  const v1 = plain.v;
  idempotent.retarget(0.5, { params: [150, 16] });
  assert.equal(idempotent.x, x1, '同目标幂等调用不重启：值不变');
  assert.equal(idempotent.v, v1, '同目标幂等调用不重启：速度不变');
  motion.advance(4);
  assert.equal(idempotent.x, plain.x, '幂等调用忽略 params，两句柄轨迹保持一致');
});

test('retarget params 为新转换显式声明动力学参数，同目标幂等调用不重复施加', () => {
  const motion = engine0();
  const overdamped = motion.acquire({ value: 0, params: TOKENS.soft });
  overdamped.retarget(1, { params: [400, 80] });
  for (let i = 0; i < 60; i++) {
    motion.advance(1 / 30);
    assert.ok(overdamped.x <= 1 + 1e-9, `声明的过阻尼参数生效后不得越过目标（x=${overdamped.x}）`);
  }
  assert.equal(overdamped.x, 1);
  const soft = motion.acquire({ value: 0, params: TOKENS.soft });
  soft.retarget(1);
  motion.advance(0.03);
  assert.ok(soft.active, '前置条件：软弹簧转换进行中');
  soft.retarget(1, { params: [400, 80] });
  const saw = [];
  for (let i = 0; i < 60; i++) {
    motion.advance(1 / 30);
    saw.push(soft.x);
  }
  assert.ok(saw.some(x => x > 1 + 1e-9), '同目标幂等调用保留原转换与其原参数（软弹簧仍按原动力学过冲）');
  assert.equal(soft.x, 1);
});

test('setReduceMotion 是运行中切换衰减模式的公共设置接口', () => {
  const motion = engine0();
  const handle = motion.acquire({ value: 0, params: TOKENS.soft });
  handle.retarget(1.4);
  motion.advance(0.03);
  motion.setReduceMotion(true);
  assert.equal(motion.reduceMotion, true, '设置接口更新减弱动态效果状态');
  const x0 = handle.x;
  const v0 = handle.v;
  for (let i = 0; i < 60; i++) {
    motion.advance(1 / 30);
    assert.ok(handle.x <= 1.4 + 1e-9, `切换后进行中的运动不得越过目标（x=${handle.x}）`);
  }
  assert.equal(handle.x, 1.4);
  assert.equal(handle.v, 0);
  assert.ok(x0 < 1.4 && v0 !== 0, '前置条件：切换时刻运动未落位');
  motion.setReduceMotion(false);
  assert.equal(motion.reduceMotion, false, '可恢复常规阻尼');
  const results = [];
  handle.retarget(0.6, r => results.push(r));
  motion.advance(4);
  assert.deepEqual(results, ['completed']);
  assert.equal(handle.x, 0.6);
});

// 开发专用可控时间（组件展示环境）：setDebugClock 是公共机制内的唯一时间控制入口。
test('setDebugClock 调整 timeScale，advance 按比例推进模拟时间', () => {
  const motion = engine0();
  motion.setDebugClock({ timeScale: 0.25 });
  motion.advance(1);
  assert.ok(Math.abs(motion.clock - 0.25) < 1e-9, 'advance(1) 在 0.25× 慢放下恰好推进 0.25 秒');
  motion.setDebugClock({ timeScale: 1 });
  motion.advance(1);
  assert.ok(Math.abs(motion.clock - 1.25) < 1e-9, '恢复 1× 后按原速推进');
});

test('setDebugClock 暂停只拦截驱动 tick，逐步推进仍按可控时间前进', () => {
  const motion = engine0();
  motion.advance(1);
  const before = motion.clock;
  motion.setDebugClock({ paused: true });
  assert.equal(motion.paused, true, '暂停状态经公共接口设置并可读');
  motion.advance(1 / 30);
  assert.ok(Math.abs((motion.clock - before) - 1 / 30) < 1e-9, '暂停下手动逐步推进一次推进一个完整步长');
  motion.setDebugClock({ paused: false });
  assert.equal(motion.paused, false);
});

test('setDebugClock 未提供的字段保持不变，默认不暂停', () => {
  const motion = engine0();
  assert.equal(motion.paused, false, '新引擎默认不暂停');
  motion.setDebugClock({ timeScale: 0.5, paused: true });
  motion.setDebugClock({});
  assert.equal(motion.timeScale, 0.5, '空配置不改 timeScale');
  assert.equal(motion.paused, true, '空配置不改暂停状态');
});

test('onFrame 订阅每帧回调，退订后不再收到', () => {
  const motion = engine0();
  let frames = 0;
  const off = motion.onFrame(() => { frames += 1; });
  motion.advance(1 / 30);
  assert.equal(frames, 1, '每帧恰好一次回调');
  off();
  motion.advance(1 / 30);
  assert.equal(frames, 1, '退订后不再收到回调');
});
