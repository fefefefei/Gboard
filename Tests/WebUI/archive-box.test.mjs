import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement, StubResizeObserver } from './helpers/stub-dom.js';

// Archive Box 永久清理测试：Seam 为 renderArchiveView 公开接口（注入 execute 替身）与
// 可控时间。观察确认即提交、反馈窗口后补位退场、失败恢复。

installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;

const { engine } = await import('../../WebUI/modules/motion.js');
const { boardState, ui, viewState } = await import('../../WebUI/modules/state.js');
const focusCard = await import('../../WebUI/modules/focus-card.js');
const { renderArchiveView } = await import('../../WebUI/modules/archive-box.js');
const { connectNativeState } = await import('../../WebUI/modules/native-state.js');

focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
connectNativeState({
  boardWindow: new StubElement('div'),
  focusDeck: focusCard.focusDeck,
  perspectiveDock: { selectedKey: () => 'overview' },
  renderCurrentView() {},
  switchWindowView() {},
  updateTopBarUI() {},
  renderInspectorOnly() {},
  setTheme() {},
  setReducedMotion() {},
  stopHotkeyRecording() {}
});

const tick = seconds => {
  engine.advance(seconds);
  focusCard.focusDeck.frameRender();
};
const fire = (el, type, event = {}) => {
  (el.listeners[type] || []).forEach(fn => fn({ button: 0, key: '', repeat: false, preventDefault() {}, stopPropagation() {}, ...event }));
};

const freshArchive = ({ execute, inactiveId = 'dropped', historyId = 'done' } = {}) => {
  const root = installBrowserStubs().docRoot;
  boardState.store = {
    tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
    events: [],
    rules: [],
    prefs: { theme: 'system' },
    buckets: {
      archiveRecords: [{ id: inactiveId, title: 'Dropped', status: 'archived' }],
      archiveCompleted: [{ id: historyId, title: 'Done', status: 'completed', completedAt: '2026-12-03T10:00:00' }],
      overviewPending: [], overviewCompleted: [], overdue: []
    }
  };
  const container = new StubElement('div');
  root.appendChild(container);
  // 替身已支持 innerHTML 解析：清理按钮由 renderArchiveView 渲染后从解析树中获取。
  viewState.activePane = container;
  ui.view = 'archive';
  renderArchiveView(container, { execute });
  const purge = container.querySelector('[data-purge-archive]');
  return { container, purge };
};

test('归档箱清理确认即提交：阈值瞬间执行命令，反馈窗口后整箱补位退场，退场稳定后计数归零', async () => {
  const commands = [];
  let resolvePurge;
  const { purge } = freshArchive({
    execute: (command, payload) => {
      commands.push({ command, payload });
      return new Promise(resolve => { resolvePurge = resolve; });
    }
  });
  try {
    fire(purge, 'pointerdown');
    tick(0.4);
    assert.deepEqual(commands, [], '阈值前不得提交');
    tick(0.5);
    assert.deepEqual(commands, [{ command: 'purgeArchive', payload: {} }], '达到阈值立即提交');
    assert.equal(viewState.confirmFeedbacks, 1, '确认反馈入账');

    tick(0.2);
    assert.equal(viewState.confirmFeedbacks, 1, '反馈窗口走完但提交未终结时反馈保持');
    resolvePurge();
    await new Promise(resolve => setImmediate(resolve));
    // 替身已解析 innerHTML：整箱补位退场真实播放，给足弹簧收敛时间。
    tick(0.6);
    assert.equal(viewState.confirmFeedbacks, 0, '提交与退场都完成后确认反馈计数归零');
  } finally {
    viewState.confirmFeedbacks = 0;
  }
});

test('清理失败晚于退场起点：会话终态化，残项收尾不重复扣减其他反馈保护', async () => {
  let rejectPurge;
  // 独立记录 id：避免沿用上一条用例经 focusDeck 身份迁移残留的 exiting 行（否则退场无法重新发起）。
  const { purge } = freshArchive({
    inactiveId: 'dropped-late',
    historyId: 'done-late',
    execute: command => {
      if (command === 'purgeArchive') return new Promise((_, reject) => { rejectPurge = reject; });
      return Promise.resolve({});
    }
  });
  viewState.confirmFeedbacks = 1; // 模拟另一张卡的确认反馈仍在保护窗口内
  try {
    fire(purge, 'pointerdown');
    tick(0.95);
    assert.equal(viewState.confirmFeedbacks, 2, '清理反馈入账');
    tick(0.25);
    assert.equal(focusCard.focusDeck.hasPendingExits(), true, '警示反馈窗口走完已开始退场');

    rejectPurge(new Error('late purge boom'));
    await new Promise(resolve => setImmediate(resolve));
    assert.match(ui.lastAction, /error:late purge boom/);
    assert.equal(viewState.confirmFeedbacks, 1, '只扣减清理会话自己的反馈');

    tick(2);
    assert.equal(focusCard.focusDeck.hasPendingExits(), false);
    assert.equal(viewState.confirmFeedbacks, 1, '退场残项收尾不得重复扣减');
  } finally {
    viewState.confirmFeedbacks = 0;
  }
});

test('清理明确失败立即恢复：错误上报，不进入退场', async () => {
  const { purge } = freshArchive({ execute: () => Promise.reject(new Error('purge denied')) });
  try {
    fire(purge, 'pointerdown');
    tick(0.95);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(ui.lastAction, /error:purge denied/);
    assert.equal(focusCard.focusDeck.hasPendingExits(), false, '失败的清理不退场');
    assert.equal(viewState.confirmFeedbacks, 0, '失败后确认反馈计数归零');
    tick(2);
    assert.equal(focusCard.focusDeck.hasPendingExits(), false, '反馈窗口走完也不退场');
  } finally {
    viewState.confirmFeedbacks = 0;
  }
});
