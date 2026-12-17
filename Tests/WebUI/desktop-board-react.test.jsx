import { act, createRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { client } from '../../WebUI/modules/environment.js';
import { boardState } from '../../WebUI/modules/state.js';
import { connectDesktopBoardShell, connectViewHost, mountInitialViewLayer, renderCurrentView, switchWindowView, updateTopBarUI } from '../../WebUI/modules/desktop-board.js';
import { connectOverview } from '../../WebUI/modules/overview.js';
import { connectRecordViews } from '../../WebUI/modules/record-view.js';
import { connectEventEditor, openUnifiedEditor } from '../../WebUI/modules/event-editor.js';
import { connectNativeState } from '../../WebUI/modules/native-state.js';
import { DesktopBoard } from '../../WebUI/src/components/DesktopBoard.jsx';
import { App } from '../../WebUI/src/App.jsx';
import { engineCounts } from './helpers/test-helpers.js';

// Desktop Board React 外壳与视角层过渡：Seam 为公开 props、App 组合根与真实面板 DOM。

let page = null;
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

const advance = seconds => act(() => { engine.advance(seconds); });

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
  act(() => { engine.setReduceMotion(false); });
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
    expect(container.querySelectorAll('[data-x], [data-y]')).toHaveLength(8);
  });

  test('逾期状态经 props 投影到生产 Overdue Trigger', () => {
    const { container, render } = mount();
    const button = container.querySelector('#btnOverdueToggle');
    const wrap = container.querySelector('#overdueTriggerWrap');
    render({ overdue: { count: 2, active: true, visible: true } });
    expect(wrap.getAttribute('data-visible')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.querySelector('[data-overdue-count]')?.textContent).toBe('2');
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
    expect(container.querySelector('#btnToolNew')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('#btnToolSettings')?.getAttribute('aria-pressed')).toBe('false');
  });

  test('卸载释放：视角坞与顶栏按钮句柄回到基线', () => {
    const baseline = engineCounts(engine);
    mount();
    expect(engineCounts(engine).handles).toBeGreaterThan(baseline.handles);
    page.unmount();
    advance(0.2);
    expect(engineCounts(engine)).toEqual(baseline);
  });
});

