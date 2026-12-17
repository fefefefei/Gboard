import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { connectRecordViews } from '../../WebUI/modules/record-view.js';
import { archiveViewProps } from '../../WebUI/modules/archive-box.js';
import { connectNativeState } from '../../WebUI/modules/native-state.js';
import { boardState, ui, viewState } from '../../WebUI/modules/state.js';
import { hasPendingExits } from '../../WebUI/modules/focus-gate.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { ArchiveBox } from '../../WebUI/src/components/ArchiveBox.jsx';
import { engineCounts } from './helpers/test-helpers.js';

// Archive Box 永久清理测试：Seam 为公开视图 props（注入 execute 替身）与可控时间；
// 观察确认即提交、反馈窗口后整箱退场、失败恢复与卸载释放。

let rerenderArchive = () => {};
const renderCurrentView = () => rerenderArchive();

connectRecordViews({
  renderCurrentView,
  switchWindowView() {},
  openUnifiedEditor() {}
});
connectNativeState({
  boardWindow: document.createElement('div'),
  perspectiveDock: { selectedKey: () => 'overview' },
  renderCurrentView,
  switchWindowView() {},
  updateTopBarUI() {},
  renderInspectorOnly() {},
  setTheme() {},
  setReducedMotion() {},
  stopHotkeyRecording() {}
});

