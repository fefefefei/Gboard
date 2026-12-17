import { act, createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { App } from '../../WebUI/src/App.jsx';
import { mountFocusCard } from '../../WebUI/modules/focus-card.js';
import { engine } from '../../WebUI/modules/motion.js';

let page = null;
mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });

const mount = () => {
  document.documentElement.style.setProperty('--perspective-size', '16px');
  const container = document.createElement('section');
  document.body.appendChild(container);
  const root = createRoot(container);
  const ref = createRef();
  const switched = [];
  const pane = document.createElement('div');
  pane.className = 'view-pane';
  document.body.appendChild(pane);
  act(() => {
    root.render(<App
      ref={ref}
      actions={{ overdue() {}, newEvent() {}, settings() {} }}
      switchWindowView={key => switched.push(key)}
    />);
  });
  page = {
    ref,
    pane,
    switched,
    unmount: () => {
      act(() => root.unmount());
      pane.remove();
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

describe('App 组合根', () => {
  test('视角经同一个 React 根渲染到 desktop-board 提供的面板，替换与移除均不另建根', () => {
    const { ref, pane } = mount();
    act(() => {
      ref.current.updateView('plans', pane, {
        sections: [{
          key: 'rules',
          label: '循环计划',
          records: [{ id: 'r1', title: '每日拉伸', schedule: { kind: 'daily' }, status: 'active' }]
        }]
      });
    });
    expect(pane.querySelector('[data-module="plans"]')).toBeTruthy();
    expect(pane.querySelector('[data-card-id="rule:r1"]')).toBeTruthy();

    act(() => { ref.current.removeView('plans'); });
    expect(pane.querySelector('[data-module="plans"]')).toBeNull();
  });

  test('逾期入口由组合根状态投影，不依赖命令式按钮引用', () => {
    const { ref } = mount();
    act(() => {
      ref.current.updateTopBar({
        view: 'overdue',
        overdue: { count: 3, active: true, visible: true }
      });
    });
    const button = document.querySelector('#btnOverdueToggle');
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.querySelector('.overdue-badge-num')?.textContent).toBe('3');
  });
});
