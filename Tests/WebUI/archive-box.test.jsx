import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { focusDeck, mountFocusCard } from '../../WebUI/modules/focus-card.js';
import { archiveViewProps } from '../../WebUI/modules/archive-box.js';
import { connectNativeState } from '../../WebUI/modules/native-state.js';
import { boardState, ui, viewState } from '../../WebUI/modules/state.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { ArchiveBox } from '../../WebUI/src/components/ArchiveBox.jsx';

// Archive Box 永久清理测试：Seam 为 renderArchiveView 公开接口（注入 execute 替身）与
// 可控时间。观察确认即提交、反馈窗口后补位退场、失败恢复；视角由 React 身份渲染，
// 整箱清理手势是生产 Hold Confirmation，写入契约会话留在 renderArchiveView 宿主。

mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
connectNativeState({
  boardWindow: document.createElement('div'),
  focusDeck,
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
  act(() => { engine.advance(seconds); });
  focusDeck.frameRender();
};

let page = null;
const freshArchive = ({ execute, inactiveId = 'dropped', historyId = 'done', empty = false } = {}) => {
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
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<ArchiveBox {...archiveViewProps({ execute })} />); });
  viewState.activePane = container;
  ui.view = 'archive';
  const purge = container.querySelector('[data-purge-archive] button');
  page = {
    container,
    rerender: () => act(() => { root.render(<ArchiveBox {...archiveViewProps({ execute })} />); }),
    unmount: () => {
      // 与 renderCurrentView 同序：先跑视图销毁队列再复位 focusDeck，句柄全部释放
      act(() => { root.unmount(); disposeViewEffects(); focusDeck.reset(); });
      container.remove();
      page = null;
    }
  };
  return { container, purge, rerender: page.rerender };
};

