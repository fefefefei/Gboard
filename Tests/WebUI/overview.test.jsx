import { act } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { focusDeck, mountFocusCard } from '../../WebUI/modules/focus-card.js';
import { connectOverview, overviewViewProps } from '../../WebUI/modules/overview.js';
import { connectNativeState, nativeCommand, applyNativeState } from '../../WebUI/modules/native-state.js';
import { client } from '../../WebUI/modules/environment.js';
import { boardState, nativeState, ui, viewState } from '../../WebUI/modules/state.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { Overview } from '../../WebUI/src/components/Overview.jsx';

// Overview 视角测试：Seam 为 renderOverview 公开接口与双栏 DOM。观察双栏互补、聚焦
// 连续性、打卡/归档/恢复经写入契约与真实预览适配器（内存后端）往返、刷新身份连续、
// 换栏编排与句柄卸载释放。不 mock 仓库内部协作者；权威数据以 client.snapshot() 为准。

let rerenderOverview = () => {};
mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview: () => rerenderOverview() });

// 与生产 app.js 帧闸门同序：未决状态同步在闸门清空后先应用权威快照，再回落到重渲染
const productionFrameRender = () => {
  const state = nativeState.deferredNativeState;
  if (state && !viewState.confirmFeedbacks && !nativeState.nativeMutationCount && !focusDeck.hasPendingExits()) {
    nativeState.deferredNativeState = null;
    applyNativeState(state);
    return;
  }
  rerenderOverview();
};

