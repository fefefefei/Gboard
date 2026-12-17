import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { CARD_ACTION_DELAY, CARD_SETTLED_POSITION, CARD_SETTLED_VELOCITY, DIVIDER_SPACE, TWO_COLUMN_MIN }
  from '../../WebUI/modules/focus-card.js';
import { CARD_GAP, CARD_HEIGHT, cardTargets, frameSettledHandle, layoutHomes }
  from '../../WebUI/src/components/focusCardScene.js';
import { FocusCard } from '../../WebUI/src/components/FocusCard.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { INITIAL_CARDS } from '../../WebUI/src/dev-preview/sliceStages.jsx';

// Seam 是组件公开 props 与卡片节点的内联 transform/opacity/交互权；经调试时钟逐帧推进观察。

const FRAME = 1 / 60;
const advance = seconds => act(() => { engine.advance(seconds); });

const readCard = (container, id) => {
  const el = container.querySelector(`[data-exp-card][data-card-id="${id}"]`);
  if (!el) return null;
  // jsdom 会把 transform 规范化（尾零裁剪、0 → 0px），正则同时兼容原始与规范化写法。
  const transform = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*[-\d.]+px\)\s*scale\(([-\d.]+)\)/.exec(el.style.transform);
  const more = el.querySelector('[data-card-actions]');
  return {
    x: transform ? Number(transform[1]) : NaN,
    y: transform ? Number(transform[2]) : NaN,
    s: transform ? Number(transform[3]) : NaN,
    o: Number(el.style.opacity),
    actions: Number(more.style.opacity),
    interactive: more.style.pointerEvents === 'auto',
    expanded: el.dataset.expExpanded === 'true',
    recessed: el.dataset.expRecessed === 'true',
    inert: Boolean(el.inert)
  };
};
const readCards = (container, ids) => Object.fromEntries(ids.map(id => [id, readCard(container, id)]));

