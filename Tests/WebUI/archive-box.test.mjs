import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement, StubResizeObserver } from './helpers/stub-dom.js';
import { flush, fire } from './helpers/test-helpers.js';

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

const freshArchive = ({ execute, inactiveId = 'dropped', historyId = 'done', empty = false } = {}) => {
  const root = installBrowserStubs().docRoot;
  boardState.store = {
    tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
    events: [],
    rules: [],
    prefs: { theme: 'system' },
    buckets: {
      archiveRecords: empty ? [] : [{ id: inactiveId, title: 'Dropped', status: 'archived' }],
      archiveCompleted: empty ? [] : [{ id: historyId, title: 'Done', status: 'completed', completedAt: '2026-12-03T10:00:00' }],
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
    await flush();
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
    await flush();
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
    await flush();
    assert.match(ui.lastAction, /error:purge denied/);
    assert.equal(focusCard.focusDeck.hasPendingExits(), false, '失败的清理不退场');
    assert.equal(viewState.confirmFeedbacks, 0, '失败后确认反馈计数归零');
    tick(2);
    assert.equal(focusCard.focusDeck.hasPendingExits(), false, '反馈窗口走完也不退场');
  } finally {
    viewState.confirmFeedbacks = 0;
  }
});

test('重渲染丢弃旧清理挂载：销毁在途挂载，提交结算即收口，不等过期反馈回调', async () => {
  let resolvePurge;
  const execute = command => {
    if (command === 'purgeArchive') return new Promise(resolve => { resolvePurge = resolve; });
    return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
  };
  try {
    const first = freshArchive({ execute, inactiveId: 'teardown-a', historyId: 'done-a' });
    fire(first.purge, 'pointerdown');
    tick(0.85);
    assert.equal(viewState.confirmFeedbacks, 1, '确认反馈入账');

    freshArchive({ execute, inactiveId: 'teardown-b', historyId: 'done-b' });
    resolvePurge();
    await flush();
    assert.equal(viewState.confirmFeedbacks, 0, '挂载销毁后提交结算即收口，过期反馈回调不再触达旧闭包');
    tick(2);
    assert.equal(viewState.confirmFeedbacks, 0, '旧反馈窗口走完也不产生第二次收口');
  } finally {
    viewState.confirmFeedbacks = 0;
  }
});

test('提交中重渲染后再长按：提交实例跨渲染存活，反馈计数不孤儿化', async () => {
  let resolvePurge;
  const execute = (command, payload) => {
    if (command === 'purgeArchive') return new Promise(resolve => { resolvePurge = resolve; });
    return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
  };
  try {
    const first = freshArchive({ execute, inactiveId: 'orphan-a', historyId: 'done-a' });
    fire(first.purge, 'pointerdown');
    tick(0.95);
    assert.equal(viewState.confirmFeedbacks, 1, '首次确认反馈入账');

    const second = freshArchive({ execute, inactiveId: 'orphan-b', historyId: 'done-b' });
    fire(second.purge, 'pointerdown');
    tick(0.95);
    assert.equal(viewState.confirmFeedbacks, 1, '同一提交在途时再次确认不叠加反馈计数');

    resolvePurge();
    await flush();
    tick(0.6);
    assert.equal(viewState.confirmFeedbacks, 0, '提交解析后反馈计数归零');
  } finally {
    viewState.confirmFeedbacks = 0;
  }
});

test('归档箱清空后再次有新记录：重新进入不调用空挂载 destroy，记录正常显示', () => {
  const execute = () => Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
  freshArchive({ execute, empty: true });

  let restored;
  assert.doesNotThrow(() => {
    restored = freshArchive({ execute, inactiveId: 'after-empty' });
  }, '空箱遗留 teardown 不得对 null 挂载调用 destroy');
  assert.equal(restored.container.querySelectorAll('.ex-card').length, 2, '重新进入仍渲染当前归档记录');
  assert.ok(restored.purge, '重新进入仍挂载整箱清理按钮');
});