connectOverview({ renderCurrentView: productionFrameRender, openUnifiedEditor() {} });
connectNativeState({
  boardWindow: document.createElement('div'),
  focusDeck,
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
      // 面板不再是活跃面板，并卸载生产 React 树与视角运动。
      viewState.activePane = document.createElement('div');
      rerenderOverview = () => {};
      act(() => { root.unmount(); disposeViewEffects(); focusDeck.reset(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const readCard = (container, id) => {
  const el = container.querySelector(`[data-exp-card][data-card-id="${id}"]`);
  if (!el) return null;
  const transform = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*[-\d.]+px\)\s*scale\(([-\d.]+)\)/.exec(el.style.transform);
  const more = el.querySelector('[data-card-actions]');
  return {
    y: transform ? Number(transform[2]) : NaN,
    s: transform ? Number(transform[3]) : NaN,
    o: Number(el.style.opacity),
    actions: Number(more.style.opacity || 0),
    expanded: el.dataset.expExpanded === 'true',
    recessed: el.dataset.expRecessed === 'true',
    inert: Boolean(el.inert)
  };
};

// 出向捕获层内的克隆卡不计入活列表
const detailIds = container => [...container.querySelectorAll('[data-list="overview-detail"] [data-exp-card]')]
  .filter(el => !el.closest('.column-fall-layer'))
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
    expect([...rail.querySelectorAll('.rail-card')].map(card => card.dataset.cardId)).toEqual(['e8', 'e0', 'e9']);
    expect(page.container.querySelector('[data-module="tag-rail"]')?.getAttribute('aria-label')).toBe('今日已完成');
    expect(detailIds(page.container)).toEqual(['e1', 'e3', 'e4', 'e7b', 'e7', 'e6b', 'e6', 'event-r4:2026-12-04']);
    expect(page.container.querySelectorAll('[data-card-divider]').length).toBe(2, '今日/随时 与 未来 层间各一条分隔线');
    expect(page.container.querySelector('[data-list="overview-detail"] [data-card-id="e1"] .card-title')?.textContent).toBe('早间服药');
    expect(page.container.querySelector('.subview-title')?.textContent).toBe('今日待办');
    // 徽章与打卡入口是生产切片：完成打卡（Hold-to-Complete）与归档（Hold-to-Archive）就位
    expect(page.container.querySelector('[data-card-id="e1"] [data-hold-complete] button')?.getAttribute('aria-label')).toBe('完成打卡');
    expect(page.container.querySelector('[data-card-id="e1"] [data-hold-archive] button')?.getAttribute('aria-label')).toBe('跳过这一次');
  });

  test('聚焦连续：点击卡头原位上浮、同栏退居后景，跨卡直切瞬间值连续', async () => {
    await freshOverview();
    act(() => {
      page.container.querySelector('[data-card-id="e1"] .ex-head')
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(ui.focusedId).toBe('e1');
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('e1');
    advance(FRAME * 4);
    const before = { e1: readCard(page.container, 'e1'), e4: readCard(page.container, 'e4') };
    expect(before.e1.s).toBeGreaterThan(1);
    expect(before.e4.recessed).toBe(true);
    expect(before.e4.o).toBeLessThan(1);

    act(() => {
      page.container.querySelector('[data-card-id="e4"] .ex-head')
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    const after = { e1: readCard(page.container, 'e1'), e4: readCard(page.container, 'e4') };
    expect(after.e1.y, '跨卡直切瞬间位置连续').toBe(before.e1.y);
    expect(after.e4.y, '跨卡直切瞬间位置连续').toBe(before.e4.y);
    advance(1);
    expect(readCard(page.container, 'e4').expanded).toBe(true);
    expect(readCard(page.container, 'e1').recessed).toBe(true);
  });

  test('点击空白收起聚焦：ui.focusedId 与卡面同步塌下', async () => {
    await freshOverview();
    act(() => {
      page.container.querySelector('[data-card-id="e1"] .ex-head')
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    advance(0.4);
    act(() => { document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    expect(ui.focusedId).toBe(null);
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('');
    advance(1);
    expect(readCard(page.container, 'e1').s).toBe(1);
  });

  test('打卡：阈值确认经写入契约提交到预览适配器，反馈窗口后补位退场，状态同步后卡片离场', async () => {
    await freshOverview();
    const button = page.container.querySelector('[data-card-id="e1"] [data-hold-complete] button');
    expect(button?.getAttribute('aria-label')).toBe('完成打卡');
    fire(button, 'pointerdown');
    advance(0.4);
    expect(authorityEvent('e1').completedAt, '阈值前不得提交').toBeUndefined();
    advance(0.5);
    await act(async () => {});
    await act(async () => {});
    expect(authorityEvent('e1').completedAt, '达到阈值立即提交（写入契约）').toBeTruthy();
    expect(viewState.confirmFeedbacks).toBe(1, '确认反馈入账');
    expect(ui.lastAction).toBe('completeEvent:e1');

    advance(0.6);
    const during = readCard(page.container, 'e1');
    expect(during).not.toBeNull();
    expect(during.inert, '退场卡立即移交交互权').toBe(true);
    advance(3);
    expect(readCard(page.container, 'e1')).toBe(null, '退场稳定并收口后卡片离场，兄弟卡补位');
    expect(viewState.confirmFeedbacks).toBe(0, '提交与退场都完成后反馈计数归零');
    expect(detailIds(page.container)).toEqual(['e3', 'e4', 'e7b', 'e7', 'e6b', 'e6', 'event-r4:2026-12-04']);
  });

  test('恢复：点击即提交并立即补位退场，权威状态回到 open', async () => {
    await freshOverview({ activeCol: 'completed' });
    const button = page.container.querySelector('[data-card-id="e0"] [data-card-restore]');
    expect(button?.getAttribute('aria-label')).toBe('撤销完成');
    act(() => { button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    await act(async () => {});
    expect(viewState.confirmFeedbacks).toBe(1, '恢复反馈入账');
    advance(3);
    await act(async () => {});
    expect(authorityEvent('e0').status, '经预览适配器回到 open').toBe('open');
    productionFrameRender();
    expect(viewState.confirmFeedbacks).toBe(0, '提交与退场完成后计数归零');
  });

  test('刷新身份连续：同面板重渲染保留聚焦与位置；经写入契约新增的事件入列', async () => {
    await freshOverview();
    act(() => {
      page.container.querySelector('[data-card-id="e1"] .ex-head')
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    advance(1);
    const before = readCard(page.container, 'e1');
    // 新增事件走真实写入契约（saveEvent → 预览适配器 → 状态同步）
    await act(async () => {
      await nativeCommand('saveEvent', { event: { id: 'ev-new', kind: 'adhoc', title: '新增事项', tagId: 'default', status: 'open', createdAt: '2026-12-02T15:39:00' } });
    });
    boardState.store = client.snapshot();
    page.rerender();
    const after = readCard(page.container, 'e1');
    expect(after.y, '刷新瞬间位置连续').toBe(before.y);
    expect(page.container.querySelector('[data-focus-deck]').dataset.focusedId).toBe('e1', '聚焦跨刷新保留');
    expect(page.container.querySelector('[data-card-id="ev-new"]')).toBeTruthy();
    advance(2);
  });

  test('换栏编排：轨道点击双向切换，出向捕获层与徽章下落层就位，返回层反向不截断', async () => {
    await freshOverview();
    const pane = page.container.querySelector('[data-module="tag-rail"]');
    act(() => { pane.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    expect(ui.activeCol).toBe('completed', '换栏立即改目标');
    expect(page.container.querySelector('.subview-title')?.textContent).toBe('今日已完成');
    expect(detailIds(page.container)).toEqual(['e8', 'e0', 'e9']);
    expect(page.container.querySelectorAll('.column-fall-layer').length).toBe(4, '详情出向层 + 三枚徽章下落层');
    advance(0.12);
    expect(page.container.querySelectorAll('.overview-detail .column-fall-layer').length).toBe(1, '徽章下落层先于淡变稳定移除，详情出向层在途');
    advance(1);
    expect(page.container.querySelectorAll('.overview-detail .column-fall-layer').length).toBe(0, '出向捕获层稳定后移除');
    // 再切回：返回层复用原句柄反向
    act(() => { pane.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    expect(ui.activeCol).toBe('pending');
    advance(2);
    expect(page.container.querySelectorAll('.column-fall-layer').length).toBe(0, '全部捕获层稳定后移除');
    expect(detailIds(page.container)).toEqual(['e1', 'e3', 'e4', 'e7b', 'e7', 'e6b', 'e6', 'event-r4:2026-12-04']);
  });

  test('A 提交中可确认无关的 B：两张卡各自提交、各自退场', async () => {
    await freshOverview();
    fire(page.container.querySelector('[data-card-id="e1"] [data-hold-complete] button'), 'pointerdown');
    advance(0.9);
    await act(async () => {});
    expect(authorityEvent('e1').completedAt).toBeTruthy();

    // e1 反馈窗口未走完时确认 e3：两条提交互不阻塞
    fire(page.container.querySelector('[data-card-id="e3"] [data-hold-complete] button'), 'pointerdown');
    advance(0.9);
    await act(async () => {});
    await act(async () => {});
    expect(authorityEvent('e3').completedAt, '无关卡的提交不受 e1 提交影响').toBeTruthy();
    advance(4);
    expect(readCard(page.container, 'e1')).toBeNull();
    expect(readCard(page.container, 'e3')).toBeNull();
    expect(viewState.confirmFeedbacks).toBe(0);
  });

  test('退场未收口时帧闸门延迟重建：退场接续不复活；收口后按权威数据离场', async () => {
    await freshOverview();
    fire(page.container.querySelector('[data-card-id="e1"] [data-hold-complete] button'), 'pointerdown');
    advance(0.9);
    await act(async () => {});
    advance(0.6);
    // 生产帧闸门（app.js 同序）：有未决退场时不重建面板，退场接续且卡不可交互
    expect(focusDeck.hasPendingExits()).toBe(true);
    productionFrameRender();
    const during = readCard(page.container, 'e1');
    expect(during, '退场在途的面板不被重建').not.toBeNull();
    expect(during.inert).toBe(true);
    advance(3);
    expect(readCard(page.container, 'e1')).toBeNull();
    // 闸门清空后应用权威快照：已完成的 e1 不再回到待办列表
    productionFrameRender();
    advance(0.4);
    expect(readCard(page.container, 'e1')).toBeNull();
    expect(detailIds(page.container)).not.toContain('e1');
    expect(viewState.confirmFeedbacks).toBe(0);
  });

  test('卸载释放句柄：视角句柄计数回到基线', async () => {
    // 前置用例若遗留句柄会污染基线：以干净面板重建基线
    await freshOverview();
    page.unmount();
    advance(0.4);
    const baseline = engineCounts(engine);
    await freshOverview();
    act(() => {
      page.container.querySelector('[data-card-id="e1"] .ex-head')
        .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    advance(0.2);
    const pane = page.container.querySelector('[data-module="tag-rail"]');
    act(() => { pane.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    advance(0.3);
    page.unmount();
    advance(0.4);
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