const fire = (el, type) => el?.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true, cancelable: true }));

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Archive Box 整箱清理', () => {
  test('清理确认即提交：阈值瞬间执行命令，反馈窗口后整箱补位退场，退场稳定后计数归零', async () => {
    const commands = [];
    let resolvePurge;
    const { purge } = freshArchive({
      execute: (command, payload) => {
        commands.push({ command, payload });
        if (command === 'purgeArchive') return new Promise(resolve => { resolvePurge = resolve; });
        return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
      }
    });
    try {
      fire(purge, 'pointerdown');
      tick(0.4);
      expect(commands).toEqual([], '阈值前不得提交');
      tick(0.5);
      expect(commands).toEqual([{ command: 'purgeArchive', payload: {} }], '达到阈值立即提交');
      expect(viewState.confirmFeedbacks).toBe(1, '确认反馈入账');

      tick(0.2);
      expect(viewState.confirmFeedbacks).toBe(1, '反馈窗口走完但提交未终结时反馈保持');
      await act(async () => { resolvePurge(); });
      await act(async () => {});
      // 整箱补位退场真实播放，给足弹簧收敛时间。
      tick(0.6);
      expect(viewState.confirmFeedbacks).toBe(0, '提交与退场都完成后确认反馈计数归零');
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
      expect(viewState.confirmFeedbacks).toBe(2, '清理反馈入账');
      tick(0.25);
      expect(focusDeck.hasPendingExits(), '警示反馈窗口走完已开始退场').toBe(true);

      await act(async () => { rejectPurge(new Error('late purge boom')); });
      await act(async () => {});
      expect(ui.lastAction).toMatch(/error:late purge boom/);
      expect(viewState.confirmFeedbacks).toBe(1, '只扣减清理会话自己的反馈');

      tick(2);
      expect(focusDeck.hasPendingExits()).toBe(false);
      expect(viewState.confirmFeedbacks).toBe(1, '退场残项收尾不得重复扣减');
    } finally {
      viewState.confirmFeedbacks = 0;
    }
  });

  test('清理明确失败立即恢复：错误上报，不进入退场', async () => {
    const { purge } = freshArchive({ execute: () => Promise.reject(new Error('purge denied')) });
    try {
      fire(purge, 'pointerdown');
      tick(0.95);
      await act(async () => {});
      expect(ui.lastAction).toMatch(/error:purge denied/);
      expect(focusDeck.hasPendingExits(), '失败的清理不退场').toBe(false);
      expect(viewState.confirmFeedbacks).toBe(0, '失败后确认反馈计数归零');
      tick(2);
      expect(focusDeck.hasPendingExits(), '反馈窗口走完也不退场').toBe(false);
    } finally {
      viewState.confirmFeedbacks = 0;
    }
  });

  test('重渲染保留清理会话：提交结算与卸载收口互不重复，旧反馈回调不生效', async () => {
    let resolvePurge;
    const execute = command => {
      if (command === 'purgeArchive') return new Promise(resolve => { resolvePurge = resolve; });
      return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
    };
    try {
      const first = freshArchive({ execute, inactiveId: 'teardown-a', historyId: 'done-a' });
      fire(first.purge, 'pointerdown');
      tick(0.85);
      expect(viewState.confirmFeedbacks).toBe(1, '确认反馈入账');

      first.rerender();
      await act(async () => { resolvePurge(); });
      await act(async () => {});
      expect(viewState.confirmFeedbacks).toBe(1, '同一清理会话跨重渲染存活，反馈仍等待退场');
      tick(2);
      expect(viewState.confirmFeedbacks).toBe(0, '反馈窗口结束后提交与退场各自只结算一次');
      tick(2);
      expect(viewState.confirmFeedbacks).toBe(0, '过期反馈回调不会重复扣减其他反馈保护');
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
      expect(viewState.confirmFeedbacks).toBe(1, '首次确认反馈入账');

      const second = freshArchive({ execute, inactiveId: 'orphan-b', historyId: 'done-b' });
      fire(second.purge, 'pointerdown');
      tick(0.95);
      expect(viewState.confirmFeedbacks).toBe(1, '同一提交在途时再次确认不叠加反馈计数');

      await act(async () => { resolvePurge(); });
      await act(async () => {});
      tick(0.6);
      expect(viewState.confirmFeedbacks).toBe(0, '提交解析后反馈计数归零');
    } finally {
      viewState.confirmFeedbacks = 0;
    }
  });

  test('归档箱清空后再次有新记录：重新进入不调用空挂载 destroy，记录正常显示', () => {
    const execute = () => Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
    freshArchive({ execute, empty: true });

    let restored;
    expect(() => {
      restored = freshArchive({ execute, inactiveId: 'after-empty' });
    }, '空箱遗留 teardown 不得对 null 挂载调用 destroy').not.toThrow();
    expect(restored.container.querySelectorAll('.ex-card').length, '重新进入仍渲染当前归档记录').toBe(2);
    expect(restored.purge, '重新进入仍挂载整箱清理按钮').toBeTruthy();
  });

  test('分区浏览：两区标题与数据列表对应渲染，恢复入口在卡片动作区', () => {
    const { container } = freshArchive({ inactiveId: 'keep-a', historyId: 'keep-b' });
    try {
      const sections = [...container.querySelectorAll('.record-section h3')].map(node => node.textContent);
      expect(sections).toEqual(['已停用 / 已归档', '历史已完成']);
      const lists = [...container.querySelectorAll('.ex-list')].map(list => list.dataset.list);
      expect(lists).toEqual(['inactive', 'history']);
      expect(container.querySelectorAll('[data-list="inactive"] .ex-card').length).toBe(1);
      expect(container.querySelector('[data-list="history"] [data-card-id="keep-b"]')).toBeTruthy();
      expect(container.querySelector('[data-list="inactive"] [data-restore-record]')).toBeTruthy();
    } finally {
      if (page) page.unmount();
    }
  });

  test('卸载释放句柄：视角句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    const { purge } = freshArchive({ inactiveId: 'release-a', historyId: 'release-b' });
    fire(purge, 'pointerdown');
    tick(0.3);
    page.unmount();
    tick(0.6);
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
