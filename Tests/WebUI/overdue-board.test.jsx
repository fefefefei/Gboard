import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { connectRecordViews } from '../../WebUI/modules/record-view.js';
import { overdueViewProps } from '../../WebUI/modules/overdue-board.js';
import { connectNativeState, applyNativeState } from '../../WebUI/modules/native-state.js';
import { boardState, nativeState, ui, viewState } from '../../WebUI/modules/state.js';
import { hasPendingExits } from '../../WebUI/modules/focus-gate.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { OverdueBoard } from '../../WebUI/src/components/OverdueBoard.jsx';
import { engineCounts } from './helpers/test-helpers.js';

// Overdue Board 视角测试：Seam 为公开视图 props、逾期列表 DOM 与确认手势/退场闸门行为。

let rerenderOverdue = () => {};
const renderCurrentView = () => {
  const state = nativeState.deferredNativeState;
  if (state && !viewState.confirmFeedbacks && !nativeState.nativeMutationCount && !hasPendingExits()) {
    nativeState.deferredNativeState = null;
    applyNativeState(state);
    return;
  }
  rerenderOverdue();
};

connectRecordViews({
  renderCurrentView,
  switchWindowView() {},
  openUnifiedEditor() {}
});
connectNativeState({
  boardWindow: {},
  perspectiveDock: { selectedKey: () => 'overview' },
  renderCurrentView,
  switchWindowView() {},
  updateTopBarUI() {},
  renderInspectorOnly() {},
  setTheme() {},
  setReducedMotion() {},
  stopHotkeyRecording() {}
});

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
  ui.view = 'overdue';
  ui.focusedId = null;
  viewState.confirmFeedbacks = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  viewState.activePane = container;
  const root = createRoot(container);
  const renderNow = () => flushSync(() => root.render(<OverdueBoard {...overdueViewProps()} />));
  rerenderOverdue = renderNow;
  act(renderNow);
  page = {
    container,
    unmount: () => {
      viewState.activePane = document.createElement('div');
      rerenderOverdue = () => {};
      act(() => { root.unmount(); disposeViewEffects(); });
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

  test('打卡确认手势：阈值前松手取消，不误发提交也不进入退场', () => {
    const { container } = freshOverdue({
      overdue: [{ id: 'o1', title: '未还的书籍', dueAt: '2026-12-01T18:00:00', status: 'open', tagId: 'default' }]
    });
    const button = container.querySelector('[data-hold-complete] button');
    const card = container.querySelector('[data-card-id="o1"]');
    fire(button, 'pointerdown');
    act(() => { engine.advance(0.4); });
    fire(button, 'pointerup');
    act(() => { engine.advance(1.1); });
    expect(card.dataset.expExiting, '取消后卡片不进入退场').toBe('false');
    expect(hasPendingExits()).toBe(false);
  });

  test('卸载释放句柄：视角句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    freshOverdue({
      overdue: [{ id: 'o1', title: '未还的书籍', dueAt: '2026-12-01T18:00:00', status: 'open', tagId: 'default' }]
    });
    act(() => { engine.advance(0.2); });
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
