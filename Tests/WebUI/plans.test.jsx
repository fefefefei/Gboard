import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { connectRecordViews } from '../../WebUI/modules/record-view.js';
import { plansViewProps } from '../../WebUI/modules/plans.js';
import { client } from '../../WebUI/modules/environment.js';
import { connectNativeState, nativeCommand, applyNativeState } from '../../WebUI/modules/native-state.js';
import { boardState, nativeState, ui, viewState } from '../../WebUI/modules/state.js';
import { hasPendingExits } from '../../WebUI/modules/focus-gate.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { Plans } from '../../WebUI/src/components/Plans.jsx';
import { engineCounts } from './helpers/test-helpers.js';

// Plans 视角测试：Seam 为公开视图 props、分区 DOM 契约与写入链权威结果。

let rerenderPlans = () => {};
const opened = [];
const renderCurrentView = () => {
  const state = nativeState.deferredNativeState;
  if (state && !viewState.confirmFeedbacks && !nativeState.nativeMutationCount && !hasPendingExits()) {
    nativeState.deferredNativeState = null;
    applyNativeState(state);
    return;
  }
  rerenderPlans();
};

connectRecordViews({
  renderCurrentView,
  switchWindowView() {},
  openUnifiedEditor: args => { opened.push(args); }
});
connectNativeState({
  boardWindow: {},
  perspectiveDock: { selectedKey: () => 'plans' },
  renderCurrentView,
  switchWindowView() {},
  updateTopBarUI() {},
  renderInspectorOnly() {},
  setTheme() {},
  setReducedMotion() {},
  stopHotkeyRecording() {}
});

