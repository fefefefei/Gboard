import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installBrowserStubs, StubResizeObserver } from './helpers/stub-dom.js';
import { ICONS, CHECK_ICON_GEOMETRY } from '../../WebUI/modules/icons.js';

// 场景表与生产 focus-card.js 共享常量：先装浏览器替身，再动态加载生产模块图。
installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;

const { CARD_GAP, CARD_HEIGHT, cardTargets, frameSettledHandle, layoutHomes } =
  await import('../../WebUI/src/components/focusCardScene.js');
const { CARD_ACTION_DELAY, CARD_SETTLED_POSITION, CARD_SETTLED_VELOCITY } =
  await import('../../WebUI/modules/focus-card.js');

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = relative => readFileSync(`${root}${relative}`, 'utf8');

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
  assert.equal(CARD_ACTION_DELAY, 0.08);
});

test('逐帧收敛判定与生产 Focus Card 的退场提交阈值一致', () => {
  // 期望值 0.01 / 0.04 是生产退场提交阈值的已知字面量，不由被测逻辑复算。
  assert.equal(CARD_SETTLED_POSITION, 0.01);
  assert.equal(CARD_SETTLED_VELOCITY, 0.04);
  assert.equal(frameSettledHandle({ x: 1.005, t: 1, v: 0 }), true);
  assert.equal(frameSettledHandle({ x: 1.02, t: 1, v: 0 }), false);
  assert.equal(frameSettledHandle({ x: 1, t: 1, v: 0.05 }), false);
});

test('检查图标几何仅由 icons.js 定义，React 组件通过共享 CheckIcon 渲染', () => {
  assert.equal(ICONS.check, `<svg viewBox="${CHECK_ICON_GEOMETRY.viewBox}"><path d="${CHECK_ICON_GEOMETRY.path}" /></svg>`);
  const icon = read('WebUI/src/components/checkIcon.jsx');
  assert.ok(icon.includes('CHECK_ICON_GEOMETRY'), 'React 图标组件应复用 icons.js 的单一定义');
  const button = read('WebUI/src/components/BaseButton.jsx');
  assert.ok(button.includes("from './checkIcon.jsx'"), 'Base Button 应使用共享 CheckIcon JSX 组件');
  assert.ok(!button.includes('dangerouslySetInnerHTML'), 'React 组件不得用 dangerouslySetInnerHTML 注入旧 SVG 字符串');
});
