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

const freshArchive = ({ execute }) => {
  const root = installBrowserStubs().docRoot;
  boardState.store = {
    tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
    events: [],
    rules: [],
    prefs: { theme: 'system' },
    buckets: {
      archiveRecords: [{ id: 'dropped', title: 'Dropped', status: 'archived' }],
      archiveCompleted: [{ id: 'done', title: 'Done', status: 'completed', completedAt: '2026-12-03T10:00:00' }],
      overviewPending: [], overviewCompleted: [], overdue: []
    }
  };
  const container = new StubElement('div');
  root.appendChild(container);
  // StubElement 不解析 innerHTML：清理按钮作为真实子元素预先挂载，供 renderArchiveView 绑定
  const purge = new StubElement('button');
  purge.setAttribute('data-purge-archive', '');
  const prog = new StubElement('circle');
  prog.classList.add('hold-ring-prog');
  prog.setAttribute('r', '16.5');
  purge.appendChild(prog);
  container.appendChild(purge);
  viewState.activePane = container;
  ui.view = 'archive';
  renderArchiveView(container, { execute });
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
    tick(0.1);
    assert.equal(viewState.confirmFeedbacks, 0, '提交与退场都完成后确认反馈计数归零');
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