let page = null;
const mountDeck = ({ cards = INITIAL_CARDS, exitingIds = [], onExitSettled, onAction, width = 0 } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const deck = { current: null };
  const render = props => act(() => {
    root.render(
      <FocusCard
        ref={deck}
        cards={props.cards}
        exitingIds={props.exitingIds ?? []}
        onExitSettled={props.onExitSettled}
        onAction={props.onAction}
        width={props.width ?? 0}
      />);
  });
  render({ cards, exitingIds, onExitSettled, onAction, width });
  page = {
    container,
    deck,
    render,
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const clickHead = (container, id) => act(() => {
  container.querySelector(`[data-card-id="${id}"] [data-card-head]`)
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Focus Card 切片', () => {
  test('切换焦点：重定目标瞬间各卡位置值连续，稳定后聚焦卡展开、同栏退居后景', () => {
    mountDeck();
    clickHead(page.container, 'a');
    advance(1);
    const ids = ['a', 'b', 'c', 'd'];
    const before = readCards(page.container, ids);

    clickHead(page.container, 'b');
    const after = readCards(page.container, ids);
    for (const id of ids) {
      expect(after[id].y, `${id} 切换瞬间 y 连续`).toBe(before[id].y);
      expect(after[id].s, `${id} 切换瞬间缩放连续`).toBe(before[id].s);
      expect(after[id].o, `${id} 切换瞬间透明度连续`).toBe(before[id].o);
      expect(after[id].actions, `${id} 切换瞬间动作区连续`).toBe(before[id].actions);
    }
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('b');

    advance(3);
    const a = readCard(page.container, 'a');
    const b = readCard(page.container, 'b');
    expect(b.expanded).toBe(true);
    expect(b.s).toBe(1.018);
    expect(b.o).toBe(1);
    expect(b.actions).toBe(1);
    expect(b.interactive).toBe(true);
    expect(a.expanded).toBe(false);
    expect(a.recessed).toBe(true);
    expect(a.o).toBe(0.56);
    expect(a.s).toBe(0.968);
    expect(a.interactive).toBe(false);
  });

  test('退场卡片保留至稳定且 onExitSettled 恰一次提交，兄弟卡补位连续', () => {
    let settled = null;
    const settle = ids => { settled = [...ids]; };
    mountDeck({ onExitSettled: settle });
    clickHead(page.container, 'a');
    advance(1);
    const beforeExit = readCards(page.container, ['a', 'b', 'c', 'd']);

    page.render({ cards: INITIAL_CARDS, exitingIds: ['b'], onExitSettled: settle });
    const during = readCards(page.container, ['a', 'b', 'c', 'd']);
    expect(during.b).not.toBeNull();
    expect(during.b.inert, '退场卡立即停止接收输入').toBe(true);
    expect(during.b.interactive).toBe(false);
    for (const id of ['a', 'b', 'c', 'd']) {
      expect(during[id].y, `${id} 退场瞬间 y 连续`).toBe(beforeExit[id].y);
      expect(during[id].s, `${id} 退场瞬间缩放连续`).toBe(beforeExit[id].s);
    }

    let frames = 0;
    while (settled === null && frames < 600) {
      advance(FRAME);
      frames += 1;
    }
    expect(settled).toEqual(['b']);

    // 家长确认移除后卡片离场，剩余卡片补位；再次推进不重复提交
    const settledOnce = settled;
    page.render({ cards: INITIAL_CARDS.filter(card => card.id !== 'b'), exitingIds: [], onExitSettled: settle });
    advance(1);
    expect(readCard(page.container, 'b')).toBeNull();
    expect(readCard(page.container, 'c').y).toBe(68);
    advance(2);
    expect(settled).toBe(settledOnce);
  });

  test('两列网格：宽屏时行主序落点与生产 stackHomes 同构，列宽切换瞬间位置连续', () => {
    const COL_W = (640 - 8) / 2;
    mountDeck({ width: 640 });
    advance(1);
    const homes = readCards(page.container, ['a', 'b', 'c', 'd']);
    expect(homes.a.x).toBe(0);
    expect(homes.a.y).toBe(0);
    expect(homes.b.x).toBe(COL_W + 8);
    expect(homes.b.y).toBe(0);
    expect(homes.c.x).toBe(0);
    expect(homes.c.y).toBe(68);
    expect(homes.d.x).toBe(COL_W + 8);
    expect(homes.d.y).toBe(68);

    clickHead(page.container, 'a');
    advance(1);
    const beforeShrink = readCards(page.container, ['a', 'b', 'c', 'd']);
    page.render({ cards: INITIAL_CARDS, width: 300 });
    const during = readCards(page.container, ['a', 'b', 'c', 'd']);
    for (const id of ['a', 'b', 'c', 'd']) {
      expect(during[id].x, `${id} 列宽切换瞬间 x 连续`).toBe(beforeShrink[id].x);
      expect(during[id].y, `${id} 列宽切换瞬间 y 连续`).toBe(beforeShrink[id].y);
    }
    advance(3);
    const single = readCards(page.container, ['a', 'b', 'c', 'd']);
    expect(single.a.y).toBe(0);
    expect(single.b.y).toBe(68);
    expect(single.c.y).toBe(136);
    expect(single.d.y).toBe(204);
    expect(single.a.expanded).toBe(true);
    expect(single.d.recessed).toBe(true);
  });

  test('聚焦中数据刷新并新增卡片：运动身份连续，新卡入列，交互权保持', () => {
    mountDeck({ width: 640 });
    clickHead(page.container, 'a');
    advance(1);
    const before = readCards(page.container, ['a', 'b', 'c', 'd']);
    const refreshed = [
      ...INITIAL_CARDS.map(card => ({ ...card, title: `${card.title} · 刷新` })),
      { id: 'e', title: '预约牙科复查', meta: '12-03 10:00' }
    ];
    page.render({ cards: refreshed, width: 640 });
    const during = readCards(page.container, ['a', 'b', 'c', 'd']);
    for (const id of ['a', 'b', 'c', 'd']) {
      expect(during[id].x, `${id} 刷新瞬间 x 连续`).toBe(before[id].x);
      expect(during[id].y, `${id} 刷新瞬间 y 连续`).toBe(before[id].y);
      expect(during[id].s, `${id} 刷新瞬间缩放连续`).toBe(before[id].s);
    }
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('a');
    expect(page.container.querySelector('[data-exp-card][data-card-id="e"]')).toBeTruthy();

    advance(3);
    const final = readCards(page.container, ['a', 'e']);
    expect(final.e.x).toBe(0);
    expect(final.e.y).toBe(136);
    expect(final.a.actions).toBe(1);
    expect(final.a.interactive).toBe(true);
  });

  test('inspect 只读观察：返回卡片句柄的当前值、目标与在途状态', () => {
    mountDeck();
    clickHead(page.container, 'a');
    advance(0.4);
    const inspect = page.deck.current.inspect('a');
    expect(inspect).not.toBeNull();
    expect(inspect.s.t).toBe(1.018);
    expect(typeof inspect.y.x).toBe('number');
    expect(typeof inspect.y.v).toBe('number');
    expect(page.deck.current.inspect('missing')).toBeNull();
  });

  test('卸载释放句柄：句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    mountDeck();
    clickHead(page.container, 'a');
    advance(FRAME * 2);
    page.unmount();
    advance(0.2);
    expect(engineCounts(engine)).toEqual(baseline);
  });
});

// —— 迁移自 stub-dom 套件 react-components.test.mjs 的纯函数契约（无 DOM 依赖） ——

describe('Focus Card 场景几何与退场阈值', () => {
  test('场景表：退场卡不占位、兄弟补位、两列与生产 stackHomes 同构、分层分隔线计入高度', () => {
    const cards = ['a', 'b', 'c', 'd'].map(id => ({ id }));
    const all = layoutHomes(cards, []);
    expect(all.homes.get('b').y).toBe(CARD_HEIGHT + CARD_GAP);
    expect(all.homes.get('b').x).toBe(0);
    expect(all.colW).toBeNull();
    expect(all.height).toBe(4 * (CARD_HEIGHT + CARD_GAP));
    expect(all.homes.get('c').y).toBe(2 * (CARD_HEIGHT + CARD_GAP));

    const exiting = layoutHomes(cards, ['b']);
    expect(exiting.homes.has('b')).toBe(false);
    expect(exiting.homes.get('c').y).toBe(CARD_HEIGHT + CARD_GAP);
    expect(exiting.homes.get('d').y).toBe(2 * (CARD_HEIGHT + CARD_GAP));

    const grid = layoutHomes(cards, [], { width: 640 });
    const colW = (640 - CARD_GAP) / 2;
    expect(grid.cols).toBe(2);
    expect(grid.colW).toBe(colW);
    expect(grid.homes.get('b').x).toBe(colW + CARD_GAP);
    expect(grid.homes.get('c').x).toBe(0);
    expect(grid.homes.get('d').y).toBe(CARD_HEIGHT + CARD_GAP);
    expect(layoutHomes(cards, [], { width: TWO_COLUMN_MIN - 1 }).cols).toBe(1);
    expect(layoutHomes(cards, [], { width: 640, compressed: true }).cols).toBe(1);

    const tiered = layoutHomes([{ id: 'a' }, { id: 'd1', divider: true }, { id: 'c' }], []);
    expect(tiered.homes.get('a').y).toBe(0);
    expect(tiered.homes.get('d1').divider).toBe(true);
    expect(tiered.homes.get('d1').y).toBe(CARD_HEIGHT + DIVIDER_SPACE);
    expect(tiered.homes.get('c').y).toBe(CARD_HEIGHT + DIVIDER_SPACE * 2 + 1);
  });

  test('聚焦目标表与退场提交阈值取生产已知字面量', () => {
    expect(cardTargets({ id: 'a', focusedId: 'a' })).toEqual({ a: 1, o: 1, s: 1.018 });
    expect(cardTargets({ id: 'b', focusedId: 'a' })).toEqual({ a: 0, o: 0.56, s: 0.968 });
    expect(cardTargets({ id: 'b', focusedId: 'a', exiting: true })).toEqual({ a: 0, o: 0, s: 0.96 });
    expect(CARD_ACTION_DELAY).toBe(0.08);
    // 期望值 0.01 / 0.04 是生产退场提交阈值的已知字面量，不由被测逻辑复算。
    expect(CARD_SETTLED_POSITION).toBe(0.01);
    expect(CARD_SETTLED_VELOCITY).toBe(0.04);
    expect(frameSettledHandle({ x: 1.005, t: 1, v: 0 })).toBe(true);
    expect(frameSettledHandle({ x: 1.02, t: 1, v: 0 })).toBe(false);
    expect(frameSettledHandle({ x: 1, t: 1, v: 0.05 })).toBe(false);
  });
});

describe('Focus Card 减弱动态与收起重开', () => {
  // —— 迁移自 stub-dom 套件 focus-card.test.mjs 的公开交互覆盖 ——

  test('减弱动态效果：临界阻尼无过冲（聚焦峰值 ≤1.018、后景不透明度 ≥0.56），交互权照常切换', () => {
    mountDeck();
    act(() => { engine.setReduceMotion(true); });
    clickHead(page.container, 'a');
    let maxFocusedScale = 0;
    let minRecessedOpacity = 1;
    for (let i = 0; i < 90; i++) {
      advance(1 / 30);
      const a = readCard(page.container, 'a');
      const b = readCard(page.container, 'b');
      maxFocusedScale = Math.max(maxFocusedScale, a.s);
      minRecessedOpacity = Math.min(minRecessedOpacity, b.o);
    }
    // 判据与已知良好字面量（TOKENS.cardScale 聚焦目标 1.018、cardFade 后景 0.56）对账
    expect(maxFocusedScale).toBeLessThanOrEqual(1.018);
    expect(minRecessedOpacity).toBeGreaterThanOrEqual(0.56);
    const settled = readCard(page.container, 'a');
    expect(settled.expanded).toBe(true);
    expect(readCard(page.container, 'b').recessed).toBe(true);

    clickHead(page.container, 'b');
    advance(FRAME * 3);
    const before = readCard(page.container, 'b');
    clickHead(page.container, 'a');
    advance(FRAME);
    const after = readCard(page.container, 'b');
    expect(after.y, '减弱动态下打断仍值连续').toBe(before.y);
    advance(3);
    expect(readCard(page.container, 'a').expanded).toBe(true);
  });

  test('重复点击当前卡片直接收起，收起途中重开从当前状态反向', () => {
    mountDeck();
    clickHead(page.container, 'a');
    advance(1);
    clickHead(page.container, 'a');
    expect(page.deck.current.inspect('a').s.t).toBe(1);
    advance(0.15);
    const mid = readCard(page.container, 'a');
    clickHead(page.container, 'a');
    const reopened = readCard(page.container, 'a');
    expect(reopened.s, '重开瞬间值连续（C⁰）').toBe(mid.s);
    advance(3);
    expect(page.deck.current.inspect('a').s.t).toBe(1.018);
    expect(readCard(page.container, 'a').expanded).toBe(true);
  });
});
