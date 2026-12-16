import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createMotionEngine, TOKENS } from '../../WebUI/modules/motion.js';
import { ICONS, CHECK_ICON_GEOMETRY } from '../../WebUI/modules/icons.js';
import { createSpring, frameSettled, retargetSpring, stepSpring } from '../../WebUI/src/shared/motionReact.js';
import { ACTION_REVEAL_DELAY, CARD_GAP, CARD_HEIGHT, cardTargets, layoutHomes } from '../../WebUI/src/shared/focusScene.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = relative => readFileSync(`${root}${relative}`, 'utf8');

test('React state 弹簧积分器与共享运动引擎逐帧一致（正常与减弱动态效果）', () => {
  for (const reduceMotion of [false, true]) {
    for (const params of [TOKENS.buttonPress, TOKENS.cardPosition, TOKENS.cardFade]) {
      const engine = createMotionEngine({ reduceMotion });
      const handle = engine.acquire({ value: 1, params });
      const spring = createSpring({ value: 1, params });
      handle.retarget(0.88);
      retargetSpring(spring, 0.88);
      for (let i = 0; i < 90; i += 1) {
        engine.advance(1 / 60);
        stepSpring(spring, 1 / 60, reduceMotion);
        assert.ok(Math.abs(spring.value - handle.x) < 1e-9, `第 ${i} 帧位置不一致：${spring.value} vs ${handle.x}`);
        assert.ok(Math.abs(spring.velocity - handle.v) < 1e-9, `第 ${i} 帧速度不一致：${spring.velocity} vs ${handle.v}`);
        assert.equal(spring.active, handle.active, `第 ${i} 帧在途状态不一致`);
      }
    }
  }
});

test('相同目标重定幂等，不同目标保留当前值/速度并继续收敛', () => {
  const spring = createSpring({ value: 1, params: TOKENS.cardPosition });
  assert.equal(retargetSpring(spring, 0.5), true);
  stepSpring(spring, 1 / 60, false);
  const value = spring.value; const velocity = spring.velocity;
  assert.equal(retargetSpring(spring, 0.5), false, '目标的在途转换重复指定不应重启');
  assert.equal(spring.value, value);
  assert.equal(spring.velocity, velocity);
  retargetSpring(spring, 1);
  assert.equal(spring.value, value, '反向瞬间位置连续（C⁰）');
  assert.equal(spring.velocity, velocity, '反向瞬间速度连续（C¹）');
  for (let i = 0; i < 200; i += 1) stepSpring(spring, 1 / 60, false);
  assert.equal(spring.value, 1);
  assert.equal(spring.active, false);
});

test('Focus Card 场景几何与目标表：退场卡不占位、兄弟补位、同栏退居后景', () => {
  const cards = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  const all = layoutHomes(cards, []);
  assert.equal(all.homes.get('b'), CARD_HEIGHT + CARD_GAP);
  assert.equal(all.height, 4 * (CARD_HEIGHT + CARD_GAP));
  assert.equal(all.homes.get('c'), 2 * (CARD_HEIGHT + CARD_GAP));

  const exiting = layoutHomes(cards, ['b']);
  assert.equal(exiting.homes.has('b'), false, '退场卡不参与补位布局');
  assert.equal(exiting.homes.get('c'), CARD_HEIGHT + CARD_GAP, '兄弟卡片向空位补位');
  assert.equal(exiting.homes.get('d'), 2 * (CARD_HEIGHT + CARD_GAP));

  assert.deepEqual(cardTargets({ id: 'a', focusedId: 'a' }), { a: 1, o: 1, s: 1.018 });
  assert.deepEqual(cardTargets({ id: 'b', focusedId: 'a' }), { a: 0, o: 0.56, s: 0.968 });
  assert.deepEqual(cardTargets({ id: 'b', focusedId: 'a', exiting: true }), { a: 0, o: 0, s: 0.96 });
  assert.equal(ACTION_REVEAL_DELAY, 0.08);
  assert.equal(frameSettled({ value: 1.005, target: 1, velocity: 0 }), true);
  assert.equal(frameSettled({ value: 1.02, target: 1, velocity: 0 }), false);
});

