import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { DesktopBoard } from '../../WebUI/src/components/DesktopBoard.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

let page = null;
const mount = (overdue = { count: 0, active: false, visible: false }) => {
  document.documentElement.style.setProperty('--perspective-size', '16px');
  const container = document.createElement('main');
  document.body.appendChild(container);
  const root = createRoot(container);
  const switched = [];
  const render = props => act(() => {
    root.render(<DesktopBoard
      overdue={props.overdue}
      switchWindowView={key => switched.push(key)}
    />);
  });
  render({ overdue });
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

  test('卸载释放：视角坞与顶栏按钮句柄回到基线', () => {
    const baseline = engineCounts(engine);
    mount();
    expect(engineCounts(engine).handles).toBeGreaterThan(baseline.handles);
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
