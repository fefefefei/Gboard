import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { FocusCard } from '../../WebUI/src/components/FocusCard.jsx';
import { engineCounts } from './helpers/test-helpers.js';

// Seam 是组件公开 props、卡片公开 DOM 标记（data-exp-*）与 onExitSettled/onFocusChange/onAction 回调。

const FRAME = 1 / 60;
const advance = seconds => act(() => { engine.advance(seconds); });

const recordCard = (id, overrides = {}, context = 'overview') => ({
  id,
  context,
  record: { id, title: `事项 ${id}`, kind: 'adhoc', status: 'open', tagId: 'default', ...overrides }
});
const BASE_CARDS = ['a', 'b', 'c', 'd'].map(id => recordCard(id));

let page = null;
const mountDeck = ({
  cards = BASE_CARDS,
  exitingIds = [],
  onExitSettled,
  onAction,
  onFocusChange,
  width = 0
} = {}) => {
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
        onFocusChange={props.onFocusChange}
        width={props.width ?? 0}
      />);
  });
  render({ cards, exitingIds, onExitSettled, onAction, onFocusChange, width });
  page = {
    container,
    render,
    card: id => container.querySelector(`[data-exp-card][data-card-id="${id}"]`),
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

describe('Focus Card 聚焦契约', () => {
  test('点击卡头聚焦：唯一展开卡、同栏其余卡退居后景，跨卡切换保留卡片节点身份', () => {
    const focusEvents = [];
    mountDeck({ onFocusChange: next => focusEvents.push(next) });
    const cardA = page.card('a');
    const cardB = page.card('b');
    clickHead(page.container, 'a');
    expect(focusEvents).toEqual(['a']);
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('a');
    advance(1);
    expect(cardA.dataset.expExpanded).toBe('true');
    expect(cardB.dataset.expRecessed).toBe('true');
    expect(page.container.querySelectorAll('[data-exp-expanded="true"]').length).toBe(1);

    clickHead(page.container, 'b');
    expect(focusEvents).toEqual(['a', 'b']);
    expect(page.card('a')).toBe(cardA);
    expect(page.card('b')).toBe(cardB);
    advance(1);
    expect(cardB.dataset.expExpanded).toBe('true');
    expect(cardA.dataset.expRecessed).toBe('true');
  });

  test('键盘 Enter 与 Space 切换卡片聚焦，退场卡片不可键盘激活', () => {
    const focusEvents = [];
    mountDeck({ onFocusChange: next => focusEvents.push(next) });
    const headA = page.card('a').querySelector('[data-card-head]');
    expect(headA.getAttribute('role')).toBe('button');
    expect(headA.tabIndex).toBe(0);
    expect(headA.getAttribute('aria-expanded')).toBe('false');

    act(() => {
      headA.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(focusEvents).toEqual(['a']);
    expect(headA.getAttribute('aria-expanded')).toBe('true');

    act(() => {
      headA.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    });
    expect(focusEvents).toEqual(['a', null]);
    expect(headA.getAttribute('aria-expanded')).toBe('false');

    page.render({ cards: BASE_CARDS, exitingIds: ['b'], onFocusChange: next => focusEvents.push(next) });
    const headB = page.card('b').querySelector('[data-card-head]');
    expect(headB.tabIndex).toBe(-1);
    expect(headB.getAttribute('aria-disabled')).toBe('true');
    act(() => {
      headB.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(focusEvents).toEqual(['a', null]);
  });

  test('重复点击当前卡片直接收起，收起途中重开保持卡片节点并最终展开', () => {
    mountDeck();
    const cardA = page.card('a');
    clickHead(page.container, 'a');
    advance(1);
    clickHead(page.container, 'a');
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('');
    expect(cardA.dataset.expExpanded).toBe('false');
    advance(0.15);
    clickHead(page.container, 'a');
    expect(page.card('a')).toBe(cardA);
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('a');
    advance(3);
    expect(cardA.dataset.expExpanded).toBe('true');
  });

  test('点击空白收起聚焦', () => {
    mountDeck();
    clickHead(page.container, 'a');
    advance(0.4);
    expect(page.card('a').dataset.expExpanded).toBe('true');
    act(() => { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('');
    expect(page.card('a').dataset.expExpanded).toBe('false');
  });

  test('聚焦中数据刷新并新增卡片：节点身份与聚焦保持，新卡入列', () => {
    mountDeck({ width: 640 });
    const cardA = page.card('a');
    clickHead(page.container, 'a');
    advance(1);
    const refreshed = [
      ...BASE_CARDS.map(card => ({ ...card, record: { ...card.record, title: `${card.record.title} · 刷新` } })),
      recordCard('e')
    ];
    page.render({ cards: refreshed, width: 640 });
    expect(page.card('a')).toBe(cardA, '刷新不重建卡片节点');
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('a');
    expect(page.card('e')).toBeTruthy();
    advance(2);
    expect(page.card('a').dataset.expExpanded).toBe('true');
  });

  test('动作模型按上下文覆盖 Plans / Overdue / Archive 与已完成记录', () => {
    const cards = [
      recordCard('r1', { schedule: { kind: 'daily', time: '07:30' } }, 'plans'),
      recordCard('o1', { dueAt: '2026-12-01T18:00:00' }, 'overdue'),
      recordCard('a1', { status: 'archived' }, 'archive'),
      recordCard('c1', { status: 'completed', completedAt: '2026-12-02T09:00:00' }, 'overview')
    ];
    mountDeck({ cards });
    const plans = page.card('r1');
    expect(plans.querySelector('[data-hold-complete]')).toBeNull();
    expect(plans.querySelector('[data-hold-archive] button')?.getAttribute('aria-label')).toBe('停用循环计划');
    expect(plans.querySelector('[data-edit-event]')?.getAttribute('aria-label')).toBe('编辑');

    const overdue = page.card('o1');
    expect(overdue.querySelector('[data-hold-complete] button')?.getAttribute('aria-label')).toBe('完成打卡');
    expect(overdue.querySelector('[data-hold-archive] button')?.getAttribute('aria-label')).toBe('归档');

    const archive = page.card('a1');
    expect(archive.querySelector('[data-hold-complete]')).toBeNull();
    expect(archive.querySelector('[data-restore-record]')?.getAttribute('aria-label')).toBe('恢复');
    expect(archive.querySelector('[data-purge-record] button')?.getAttribute('aria-label')).toBe('长按彻底删除');

    const completed = page.card('c1');
    expect(completed.querySelector('[data-card-restore]')?.getAttribute('aria-label')).toBe('撤销完成');
    expect(completed.querySelector('[data-hold-archive]')).toBeNull();
  });

  test('减弱动态效果：聚焦切换后最终状态与交互权一致', () => {
    mountDeck();
    act(() => { engine.setReduceMotion(true); });
    clickHead(page.container, 'a');
    advance(1);
    expect(page.card('a').dataset.expExpanded).toBe('true');
    expect(page.card('b').dataset.expRecessed).toBe('true');
    clickHead(page.container, 'b');
    advance(1);
    expect(page.card('b').dataset.expExpanded).toBe('true');
    expect(page.card('a').dataset.expRecessed).toBe('true');
    act(() => { engine.setReduceMotion(false); });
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

describe('Focus Card 退场与回调', () => {
  test('退场卡片保留至转换完成且 onExitSettled 恰一次提交，移除后兄弟卡保留', () => {
    let settled = null;
    const settle = ids => { settled = [...ids]; };
    mountDeck({ onExitSettled: settle });
    clickHead(page.container, 'a');
    advance(1);
    page.render({ cards: BASE_CARDS, exitingIds: ['b'], onExitSettled: settle });
    const during = page.card('b');
    expect(during).not.toBeNull();
    expect(during.dataset.expExiting).toBe('true');
    expect(during.inert).toBe(true);
    expect(settled, '转换未完成前不提交').toBeNull();
    let frames = 0;
    while (settled === null && frames < 600) {
      advance(FRAME);
      frames += 1;
    }
    expect(settled).toEqual(['b']);

    const settledOnce = settled;
    page.render({ cards: BASE_CARDS.filter(card => card.id !== 'b'), exitingIds: [], onExitSettled: settle });
    advance(1);
    expect(page.card('b')).toBeNull();
    advance(2);
    expect(settled).toBe(settledOnce);
  });

  test('退场途中反向（A→B→A）：旧退场回调失效，卡片恢复且不提交移除', () => {
    let settled = null;
    const settle = ids => { settled = [...ids]; };
    mountDeck({ onExitSettled: settle });
    clickHead(page.container, 'a');
    advance(1);
    page.render({ cards: BASE_CARDS, exitingIds: ['b'], onExitSettled: settle });
    advance(FRAME * 4);
    expect(page.card('b').dataset.expExiting).toBe('true');
    page.render({ cards: BASE_CARDS, exitingIds: [], onExitSettled: settle });
    expect(page.card('b').dataset.expExiting).toBe('false');
    expect(page.card('b').inert).toBe(false);
    advance(3);
    expect(settled, '被取代的退场转换不提交').toBeNull();

    page.render({ cards: BASE_CARDS, exitingIds: ['b'], onExitSettled: settle });
    let frames = 0;
    while (settled === null && frames < 600) {
      advance(FRAME);
      frames += 1;
    }
    expect(settled).toEqual(['b']);
  });
});