const tick = seconds => {
  act(() => { engine.advance(seconds); });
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
      overviewPending: [], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: []
    }
  };
  ui.view = 'archive';
  ui.focusedId = null;
  viewState.confirmFeedbacks = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  viewState.activePane = container;
  const root = createRoot(container);
  const renderNow = () => flushSync(() => root.render(<ArchiveBox {...archiveViewProps({ execute })} />));
  rerenderArchive = renderNow;
  act(renderNow);
  const purge = () => container.querySelector('[data-purge-archive] button');
  page = {
    container,
    purge,
    cardIds: () => [...container.querySelectorAll('[data-exp-card]')].map(card => card.dataset.cardId),
    rerender: () => act(renderNow),
    unmount: () => {
      viewState.activePane = document.createElement('div');
      rerenderArchive = () => {};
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

describe('Archive Box 整箱清理', () => {
  test('清理确认即提交：阈值瞬间执行命令，反馈窗口后整箱补位退场，权威清空后卡片离场', async () => {
    const commands = [];
    let resolvePurge;
    const execute = (command, payload) => {
      commands.push({ command, payload });
      if (command === 'purgeArchive') return new Promise(resolve => { resolvePurge = resolve; });
      return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
    };
    const fresh = freshArchive({ execute });
    fire(fresh.purge(), 'pointerdown');
    tick(0.4);
    expect(commands).toEqual([], '阈值前不得提交');
    tick(0.5);
    expect(commands).toEqual([{ command: 'purgeArchive', payload: {} }], '达到阈值立即提交');
    tick(0.15);
    expect(fresh.container.querySelectorAll('[data-exp-card][data-exp-exiting="true"]').length, '反馈窗口后整箱进入退场').toBeGreaterThan(0);
    expect(hasPendingExits(), '退场在途纳入公共闸门').toBe(true);

    boardState.store = {
      ...boardState.store,
      buckets: { ...boardState.store.buckets, archiveRecords: [], archiveCompleted: [] }
    };
    await act(async () => { resolvePurge({ buckets: { archiveRecords: [], archiveCompleted: [] } }); });
    await act(async () => {});
    tick(3);
    await act(async () => {});
    fresh.rerender();
    expect(fresh.cardIds()).toEqual([]);
    expect(hasPendingExits()).toBe(false);
  });

  test('清理失败晚于退场起点：会话终态化，残项收尾后不再卡闸门且不改写权威数据', async () => {
    const commands = [];
    let rejectPurge;
    const execute = (command, payload) => {
      commands.push(command);
      if (command === 'purgeArchive' && commands.length === 1) {
        return new Promise((_, reject) => { rejectPurge = reject; });
      }
      return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
    };
    const fresh = freshArchive({ execute, inactiveId: 'dropped-late', historyId: 'done-late' });
    fire(fresh.purge(), 'pointerdown');
    tick(0.95);
    expect(commands).toEqual(['purgeArchive']);
    tick(0.25);
    expect(hasPendingExits(), '警示反馈窗口走完已开始退场').toBe(true);
    expect(fresh.container.querySelectorAll('[data-exp-card][data-exp-exiting="true"]').length).toBeGreaterThan(0);

    await act(async () => { rejectPurge(new Error('late purge boom')); });
    await act(async () => {});
    tick(3);
    expect(hasPendingExits(), '失败会话残项收尾后不再占用闸门').toBe(false);
    expect(fresh.cardIds().length, '权威数据未被清空时卡片仍保留').toBe(2);
    expect(commands, '迟到的失败不重发清理命令').toEqual(['purgeArchive']);
  });

  test('清理明确失败立即恢复：错误上报，不进入退场', async () => {
    const fresh = freshArchive({ execute: () => Promise.reject(new Error('purge denied')) });
    fire(fresh.purge(), 'pointerdown');
    tick(0.9);
    await act(async () => {});
    await act(async () => {});
    expect(fresh.container.querySelectorAll('[data-exp-card][data-exp-exiting="true"]').length, '失败的清理不退场').toBe(0);
    tick(2);
    expect(hasPendingExits(), '反馈窗口走完也不退场').toBe(false);
    expect(fresh.cardIds().length).toBe(2);
  });

  test('重渲染保留清理会话：提交中重渲染不重发命令，旧反馈回调不重复结算', async () => {
    let resolvePurge;
    const commands = [];
    const execute = command => {
      commands.push(command);
      if (command === 'purgeArchive') return new Promise(resolve => { resolvePurge = resolve; });
      return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
    };
    const fresh = freshArchive({ execute, inactiveId: 'teardown-a', historyId: 'done-a' });
    fire(fresh.purge(), 'pointerdown');
    tick(0.85);
    expect(commands).toEqual(['purgeArchive']);
    fresh.rerender();
    await act(async () => { resolvePurge({ buckets: { archiveRecords: [], archiveCompleted: [] } }); });
    await act(async () => {});
    boardState.store = {
      ...boardState.store,
      buckets: { ...boardState.store.buckets, archiveRecords: [], archiveCompleted: [] }
    };
    tick(3);
    await act(async () => {});
    fresh.rerender();
    expect(fresh.cardIds()).toEqual([]);
    expect(commands).toEqual(['purgeArchive'], '过期反馈回调不触发额外提交');
    expect(hasPendingExits()).toBe(false);
  });

  test('提交中重渲染后再长按：提交实例跨渲染存活，同命令不重复入账', async () => {
    let resolvePurge;
    const commands = [];
    const execute = command => {
      commands.push(command);
      if (command === 'purgeArchive') return new Promise(resolve => { resolvePurge = resolve; });
      return Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
    };
    const fresh = freshArchive({ execute, inactiveId: 'orphan-a', historyId: 'done-a' });
    fire(fresh.purge(), 'pointerdown');
    tick(0.95);
    expect(commands).toEqual(['purgeArchive']);
    fresh.rerender();
    fire(fresh.purge(), 'pointerdown');
    tick(0.95);
    expect(commands, '同一提交在途时再次确认不重发').toEqual(['purgeArchive']);
    boardState.store = {
      ...boardState.store,
      buckets: { ...boardState.store.buckets, archiveRecords: [], archiveCompleted: [] }
    };
    await act(async () => { resolvePurge({ buckets: { archiveRecords: [], archiveCompleted: [] } }); });
    await act(async () => {});
    tick(3);
    await act(async () => {});
    fresh.rerender();
    expect(fresh.cardIds()).toEqual([]);
  });

  test('归档箱清空后再次有新记录：重新进入不调用空挂载 destroy，记录正常显示', () => {
    const execute = () => Promise.resolve({ buckets: { archiveRecords: [], archiveCompleted: [] } });
    const empty = freshArchive({ execute, empty: true });
    expect(empty.cardIds()).toEqual([]);
    empty.unmount();

    let restored;
    expect(() => {
      restored = freshArchive({ execute, inactiveId: 'after-empty' });
    }, '空箱遗留 teardown 不得对 null 挂载调用 destroy').not.toThrow();
    expect(restored.cardIds().length, '重新进入仍渲染当前归档记录').toBe(2);
    expect(restored.purge(), '重新进入仍挂载整箱清理按钮').toBeTruthy();
  });

  test('分区浏览：两区标题与数据列表对应渲染，恢复入口在卡片动作区', () => {
    const fresh = freshArchive({ inactiveId: 'keep-a', historyId: 'keep-b' });
    const sections = [...fresh.container.querySelectorAll('section h3')].map(node => node.textContent);
    expect(sections).toEqual(['已停用 / 已归档', '历史已完成']);
    const lists = [...fresh.container.querySelectorAll('[data-list]')].map(list => list.dataset.list);
    expect(lists).toEqual(['inactive', 'history']);
    expect(fresh.container.querySelectorAll('[data-list="inactive"] [data-exp-card]').length).toBe(1);
    expect(fresh.container.querySelector('[data-list="history"] [data-card-id="keep-b"]')).toBeTruthy();
    expect(fresh.container.querySelector('[data-list="inactive"] [data-restore-record]')).toBeTruthy();
  });

  test('卸载释放句柄：视角句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    const fresh = freshArchive({ inactiveId: 'release-a', historyId: 'release-b' });
    fire(fresh.purge(), 'pointerdown');
    tick(0.3);
    fresh.unmount();
    tick(0.6);
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
