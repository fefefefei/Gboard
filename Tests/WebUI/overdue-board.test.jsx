import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { focusDeck, mountFocusCard } from '../../WebUI/modules/focus-card.js';
import { overdueViewProps } from '../../WebUI/modules/overdue-board.js';
import { boardState, viewState } from '../../WebUI/modules/state.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { OverdueBoard } from '../../WebUI/src/components/OverdueBoard.jsx';

// Overdue Board 视角测试：Seam 为 renderOverdueBoard 公开接口与渲染出的逾期列表。
// 观察逾期卡片展示与打卡/归档入口，完成的旧项经写入契约进入归档箱「历史已完成」。

mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });

let page = null;
const freshOverdue = ({ overdue = [] } = {}) => {
  boardState.store = {
    tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
    events: [...overdue],
    rules: [],
    prefs: { theme: 'system' },
    buckets: {
      archiveRecords: [], archiveCompleted: [], overdue,
      overviewPending: [], overviewCompleted: [], plansRules: [], plansEvents: []
    }
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<OverdueBoard {...overdueViewProps()} />); });
  viewState.activePane = container;
  page = {
    container,
    unmount: () => {
      // 与 renderCurrentView 同序：先跑视图销毁队列再复位 focusDeck，句柄全部释放
      act(() => { root.unmount(); disposeViewEffects(); focusDeck.reset(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const fire = (el, type) => el?.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true, cancelable: true }));

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Overdue Board 视角', () => {
  test('集中展示逾期事件：卡片带逾期样式与打卡入口', () => {
    freshOverdue({
      overdue: [
        { id: 'o1', title: '未还的书籍', dueAt: '2026-12-01T18:00:00', status: 'open', tagId: 'default' },
        { id: 'o2', title: '逾期缴费', dueAt: '2026-11-20T09:00:00', status: 'open', tagId: 'default' }
      ]
    });
    expect(page.container.querySelector('[data-module="overdue-board"]')).toBeTruthy();
    expect(page.container.querySelector('.subview-title.overdue-title').textContent).toBe('逾期事件');
    const cards = [...page.container.querySelectorAll('[data-list="overdue"] .ex-card')];
    expect(cards.map(card => card.dataset.cardId)).toEqual(['o1', 'o2']);
    expect(cards.every(card => card.classList.contains('overdue'))).toBe(true);
    for (const card of cards) {
      expect(card.querySelector('[data-hold-complete] button')?.getAttribute('aria-label')).toBe('完成打卡');
    }
  });

  test('打卡确认手势：阈值前松手取消，不误发提交', () => {
    const { container } = freshOverdue({
      overdue: [{ id: 'o1', title: '未还的书籍', dueAt: '2026-12-01T18:00:00', status: 'open', tagId: 'default' }]
    });
    const button = container.querySelector('[data-hold-complete] button');
    fire(button, 'pointerdown');
    act(() => { engine.advance(0.4); });
    fire(button, 'pointerup');
    // 推过阈值计时到期点：取消后该计时随句柄作废并从引擎定时表中移除
    act(() => { engine.advance(1); focusDeck.frameRender(); });
    expect(button.classList.contains('holding')).toBe(false);
    expect(focusDeck.hasPendingExits()).toBe(false);
  });

  test('卸载释放句柄：视角句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    freshOverdue({
      overdue: [{ id: 'o1', title: '未还的书籍', dueAt: '2026-12-01T18:00:00', status: 'open', tagId: 'default' }]
    });
    act(() => { engine.advance(0.2); focusDeck.frameRender(); });
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
