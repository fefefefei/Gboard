import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement, StubResizeObserver } from './helpers/stub-dom.js';

// Desktop Board 视角切换测试：Seam 为 switchWindowView 公开接口。观察提交/确认反馈播放中
// 视角切换不再被阻塞（ADR-0006：只限制真实冲突的操作）。

installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;
globalThis.matchMedia = globalThis.window.matchMedia;

const { ui, viewState, boardState } = await import('../../WebUI/modules/state.js');
const focusCard = await import('../../WebUI/modules/focus-card.js');
const { switchWindowView } = await import('../../WebUI/modules/desktop-board.js');

focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });

boardState.store = {
  tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
  events: [], rules: [], prefs: { theme: 'system' },
  buckets: { overviewPending: [], overviewCompleted: [], archiveRecords: [], archiveCompleted: [], overdue: [], plansRules: [], plansEvents: [] }
};
ui.view = 'overview';
ui.prevView = 'overview';
ui.activeCol = 'pending';
ui.focusedId = null;

test('确认反馈播放中切视角立即生效：confirmFeedbacks 不再延迟视角切换', () => {
  viewState.confirmFeedbacks = 1;
  try {
    switchWindowView('plans');
    assert.equal(ui.view, 'plans', '视角切换立即执行，不进入延迟队列');
    assert.equal(viewState.deferredView, null, '无遗留延迟视角');
  } finally {
    viewState.confirmFeedbacks = 0;
    ui.view = 'overview';
  }
});