let page = null;
const freshPlans = ({ rules = [], future = [] } = {}) => {
  boardState.store = {
    tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
    events: [...future],
    rules,
    prefs: { theme: 'system' },
    buckets: {
      archiveRecords: [], archiveCompleted: [], overdue: [],
      overviewPending: [], overviewCompleted: [], plansRules: rules, plansEvents: future
    }
  };
  ui.view = 'plans';
  ui.focusedId = null;
  viewState.confirmFeedbacks = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  viewState.activePane = container;
  const root = createRoot(container);
  const renderNow = () => flushSync(() => root.render(<Plans {...plansViewProps()} />));
  rerenderPlans = renderNow;
  act(renderNow);
  page = {
    container,
    rerender: () => act(renderNow),
    unmount: () => {
      viewState.activePane = document.createElement('div');
      rerenderPlans = () => {};
      act(() => { root.unmount(); disposeViewEffects(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const cardOf = (container, cardId) => container.querySelector(`[data-card-id="${cardId}"]`);
const clickHead = (container, cardId) => act(() => {
  cardOf(container, cardId).querySelector('.ex-head')
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
});

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Plans 视角', () => {
  test('展示活跃循环计划与未来单次事项，停用与编辑入口就位', () => {
    freshPlans({
      rules: [{ id: 'r1', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'default' }],
      future: [{ id: 'f1', title: '预约牙科复查', scheduledAt: '2026-12-25T10:00:00', status: 'open', tagId: 'default' }]
    });
    expect(page.container.querySelector('[data-module="plans"]')).toBeTruthy();
    const sections = [...page.container.querySelectorAll('.record-section h3')].map(node => node.textContent);
    expect(sections).toEqual(['循环计划', '未来事项']);
    expect(page.container.querySelector('[data-list="rules"] [data-card-id="rule:r1"]')).toBeTruthy();
    expect(page.container.querySelector('[data-list="future"] [data-card-id="f1"]')).toBeTruthy();
    expect(page.container.querySelector('[data-list="rules"] [data-hold-archive] button')?.getAttribute('aria-label')).toBe('停用循环计划');
    expect(page.container.querySelector('[data-list="future"] [data-hold-archive] button')?.getAttribute('aria-label')).toBe('归档');
    expect(page.container.querySelectorAll('[data-edit-event]').length).toBe(2);
  });

  test('空分区不渲染区块元素，与旧模板一致', () => {
    freshPlans({
      rules: [{ id: 'r1', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'default' }]
    });
    expect([...page.container.querySelectorAll('.record-section h3')].map(node => node.textContent)).toEqual(['循环计划']);
    expect(page.container.querySelector('[data-list="future"]')).toBe(null);
  });

  test('聚焦契约由 Focus Card 承载：点击卡头聚焦、同栏退居后景，跨分区焦点互斥', () => {
    freshPlans({
      rules: [
        { id: 'r1', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'default' },
        { id: 'r2', title: '每周复盘', schedule: { kind: 'weekly', weekdays: [1], time: '20:00' }, status: 'active', tagId: 'default' }
      ],
      future: [{ id: 'f1', title: '预约牙科复查', scheduledAt: '2026-12-25T10:00:00', status: 'open', tagId: 'default' }]
    });
    clickHead(page.container, 'rule:r1');
    expect(page.container.querySelector('[data-list="rules"]').dataset.focusedId).toBe('rule:r1');
    expect(cardOf(page.container, 'rule:r1').dataset.expExpanded).toBe('true');
    expect(cardOf(page.container, 'rule:r2').dataset.expRecessed).toBe('true');
    expect(cardOf(page.container, 'f1').dataset.expRecessed, '其他分区不因本区聚焦退居后景').toBe('false');

    clickHead(page.container, 'f1');
    expect(page.container.querySelector('[data-list="future"]').dataset.focusedId).toBe('f1');
    expect(cardOf(page.container, 'f1').dataset.expExpanded).toBe('true');
    expect(cardOf(page.container, 'rule:r1').dataset.expExpanded).toBe('false');
    expect(cardOf(page.container, 'rule:r1').dataset.expRecessed).toBe('false');
    act(() => { engine.advance(1); });
    expect(cardOf(page.container, 'rule:r2').dataset.expRecessed).toBe('false');
  });

  test('编辑入口打开统一编辑器并带正确身份', () => {
    freshPlans({
      rules: [{ id: 'r1', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'default' }]
    });
    const edit = cardOf(page.container, 'rule:r1').querySelector('[data-edit-event]');
    click(edit);
    expect(opened.at(-1)).toEqual({ ruleId: 'r1' });
  });

  test('卸载释放句柄：视角句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    freshPlans({
      rules: [{ id: 'r1', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'default' }],
      future: [{ id: 'f1', title: '预约牙科复查', scheduledAt: '2026-12-25T10:00:00', status: 'open', tagId: 'default' }]
    });
    clickHead(page.container, 'rule:r1');
    act(() => { engine.advance(0.2); });
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});

const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });

describe('Plans 停用提交', () => {
  test('停用循环计划：归档命令携带 kind rule，权威状态落到 archived，卡片退场后离场', async () => {
    await act(async () => { await nativeCommand('resetPreview'); });
    boardState.store = client.snapshot();
    freshPlans({ rules: boardState.store.buckets.plansRules });
    const button = page.container.querySelector('[data-list="rules"] [data-hold-archive] button');
    expect(button?.getAttribute('aria-label')).toBe('停用循环计划');
    const card = button.closest('[data-card-id]');
    const ruleId = card.dataset.cardId.slice('rule:'.length);
    act(() => { button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true })); });
    act(() => { engine.advance(0.9); });
    await act(async () => {});
    await act(async () => {});
    expect(client.snapshot().rules.find(rule => rule.id === ruleId).status, '整条 Rule 停用（kind rule 载荷）').toBe('archived');
    act(() => { engine.advance(0.3); });
    expect(cardOf(page.container, `rule:${ruleId}`)?.dataset.expExiting).toBe('true');
    act(() => { engine.advance(3); });
    await act(async () => {});
    expect(cardOf(page.container, `rule:${ruleId}`)).toBeNull();
    expect(hasPendingExits()).toBe(false);
  });
});
