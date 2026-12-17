import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { connectOverview, overviewViewProps } from '../../WebUI/modules/overview.js';
import { connectNativeState, nativeCommand, applyNativeState } from '../../WebUI/modules/native-state.js';
import { client } from '../../WebUI/modules/environment.js';
import { boardState, nativeState, ui, viewState } from '../../WebUI/modules/state.js';
import { hasPendingExits } from '../../WebUI/modules/focus-gate.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { Overview } from '../../WebUI/src/components/Overview.jsx';
import { engineCounts } from './helpers/test-helpers.js';

// Overview 视角测试：Seam 为公开视图 props、双栏 DOM 契约与权威快照/写入链结果。

let rerenderOverview = () => {};
const productionFrameRender = () => {
  const state = nativeState.deferredNativeState;
  if (state && !viewState.confirmFeedbacks && !nativeState.nativeMutationCount && !hasPendingExits()) {
    nativeState.deferredNativeState = null;
    applyNativeState(state);
    return;
  }
  rerenderOverview();
};

connectOverview({ renderCurrentView: productionFrameRender, openUnifiedEditor() {} });
connectNativeState({
  boardWindow: document.createElement('div'),
  perspectiveDock: { selectedKey: () => 'overview' },
  renderCurrentView: productionFrameRender,
  switchWindowView() {},
  updateTopBarUI() {},
  renderInspectorOnly() {},
  setTheme() {},
  setReducedMotion() {},
  stopHotkeyRecording() {}
});

const authority = () => client.snapshot();
const authorityEvent = id => authority().events.find(event => event.id === id);

const FRAME = 1 / 60;
const advance = seconds => act(() => { engine.advance(seconds); });
const fire = (el, type) => el?.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true, cancelable: true }));
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });

let page = null;
const freshOverview = async ({ activeCol = 'pending' } = {}) => {
  await act(async () => { await nativeCommand('resetPreview'); });
  boardState.store = client.snapshot();
  ui.activeCol = activeCol;
  ui.focusedId = null;
  viewState.confirmFeedbacks = 0;
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const renderNow = () => flushSync(() => root.render(<Overview {...overviewViewProps()} />));
  const render = () => act(renderNow);
  rerenderOverview = renderNow;
  viewState.activePane = container;
  ui.view = 'overview';
  renderNow();
  page = {
    container,
    rerender: render,
    unmount: () => {
      viewState.activePane = document.createElement('div');
      rerenderOverview = () => {};
      act(() => { root.unmount(); disposeViewEffects(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const cardOf = (container, id) => container.querySelector(`[data-exp-card][data-card-id="${id}"]`);
const focusedOf = container => container.querySelector('[data-focus-deck]')?.dataset.focusedId;
const detailIds = container => [...container.querySelectorAll('[data-list="overview-detail"] [data-exp-card]')]
  .filter(el => !el.closest('[data-fall-layer]'))
  .map(card => card.dataset.cardId);

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Overview 视角', () => {
  test('双栏互补渲染：左栏徽章轨为互补列，右栏分层（今日/随时/未来带分隔线）', async () => {
    await freshOverview();
    expect(page.container.querySelector('[data-module="overview"]')).toBeTruthy();
    const rail = page.container.querySelector('[data-list="overview-rail"]');
    expect(rail.dataset.railKey).toBe('completed');
    expect([...rail.querySelectorAll('[data-card-id]')].map(card => card.dataset.cardId)).toEqual(['e8', 'e0', 'e9']);
    expect(page.container.querySelector('[data-module="tag-rail"]')?.getAttribute('aria-label')).toBe('今日已完成');
    expect(detailIds(page.container)).toEqual(['e1', 'e3', 'e4', 'e7b', 'e7', 'e6b', 'e6', 'event-r4:2026-12-04']);
    expect(page.container.querySelectorAll('[data-card-divider]').length).toBe(2, '今日/随时 与 未来 层间各一条分隔线');
    expect(page.container.querySelector('[data-list="overview-detail"] [data-card-id="e1"] [data-card-head]')?.textContent).toContain('早间服药');
    expect(page.container.querySelector('[data-view-title]')?.textContent).toBe('今日待办');
    expect(page.container.querySelector('[data-card-id="e1"] [data-hold-complete] button')?.getAttribute('aria-label')).toBe('完成打卡');
    expect(page.container.querySelector('[data-card-id="e1"] [data-hold-archive] button')?.getAttribute('aria-label')).toBe('跳过这一次');
  });

  test('聚焦与跨卡直切：卡头切换唯一展开卡、同栏退居后景，卡片节点保持同一身份', async () => {
    await freshOverview();
    const cardOne = cardOf(page.container, 'e1');
    const cardFour = cardOf(page.container, 'e4');
    click(cardOne.querySelector('[data-card-head]'));
    expect(focusedOf(page.container)).toBe('e1');
    advance(FRAME * 4);
    expect(cardOne.dataset.expExpanded).toBe('true');
    expect(cardFour.dataset.expRecessed).toBe('true');

    click(cardFour.querySelector('[data-card-head]'));
    expect(focusedOf(page.container)).toBe('e4');
    expect(cardOf(page.container, 'e4')).toBe(cardFour);
    expect(cardOf(page.container, 'e1')).toBe(cardOne);
    advance(1);
    expect(cardFour.dataset.expExpanded).toBe('true');
    expect(cardOne.dataset.expRecessed).toBe('true');
    expect(page.container.querySelectorAll('[data-exp-card][data-exp-expanded="true"]').length).toBe(1);
  });

  test('点击空白收起聚焦：聚焦标记与卡面同步收起', async () => {
    await freshOverview();
    const cardOne = cardOf(page.container, 'e1');
    click(cardOne.querySelector('[data-card-head]'));
    advance(0.4);
    expect(cardOne.dataset.expExpanded).toBe('true');
    act(() => { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    expect(focusedOf(page.container)).toBe('');
    expect(cardOne.dataset.expExpanded).toBe('false');
    advance(1);
    expect(cardOne.dataset.expRecessed).toBe('false');
  });

  test('打卡：阈值确认经写入契约提交，反馈窗口后补位退场，状态同步后卡片离场', async () => {
    await freshOverview();
    const button = cardOf(page.container, 'e1').querySelector('[data-hold-complete] button');
    expect(button?.getAttribute('aria-label')).toBe('完成打卡');
    fire(button, 'pointerdown');
    advance(0.4);
    expect(authorityEvent('e1').completedAt, '阈值前不得提交').toBeUndefined();
    advance(0.5);
    await act(async () => {});
    await act(async () => {});
    expect(authorityEvent('e1').completedAt, '达到阈值立即提交（写入契约）').toBeTruthy();

    advance(0.6);
    const during = cardOf(page.container, 'e1');
    expect(during).not.toBeNull();
    expect(during.dataset.expExiting).toBe('true');
    expect(during.inert, '退场卡立即移交交互权').toBe(true);
    advance(3);
    await act(async () => {});
    expect(cardOf(page.container, 'e1')).toBe(null, '退场稳定并收口后卡片离场');
    expect(detailIds(page.container)).toEqual(['e3', 'e4', 'e7b', 'e7', 'e6b', 'e6', 'event-r4:2026-12-04']);
  });

  test('恢复：点击即提交并立即补位退场，权威状态回到 open', async () => {
    await freshOverview({ activeCol: 'completed' });
    const button = cardOf(page.container, 'e0').querySelector('[data-card-restore]');
    expect(button?.getAttribute('aria-label')).toBe('撤销完成');
    click(button);
    expect(cardOf(page.container, 'e0').dataset.expExiting).toBe('true');
    await act(async () => {});
    advance(3);
    await act(async () => {});
    expect(authorityEvent('e0').status, '经预览适配器回到 open').toBe('open');
    productionFrameRender();
    expect(detailIds(page.container)).not.toContain('e0');
  });

  test('刷新身份连续：同面板重渲染保留聚焦与卡片节点；经写入契约新增的事件入列', async () => {
    await freshOverview();
    const cardOne = cardOf(page.container, 'e1');
    click(cardOne.querySelector('[data-card-head]'));
    advance(1);
    expect(focusedOf(page.container)).toBe('e1');
    await act(async () => {
      await nativeCommand('saveEvent', { event: { id: 'ev-new', kind: 'adhoc', title: '新增事项', tagId: 'default', status: 'open', createdAt: '2026-12-02T15:39:00' } });
    });
    boardState.store = client.snapshot();
    page.rerender();
    expect(cardOf(page.container, 'e1')).toBe(cardOne, '刷新不重建聚焦卡节点');
    expect(focusedOf(page.container)).toBe('e1', '聚焦跨刷新保留');
    expect(cardOf(page.container, 'ev-new')).toBeTruthy();
    advance(2);
  });

  test('换栏编排：轨道点击双向切换，出向捕获层与徽章下落层就位并随完成移除', async () => {
    await freshOverview();
    const pane = page.container.querySelector('[data-module="tag-rail"]');
    click(pane);
    expect(page.container.querySelector('[data-view-title]')?.textContent).toBe('今日已完成');
    expect(detailIds(page.container)).toEqual(['e8', 'e0', 'e9']);
    expect(page.container.querySelectorAll('[data-fall-layer]').length).toBe(4, '详情出向层 + 三枚徽章下落层');
    advance(0.12);
    expect(page.container.querySelectorAll('[data-fall-layer="detail"]').length).toBe(1, '徽章下落层先于淡变稳定移除，详情出向层在途');
    advance(1);
    expect(page.container.querySelectorAll('[data-fall-layer="detail"]').length).toBe(0, '出向捕获层稳定后移除');
    click(pane);
    advance(2);
    expect(page.container.querySelectorAll('[data-fall-layer]').length).toBe(0, '全部捕获层稳定后移除');
    expect(detailIds(page.container)).toEqual(['e1', 'e3', 'e4', 'e7b', 'e7', 'e6b', 'e6', 'event-r4:2026-12-04']);
  });

  test('A 提交中可确认无关的 B：两张卡各自提交、各自退场', async () => {
    await freshOverview();
    fire(cardOf(page.container, 'e1').querySelector('[data-hold-complete] button'), 'pointerdown');
    advance(0.9);
    await act(async () => {});
    expect(authorityEvent('e1').completedAt).toBeTruthy();

    fire(cardOf(page.container, 'e3').querySelector('[data-hold-complete] button'), 'pointerdown');
    advance(0.9);
    await act(async () => {});
    await act(async () => {});
    expect(authorityEvent('e3').completedAt, '无关卡的提交不受 e1 提交影响').toBeTruthy();
    advance(4);
    await act(async () => {});
    expect(cardOf(page.container, 'e1')).toBeNull();
    expect(cardOf(page.container, 'e3')).toBeNull();
  });

  test('退场未收口时帧闸门延迟重建：退场接续不复活；收口后按权威数据离场', async () => {
    await freshOverview();
    fire(cardOf(page.container, 'e1').querySelector('[data-hold-complete] button'), 'pointerdown');
    advance(0.9);
    await act(async () => {});
    advance(0.6);
    expect(hasPendingExits(), '退场在途由公共闸门报告').toBe(true);
    productionFrameRender();
    const during = cardOf(page.container, 'e1');
    expect(during, '退场在途的面板不被重建').not.toBeNull();
    expect(during.inert).toBe(true);
    advance(3);
    await act(async () => {});
    productionFrameRender();
    expect(cardOf(page.container, 'e1')).toBeNull();
    expect(detailIds(page.container)).not.toContain('e1');
  });

  test('卸载释放句柄：视角句柄计数回到基线', async () => {
    await freshOverview();
    page.unmount();
    advance(0.4);
    const baseline = engineCounts(engine);
    await freshOverview();
    const cardOne = cardOf(page.container, 'e1');
    click(cardOne.querySelector('[data-card-head]'));
    advance(0.2);
    click(page.container.querySelector('[data-module="tag-rail"]'));
    advance(0.3);
    page.unmount();
    advance(0.4);
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
