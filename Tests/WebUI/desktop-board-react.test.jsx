import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { client } from '../../WebUI/modules/environment.js';
import { boardState, ui, viewLayers, viewState } from '../../WebUI/modules/state.js';
import { connectDesktopBoardShell, connectViewHost, mountInitialViewLayer, renderCurrentView, renderViewMotion, switchWindowView } from '../../WebUI/modules/desktop-board.js';
import { DesktopBoard } from '../../WebUI/src/components/DesktopBoard.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { mountFocusCard } from '../../WebUI/modules/focus-card.js';

let page = null;
mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
const mount = (overdue = { count: 0, active: false, visible: false }, extra = {}) => {
  document.documentElement.style.setProperty('--perspective-size', '16px');
  const container = document.createElement('main');
  document.body.appendChild(container);
  const root = createRoot(container);
  const switched = [];
  const render = props => act(() => {
    root.render(<DesktopBoard
      overdue={props.overdue}
      activeView={props.activeView}
      onOverdue={props.onOverdue}
      onNew={props.onNew}
      onSettings={props.onSettings}
      switchWindowView={key => switched.push(key)}
    />);
  });
  render({ overdue, ...extra });
  page = {
    container,
    switched,
    render,
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Desktop Board React 外壳', () => {
  test('统一外壳承载视角坞、逾期入口、顶栏工具和视图挂载区', () => {
    const { container } = mount();
    expect(container.querySelector('[data-module="desktop-board"]')).toBeTruthy();
    expect(container.querySelector('[data-module="perspective-dock"]')).toBeTruthy();
    expect(container.querySelector('[data-module="overdue-trigger"]')).toBeTruthy();
    expect(container.querySelector('#btnToolNew')?.getAttribute('aria-label')).toBe('新建事件');
    expect(container.querySelector('#btnToolSettings')?.getAttribute('aria-label')).toBe('设置');
    expect(container.querySelector('#windowViewport')).toBeTruthy();
    expect(container.querySelectorAll('.window-resize')).toHaveLength(8);
  });

  test('逾期状态经 props 投影到生产 Overdue Trigger', () => {
    const { container, render } = mount();
    const button = container.querySelector('#btnOverdueToggle');
    const wrap = container.querySelector('#overdueTriggerWrap');
    render({ overdue: { count: 2, active: true, visible: true } });
    expect(wrap.classList.contains('hidden')).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.querySelector('.overdue-badge-num')?.textContent).toBe('2');
  });

  test('顶栏按钮经原生 click 激活并通过 props 投影当前视角', () => {
    const calls = [];
    const { container, render } = mount(undefined, {
      onNew: () => calls.push('new'),
      onSettings: () => calls.push('settings')
    });
    act(() => { container.querySelector('#btnToolNew').click(); });
    act(() => { container.querySelector('#btnToolSettings').click(); });
    expect(calls).toEqual(['new', 'settings']);
    render({ overdue: { count: 0, active: false, visible: false }, activeView: 'editor' });
    expect(container.querySelector('#btnToolNew')?.classList.contains('active-tool')).toBe(true);
    expect(container.querySelector('#btnToolSettings')?.classList.contains('active-tool')).toBe(false);
  });

  test('卸载释放：视角坞与顶栏按钮句柄回到基线', () => {
    const baseline = engineCounts(engine);
    mount();
    expect(engineCounts(engine).handles).toBeGreaterThan(baseline.handles);
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});

// —— 迁移自 stub-dom 套件 desktop-board.test.mjs 的公开交互覆盖 ——

describe('Desktop Board 视角层过渡', () => {
  const wireShell = () => {
    connectViewHost({ updateView() {}, removeView() {}, updateOverdue() {} });
    connectDesktopBoardShell(page.container.querySelector('#boardWindow'), page.container.querySelector('#windowViewport'));
  };
  const resetBoard = () => {
    for (const [, layer] of viewLayers) {
      layer.fade.release();
      layer.pane.remove();
    }
    viewLayers.clear();
    viewState.activePane = null;
    viewState.deferredView = null;
    viewState.pendingConfirmations = 0;
    ui.view = 'overview';
    ui.focusedId = null;
    ui.editorDraft = null;
    renderCurrentView();
    mountInitialViewLayer();
  };
  const settle = () => {
    act(() => { engine.advance(4); });
    renderViewMotion();
  };

  test('初始视角落位：首视角以静止层存在，重复落位幂等', () => {
    boardState.store = client.snapshot();
    mount();
    wireShell();
    resetBoard();
    expect(viewLayers.size).toBe(1);
    const layer = viewLayers.get('overview');
    expect(layer.fade.x).toBe(1);
    expect(layer.fade.active).toBe(false);
    expect(layer.pane.isConnected).toBe(true);
    mountInitialViewLayer();
    expect(viewLayers.size).toBe(1);
  });

  test('A → B：旧视角立即交出交互权，双视角重叠，退场完成后旧面板移除', () => {
    boardState.store = client.snapshot();
    mount();
    wireShell();
    resetBoard();
    const overviewPane = viewLayers.get('overview').pane;
    switchWindowView('plans');
    expect(ui.view).toBe('plans');
    expect(overviewPane.inert).toBe(true);
    expect(viewLayers.get('plans').pane.inert).toBe(false);
    expect(overviewPane.isConnected).toBe(true);
    expect(viewLayers.size).toBe(2);

    const outgoingFade = viewLayers.get('overview').fade;
    settle();
    expect(overviewPane.isConnected).toBe(false);
    expect(outgoingFade.released).toBe(true);
    expect(viewLayers.size).toBe(1);
    expect(viewLayers.get('plans').fade.x).toBe(1);
    expect(viewLayers.get('plans').pane.style.opacity).toBe('1');
  });

  test('B → A 途中返回：同一面板从当前状态反向，过时移除回调失效', () => {
    boardState.store = client.snapshot();
    mount();
    wireShell();
    resetBoard();
    const overviewLayer = viewLayers.get('overview');
    switchWindowView('plans');
    act(() => { engine.advance(0.06); });
    const x0 = overviewLayer.fade.x;
    const v0 = overviewLayer.fade.v;
    expect(v0).not.toBe(0);

    switchWindowView('overview');
    expect(overviewLayer.fade.x).toBe(x0);
    expect(overviewLayer.fade.v).toBe(v0);
    expect(viewLayers.get('overview')?.pane).toBe(overviewLayer.pane);
    expect(overviewLayer.pane.inert).toBe(false);
    settle();
    expect(overviewLayer.pane.isConnected).toBe(true);
    expect(viewLayers.get('overview').fade.x).toBe(1);
    expect(viewLayers.size).toBe(1);
  });

  test('A→B→C→A 连续打断回到 A；A→B→B 重复目标不重启不建重复层', () => {
    boardState.store = client.snapshot();
    mount();
    wireShell();
    resetBoard();
    const overviewLayer = viewLayers.get('overview');
    switchWindowView('plans');
    act(() => { engine.advance(0.04); });
    switchWindowView('archive');
    act(() => { engine.advance(0.04); });
    switchWindowView('overview');
    settle();
    expect(ui.view).toBe('overview');
    expect(viewLayers.get('overview')?.pane).toBe(overviewLayer.pane);
    expect(overviewLayer.fade.x).toBe(1);
    expect(overviewLayer.pane.isConnected).toBe(true);
    expect(viewLayers.size).toBe(1);

    switchWindowView('plans');
    act(() => { engine.advance(0.05); });
    const layer = viewLayers.get('plans');
    const fade = { x: layer.fade.x, v: layer.fade.v, t: layer.fade.t };
    switchWindowView('plans');
    expect(viewLayers.get('plans')).toBe(layer);
    expect(layer.fade.x).toBe(fade.x);
    expect(layer.fade.v).toBe(fade.v);
    expect(layer.fade.t).toBe(fade.t);
    expect(viewLayers.size).toBe(2);
  });

  test('减弱动态效果：切换保持连续与交互权移交，无过冲', () => {
    boardState.store = client.snapshot();
    mount();
    wireShell();
    act(() => { engine.setReduceMotion(true); });
    resetBoard();
    const overviewPane = viewLayers.get('overview').pane;
    switchWindowView('plans');
    expect(overviewPane.inert).toBe(true);
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      act(() => { engine.advance(0.05); });
      peak = Math.max(peak, viewLayers.get('plans').fade.x);
    }
    renderViewMotion();
    expect(peak).toBeLessThanOrEqual(1 + 1e-6);
    expect(viewLayers.get('plans').pane.style.opacity).toBe('1');
    expect(viewLayers.get('overview')).toBeUndefined();
    expect(overviewPane.isConnected).toBe(false);
  });

  test('编辑器进入与返回：返回后旧回调不把用户拉回编辑器', () => {
    boardState.store = client.snapshot();
    mount();
    wireShell();
    resetBoard();
    switchWindowView('editor');
    expect(ui.view).toBe('editor');
    switchWindowView('overview');
    settle();
    expect(ui.view).toBe('overview');
    expect(viewState.deferredView).toBeNull();
    expect(viewLayers.size).toBe(1);
    expect(viewLayers.get('overview').pane.isConnected).toBe(true);
  });

  test('确认反馈播放中切视角立即生效；切换不改用户设定的窗口外框', () => {
    boardState.store = client.snapshot();
    mount();
    wireShell();
    resetBoard();
    const frame = page.container.querySelector('#boardWindow');
    frame.style.width = '520px';
    frame.style.height = '380px';
    frame.style.translate = '24px 16px';
    switchWindowView('archive');
    switchWindowView('editor');
    switchWindowView('overview');
    settle();
    expect(frame.style.width).toBe('520px');
    expect(frame.style.height).toBe('380px');
    expect(frame.style.translate).toBe('24px 16px');

    viewState.confirmFeedbacks = 1;
    try {
      switchWindowView('plans');
      expect(ui.view).toBe('plans');
      expect(viewState.deferredView).toBeNull();
    } finally {
      viewState.confirmFeedbacks = 0;
    }
  });
});