test('检查图标几何仅由 icons.js 定义，React 切片通过共享 CheckIcon 组件渲染', () => {
  assert.equal(ICONS.check, `<svg viewBox="${CHECK_ICON_GEOMETRY.viewBox}"><path d="${CHECK_ICON_GEOMETRY.path}" /></svg>`);
  const icon = read('WebUI/src/shared/checkIcon.jsx');
  assert.ok(icon.includes('CHECK_ICON_GEOMETRY'), 'React 图标组件应复用 icons.js 的单一定义');
  for (const scheme of ['flat', 'layered']) {
    const base = scheme === 'flat' ? 'WebUI/src/components' : 'WebUI/src/layers/base/BaseButton';
    const sharedDepth = scheme === 'flat' ? '../' : '../../../';
    for (const name of ['BaseButtonHook.jsx', 'BaseButtonState.jsx']) {
      const source = read(`${base}/${name}`);
      assert.ok(source.includes(`from '${sharedDepth}shared/checkIcon.jsx'`), `${scheme} ${name} 应使用共享 CheckIcon JSX 组件`);
      assert.ok(!source.includes('dangerouslySetInnerHTML'), 'React 切片不得用 dangerouslySetInnerHTML 注入旧 SVG 字符串');
    }
  }
});

test('双方案隔离：薄 Hook 复用共享动效引擎/生产模块，React state 方案自持积分与状态', () => {
  for (const scheme of ['flat', 'layered']) {
    const base = scheme === 'flat' ? 'WebUI/src/components' : 'WebUI/src/layers/base/BaseButton';
    const focus = scheme === 'flat' ? 'WebUI/src/components' : 'WebUI/src/layers/domain/FocusCard';
    const depth = scheme === 'flat' ? '../../' : '../../../../';
    const sharedDepth = scheme === 'flat' ? '../' : '../../../';

    const baseHook = read(`${base}/BaseButtonHook.jsx`);
    assert.ok(baseHook.includes(`from '${depth}modules/button.js'`), `${scheme} BaseButtonHook 应复用生产 mountButton/createButtonCore`);
    assert.ok(!/engine\.acquire|\.acquire\(/.test(baseHook.replace(/\/\/.*$/gm, '')), 'BaseButtonHook 不应自建弹簧句柄，复用生产按钮模块即可');
    assert.ok(existsSync(`${root}${base}/BaseButton.module.css`), 'CSS Modules 应与组件同目录');

    const baseState = read(`${base}/BaseButtonState.jsx`);
    assert.ok(baseState.includes(`from '${depth}modules/motion.js'`), 'React state 方案仍读取共享令牌与时钟');
    assert.ok(!baseState.replace(/\/\/.*$/gm, '').includes('engine.acquire'), 'React state 方案不使用 engine.acquire 句柄');
    assert.ok(baseState.includes('stepSpring('), 'React state 方案自行逐帧积分');
    assert.ok(baseState.includes('setScale('), 'React state 方案每帧写入 React state');

    const focusHook = read(`${focus}/FocusCardHook.jsx`);
    assert.ok(focusHook.includes('engine.acquire('), '薄 Hook 复用共享引擎句柄');
    assert.ok(focusHook.includes('renderRows'), '薄 Hook 通过节点引用逐帧写入样式');
    assert.ok(!focusHook.includes('setMotionState'), '薄 Hook 运动期间不写逐帧 React state');
    assert.ok(existsSync(`${root}${focus}/FocusCard.module.css`), 'CSS Modules 应与组件同目录');

    const focusState = read(`${focus}/FocusCardState.jsx`);
    assert.ok(focusState.includes('stepSpring('), 'React state 方案逐帧积分');
    assert.ok(focusState.includes('setMotionState('), 'React state 方案每帧写入 React state');
    assert.ok(!focusState.replace(/\/\/.*$/gm, '').includes('engine.acquire'), 'React state 方案不使用 engine 句柄');
    assert.ok(focusState.includes(`from '${sharedDepth}shared/focusScene.js'`), '两种方案共用场景目标表');
  }
});
