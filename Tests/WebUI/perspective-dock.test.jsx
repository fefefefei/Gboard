import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { TOKENS, engine } from '../../WebUI/modules/motion.js';
import { perspectiveDock } from '../../WebUI/modules/perspective-dock.js';
import { ui } from '../../WebUI/modules/state.js';
import { PerspectiveDock } from '../../WebUI/src/components/PerspectiveDock.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { dispatchPointer } from '../../WebUI/src/dev-preview/sliceStages.jsx';

// Seam 是 dock 公开接口（isExpanded/selectedKey/inspect）与页签节点的 aria/宽度投影。
// 几何常量沿用生产定义：TAB=40、GAP=4、N=3，--perspective-size=48 时展开宽 136、收起宽 48。

const COL_W = 48;
const EXP_W = 136;
const clickTab = (el, index) => el.querySelectorAll('[role="tab"]')[index]
  .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

let page = null;
const mountDock = async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const switched = [];
  await act(() => {
    root.render(<PerspectiveDock switchWindowView={key => { switched.push(key); }} />);
  });
  page = {
    container,
    switched,
    el: () => container.querySelector('#viewDock'),
    width: () => Number.parseFloat(page.el().style.width),
    // 生产帧泵每帧驱动 frameRender；测试用可控时钟推进后手动驱动一次
    settle: seconds => act(() => {
      engine.advance(seconds);
      perspectiveDock.frameRender();
    }),
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

beforeEach(() => {
  act(() => {
    engine.setDebugClock({ paused: true, timeScale: 1 });
    document.documentElement.style.setProperty('--perspective-size', `${COL_W}px`);
    ui.view = 'overview';
  });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Perspective Dock 切片', () => {
  test('骨架接管：三个视角页签带 role=tab 与语义标签，初始收起宽度为目标宽', async () => {
    const baseline = engineCounts(engine);
    await mountDock();
    const tabs = [...page.el().querySelectorAll('[role="tab"]')];
    expect(tabs.map(tab => tab.getAttribute('aria-label'))).toEqual(['今日', '计划', '归档']);
    expect(page.el().querySelector('[role="tablist"]')).toBeTruthy();
    expect(page.el().querySelector('#viewInd')).toBeTruthy();
    page.settle(0);
    expect(page.width()).toBe(COL_W);
    expect(perspectiveDock.isExpanded()).toBe(false);
    expect(perspectiveDock.selectedKey()).toBe('overview');
    page.unmount();
    expect(engineCounts(engine)).toEqual(baseline);
  });

  test('点击展开、再点收起：宽度目标立即更新并稳定收敛，运动连续', async () => {
    await await mountDock();
    clickTab(page.el(), 0);
    expect(perspectiveDock.isExpanded()).toBe(true);
    expect(perspectiveDock.inspect().W.t).toBe(EXP_W);
    page.settle(2);
    expect(page.width()).toBe(EXP_W);
    expect(perspectiveDock.inspect().W.active).toBe(false);

    clickTab(page.el(), 0);
    expect(perspectiveDock.isExpanded()).toBe(false);
    expect(perspectiveDock.inspect().W.t).toBe(COL_W);
    page.settle(2);
    expect(page.width()).toBe(COL_W);
  });

  test('展开态选择视角：switchWindowView 收到目标视角，aria-selected 立即换目标', async () => {
    await await mountDock();
    clickTab(page.el(), 0);
    clickTab(page.el(), 1);
    expect(perspectiveDock.selectedKey()).toBe('plans');
    expect(page.switched).toEqual(['plans']);
    const selected = [...page.el().querySelectorAll('[role="tab"]')].map(tab => tab.getAttribute('aria-selected'));
    expect(selected).toEqual(['false', 'true', 'false']);
    page.settle(2);
    expect(page.width()).toBe(EXP_W);
  });

  test('展开后点击当前视角页签收起；空闲超时自动收起', async () => {
    await await mountDock();
    clickTab(page.el(), 0);
    clickTab(page.el(), 0);
    expect(perspectiveDock.isExpanded()).toBe(false);
    page.settle(2);
    expect(page.width()).toBe(COL_W);

    clickTab(page.el(), 0);
    act(() => { engine.advance(TOKENS.dockIdle + 0.2); });
    expect(perspectiveDock.isExpanded(), '空闲收起会话到期自动收拢').toBe(false);
  });

  test('收起态且视角不同步时点击页签：先切回页签视角并保持收起', async () => {
    await await mountDock();
    // selectKey 只换 dock 目标；宿主视角未跟随（ui.view 仍为 overview）时，点击页签先同步视角
    perspectiveDock.selectKey('plans', false);
    expect(perspectiveDock.isExpanded()).toBe(false);
    clickTab(page.el(), 1);
    expect(page.switched).toEqual(['plans', 'plans']);
    expect(perspectiveDock.isExpanded()).toBe(false);
    page.settle(2);
    expect(page.width()).toBe(COL_W);
  });

  test('卸载释放句柄：句柄计数回到基线', async () => {
    const baseline = engineCounts(engine);
    await mountDock();
    clickTab(page.el(), 0);
    dispatchPointer(page.el(), 'pointerdown');
    act(() => { engine.advance(0.1); });
    page.unmount();
    // idle 收起定时器随句柄释放已失效；推进过到期点验证其从引擎移除
    act(() => { engine.advance(TOKENS.dockIdle + 0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
