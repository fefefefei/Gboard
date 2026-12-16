import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { FocusCard } from '../../WebUI/src/components/FocusCard.jsx';

// Focus Card 切片行为测试：Seam 为组件公开 props（cards/exitingIds/onExitSettled/onAction）
// 与卡片节点的内联 transform/opacity/交互权。通过共享 engine 的 setDebugClock 手动逐帧推进，
// 观察重定目标瞬间的值连续、退场留存与恰一次提交、卸载释放；不断言像素、帧数或弹簧耗时。

const FRAME = 1 / 60;
const CARDS = [
  { id: 'a', title: '晨间补水与维生素', meta: '每日 07:30 · 空腹温水 300ml' },
  { id: 'b', title: '早间服药', meta: '每日 08:00 · 饭后 15 分钟' },
  { id: 'c', title: '每日写作 30 分钟', meta: '每日 10:00 · 先写草稿不回头改' },
  { id: 'd', title: '晚间服药', meta: '每日 21:00 · 睡前 1 小时' }
];

const engineCounts = () => ({
  handles: engine.handles.size,
  springs: engine.springs.size,
  timers: engine.timers.length,
  frameHooks: engine.frameHooks.size
});
const advance = seconds => act(() => { engine.advance(seconds); });

const readCard = (container, id) => {
  const el = container.querySelector(`[data-exp-card][data-card-id="${id}"]`);
  if (!el) return null;
  // jsdom 会把 transform 规范化（尾零裁剪、0 → 0px），正则同时兼容原始与规范化写法。
  const transform = /translate3d\(0px,\s*([-\d.]+)px,\s*[-\d.]+px\)\s*scale\(([-\d.]+)\)/.exec(el.style.transform);
  const more = el.querySelector('[data-card-actions]');
  return {
    y: transform ? Number(transform[1]) : NaN,
    s: transform ? Number(transform[2]) : NaN,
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
const mountDeck = ({ cards = CARDS, exitingIds = [], onExitSettled, onAction } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = props => act(() => {
    root.render(
      <FocusCard
        cards={props.cards}
        exitingIds={props.exitingIds ?? []}
        onExitSettled={props.onExitSettled}
        onAction={props.onAction}
      />);
  });
  render({ cards, exitingIds, onExitSettled, onAction });
  page = {
    container,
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

    page.render({ cards: CARDS, exitingIds: ['b'], onExitSettled: settle });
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
    page.render({ cards: CARDS.filter(card => card.id !== 'b'), exitingIds: [], onExitSettled: settle });
    advance(1);
    expect(readCard(page.container, 'b')).toBeNull();
    expect(readCard(page.container, 'c').y).toBe(68);
    advance(2);
    expect(settled).toBe(settledOnce);
  });

  test('卸载释放句柄：句柄计数回到基线', () => {
    const baseline = engineCounts();
    mountDeck();
    clickHead(page.container, 'a');
    advance(FRAME * 2);
    page.unmount();
    advance(0.2);
    expect(engineCounts()).toEqual(baseline);
  });
});