describe('Desktop Board 视角层过渡与组合根', () => {
  test('视角切换保留旧内容至退场完成，支持折返、打断、减弱动态与编辑器往返', async () => {
    boardState.store = client.snapshot();
    const container = document.createElement('main');
    document.body.appendChild(container);
    const root = createRoot(container);
    const appRef = createRef();
    const openUnifiedEditorVia = args => openUnifiedEditor(args);
    let mounted = false;
    try {
      connectOverview({ renderCurrentView, openUnifiedEditor: openUnifiedEditorVia });
      connectRecordViews({ renderCurrentView, switchWindowView, openUnifiedEditor: openUnifiedEditorVia });
      connectEventEditor({ switchWindowView });
      connectNativeState({
        boardWindow: null,
        perspectiveDock: { selectedKey: () => 'overview' },
        renderCurrentView,
        switchWindowView,
        updateTopBarUI() {},
        renderInspectorOnly() {},
        setTheme() {},
        setReducedMotion() {},
        stopHotkeyRecording() {}
      });
      act(() => {
        flushSync(() => root.render(
          <App
            ref={appRef}
            switchWindowView={switchWindowView}
            actions={{ overdue() {}, newEvent() {}, settings() {} }}
          />
        ));
      });
      mounted = true;
      const boardWindow = container.querySelector('#boardWindow');
      const viewport = container.querySelector('#windowViewport');
      connectDesktopBoardShell(boardWindow, viewport);
      connectViewHost({
        updateView(key, pane, props) {
          flushSync(() => appRef.current?.updateView(key, pane, props));
        },
        removeView(key) {
          flushSync(() => appRef.current?.removeView(key));
        },
        updateOverdue(next) {
          flushSync(() => appRef.current?.updateTopBar({ overdue: next, view: 'overview' }));
        }
      });
      leadView();
      function leadView() {
        act(() => { renderCurrentView(); mountInitialViewLayer(); });
      }
      function panes() {
        return [...viewport.children];
      }

      let initialPane = viewport.firstElementChild;
      expect(initialPane?.querySelector('[data-module="overview"]')).toBeTruthy();

      const frame = boardWindow;
      frame.style.width = '520px';
      frame.style.height = '380px';
      frame.style.translate = '24px 16px';

      act(() => { switchWindowView('plans'); });
      expect(panes().length).toBe(2, '双视角交叉淡化重叠');
      expect(initialPane.inert).toBe(true);
      expect(initialPane.querySelector('[data-module="overview"]'), '退场旧视角保留内容').toBeTruthy();
      const plansPane = panes().find(pane => pane !== initialPane);
      expect(plansPane.inert).toBe(false);
      expect(plansPane.querySelector('[data-module="plans"]')).toBeTruthy();
      expect(frame.style.width).toBe('520px');
      expect(frame.style.height).toBe('380px');
      expect(frame.style.translate).toBe('24px 16px');

      advance(4);
      expect(panes().length).toBe(1);
      expect(panes()[0].querySelector('[data-module="plans"]')).toBeTruthy();

      // B → A 途中返回：A 复用原面板反向，旧计划层退场后移除
      act(() => { switchWindowView('overview'); });
      advance(0.06);
      const overviewPane = panes().find(pane => pane.querySelector('[data-module="overview"]'));
      expect(overviewPane?.inert).toBe(false);
      act(() => { switchWindowView('plans'); });
      advance(0.06);
      act(() => { switchWindowView('overview'); });
      advance(4);
      expect(panes().length).toBe(1);
      expect(panes()[0]).toBe(overviewPane, '折返复用同一面板');
      expect(panes()[0].inert).toBe(false);
      expect(panes()[0].querySelector('[data-module="overview"]')).toBeTruthy();

      // 连续打断 A→B→C→A 回到 A，无重复层
      act(() => { switchWindowView('plans'); });
      advance(0.04);
      act(() => { switchWindowView('archive'); });
      advance(0.04);
      act(() => { switchWindowView('overview'); });
      advance(4);
      expect(panes().length).toBe(1);
      expect(panes()[0]).toBe(overviewPane);

      // 编辑器进入与返回：返回后旧回调不拉回编辑器
      act(() => { openUnifiedEditorVia(); });
      expect(panes().some(pane => pane.querySelector('[data-module="event-editor"]'))).toBe(true);
      act(() => { switchWindowView('overview'); });
      advance(4);
      expect(panes().length).toBe(1);
      expect(panes()[0].querySelector('[data-module="overview"]')).toBeTruthy();
      expect(panes()[0].querySelector('[data-module="event-editor"]')).toBeNull();

      // 减弱动态效果：切换保持交互权移交并完成旧层移除
      act(() => { engine.setReduceMotion(true); });
      act(() => { switchWindowView('archive'); });
      const reducedOutgoing = panes().find(pane => pane !== panes()[panes().length - 1]);
      expect(reducedOutgoing?.inert).toBe(true);
      advance(4);
      expect(panes().length).toBe(1);
      expect(panes()[0].querySelector('[data-module="archive-box"]')).toBeTruthy();
      act(() => { engine.setReduceMotion(false); });

      // 确认反馈播放中切视角立即生效（不等待确认反馈窗口）
      act(() => { switchWindowView('overview'); });
      advance(4);
      boardState.store = client.snapshot();
      const hold = panes()[0].querySelector('[data-card-id="e1"] [data-hold-complete] button');
      expect(hold).toBeTruthy();
      act(() => {
        hold.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
        engine.advance(0.85);
      });
      await act(async () => {});
      act(() => { switchWindowView('plans'); });
      expect(panes().length).toBe(2, '确认反馈进行中切视角立即创建新视角');
      expect(panes().some(pane => pane.querySelector('[data-module="plans"]'))).toBe(true);
      advance(4);
      await act(async () => {});
      expect(frame.style.width).toBe('520px');
      // 编辑器打开排期卡后退场途中立即重开：新会话独立挂载，按钮与排期拨盘不残留旧监听或隐藏状态
      const baselineBeforeEditor = engineCounts(engine);
      act(() => { openUnifiedEditorVia(); });
      advance(4);
      const firstEditor = viewport.querySelector('[data-module="event-editor"]');
      expect(firstEditor).toBeTruthy();
      act(() => {
        firstEditor.querySelector('[data-schedule-card="due"]')?.click();
      });
      advance(2);
      expect(document.querySelectorAll('[data-module="number-dial"]')).toHaveLength(1);
      act(() => { switchWindowView('overview'); });
      advance(0.04);
      act(() => { openUnifiedEditorVia(); });
      advance(4);
      const reopenedEditor = viewport.querySelector('[data-module="event-editor"]');
      expect(reopenedEditor).toBeTruthy();
      expect(reopenedEditor).not.toBe(firstEditor);
      expect(reopenedEditor.style.getPropertyValue('--editor-content-opacity')).toBe('');
      expect(reopenedEditor.querySelector('#btnEditorSave')?.closest('[inert]')).toBeNull();
      act(() => {
        reopenedEditor.querySelector('[data-schedule-card="due"]')?.click();
      });
      advance(2);
      expect(document.querySelectorAll('[data-module="number-dial"]')).toHaveLength(1);
      expect(reopenedEditor.querySelector('#scheduleCard')?.hidden).toBe(false);
      act(() => { switchWindowView('plans'); });
      advance(4);
      expect(document.querySelectorAll('[data-module="number-dial"]')).toHaveLength(0);
      expect(engineCounts(engine)).toEqual(baselineBeforeEditor);
    } finally {
      if (mounted) {
        act(() => { root.unmount(); });
      }
      container.remove();
      page = null;
    }
  });
});
