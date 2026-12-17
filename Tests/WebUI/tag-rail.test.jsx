import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { railPress } from '../../WebUI/modules/state.js';
import { TagRail } from '../../WebUI/src/components/TagRail.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是轨道窗格的按压回弹（生产 railPress 弹簧只读值）、toggle 回调的 keepFocus
// 参数与徽章渲染；待办与已完成互换由父级状态驱动。

const CARDS = [
  { id: 'r1', tagId: 'health' },
  { id: 'r2', tagId: 'writing' }
];

let page = null;
const mountRail = async (props = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const toggles = [];
  const LABELS = { pending: '今日待办', completed: '今日已完成' };
  const render = latest => act(() => {
    const railKey = latest.railKey ?? 'completed';
    root.render(
      <TagRail
        railKey={railKey}
        label={LABELS[railKey]}
        cards={CARDS}
        onToggle={keepFocus => {
          toggles.push(keepFocus);
          render({ railKey: railKey === 'pending' ? 'completed' : 'pending' });
        }}
      />);
  });
  await render(props);
  page = {
    container,
    toggles,
    pane: () => container.querySelector('[data-module="tag-rail"]'),
    badges: () => [...container.querySelectorAll('[data-exp-tag]')],
    render,
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

beforeEach(() => {
  act(() => {
    engine.setDebugClock({ paused: true, timeScale: 1 });
    railPress.settle(1);
  });
});

afterEach(() => {
  if (page) page.unmount();
  act(() => { railPress.settle(1); });
});

describe('Tag Rail 切片', () => {
  test('轨道卡片与 Tag 徽章渲染：卡片按 id 键控，徽章走生产 tag 定义', async () => {
    const baseline = engineCounts(engine);
    await mountRail();
    const cards = [...page.container.querySelectorAll('.ex-card.rail-card')];
    expect(cards.map(card => card.dataset.cardId)).toEqual(['r1', 'r2']);
    expect(page.container.querySelector('[data-list="overview-rail"]').dataset.railKey).toBe('completed');
    expect(page.badges()).toHaveLength(2);
    for (const badge of page.badges()) {
      expect(badge.classList.contains('tag-badge')).toBe(true);
      expect(badge.classList.contains('orb-surface')).toBe(true);
      expect(badge.style.background).toContain('radial-gradient');
    }
    expect(page.pane().getAttribute('aria-label')).toBe('今日已完成');
    page.unmount();
    expect(engineCounts(engine)).toEqual(baseline);
  });

  test('按压回弹复用生产 railPress：按下收缩、松开回弹到 1', async () => {
    await mountRail();
    page.pane().dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
    act(() => { engine.advance(0.1); });
    expect(railPress.x).toBeLessThan(1);
    expect(railPress.x).toBeGreaterThan(0.9);

    page.pane().dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
    act(() => { engine.advance(1); });
    expect(railPress.x).toBe(1);

    page.pane().dispatchEvent(new PointerEvent('pointercancel', { button: 0, bubbles: true, cancelable: true }));
    act(() => { engine.advance(1); });
    expect(railPress.x).toBe(1);
  });

  test('点击与键盘互换：点击 keepFocus=false、Enter/Space keepFocus=true，父级换列后 railKey 更新', async () => {
    await mountRail();
    page.pane().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(page.toggles).toEqual([false]);
    expect(page.container.querySelector('[data-rail-key]').dataset.railKey).toBe('pending');
    expect(page.pane().getAttribute('aria-label')).toBe('今日待办');

    page.pane().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(page.toggles).toEqual([false, true]);
    page.pane().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(page.toggles).toEqual([false, true, true]);
    expect(page.container.querySelector('[data-rail-key]').dataset.railKey).toBe('pending');
    expect(page.pane().getAttribute('aria-label')).toBe('今日待办');
  });

  test('卸载释放：句柄计数回到基线', async () => {
    const baseline = engineCounts(engine);
    await mountRail();
    page.pane().dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
    act(() => { engine.advance(0.1); });
    page.unmount();
    act(() => { railPress.settle(1); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
