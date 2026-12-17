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
  test('骨架接管：三个视角页签带 role=tab 与语义标签，导航地标可达，初始收起宽度为目标宽', async () => {
    const baseline = engineCounts(engine);
    await mountDock();
    expect(page.el().tagName).toBe('NAV');
    expect(page.el().getAttribute('aria-label')).toBe('Perspective Dock');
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
    await mountDock();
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
    await mountDock();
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
    await mountDock();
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
    await mountDock();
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

// —— 迁移自 stub-dom 套件 perspective-dock.test.mjs 的公开交互覆盖 ——

describe('Perspective Dock 打断与幂等', () => {
  test('展开途中收起、收起途中重新呼出：同一句柄从当前状态反向，值与速度连续', async () => {
    await mountDock();
    const width = () => perspectiveDock.inspect().W;

    clickTab(page.el(), 0);
    page.settle(0.15);
    const x0 = width().x;
    const v0 = width().v;
    expect(v0).not.toBe(0);

    clickTab(page.el(), 0);
    expect(width().x).toBe(x0);
    expect(width().v).toBe(v0);
    expect(width().t).toBe(COL_W);
    page.settle(4);
    expect(width().x).toBe(COL_W);
    expect(width().active).toBe(false);

    clickTab(page.el(), 0);
    page.settle(2);
    clickTab(page.el(), 0);
    page.settle(0.12);
    const x1 = width().x;
    const v1 = width().v;
    expect(x1).not.toBe(COL_W);

    clickTab(page.el(), 0);
    expect(width().x).toBe(x1);
    expect(width().v).toBe(v1);
    page.settle(2);
    expect(width().x).toBe(EXP_W);
  });

  test('重复展开同状态与重复选择同目标：不重启运动、不重复冲量', async () => {
    await mountDock();
    clickTab(page.el(), 0);
    page.settle(0.1);
    const view = perspectiveDock.inspect();
    const w0 = { x: view.W.x, v: view.W.v };

    clickTab(page.el(), 0);
    clickTab(page.el(), 0);
    expect(view.W.x).toBe(w0.x);
    expect(view.W.v).toBe(w0.v);
    page.settle(2);
    expect(page.width()).toBe(EXP_W);

    clickTab(page.el(), 1);
    page.settle(0.06);
    const indicator = perspectiveDock.inspect().L;
    const l0 = { x: indicator.x, v: indicator.v };
    clickTab(page.el(), 1);
    expect(indicator.x).toBe(l0.x);
    expect(indicator.v).toBe(l0.v);
    page.settle(4);
    expect(indicator.x).toBe(indicator.t);
  });

  test('连续打断 A→B→C→A：最终回到 A，无排队回放', async () => {
    await mountDock();
    const homeL = perspectiveDock.inspect().L.t;
    // 页签点击会把宿主视角先同步回 dock 当前项；直接经公开 selectKey 驱动连续打断
    perspectiveDock.selectKey('plans');
    page.settle(0.05);
    perspectiveDock.selectKey('archive');
    page.settle(0.05);
    perspectiveDock.selectKey('overview');
    page.settle(4);
    expect(perspectiveDock.selectedKey()).toBe('overview');
    expect(page.switched).toEqual(['plans', 'archive', 'overview']);
    expect(perspectiveDock.inspect().L.x).toBe(homeL);
    expect(perspectiveDock.inspect().L.active).toBe(false);
  });

  test('收起状态下选择：滑轨目标移到当前视角图标，视角路由立即发生', async () => {
    await mountDock();
    perspectiveDock.selectKey('plans', false);
    expect(perspectiveDock.inspect().stripX.t).not.toBe(0);
    expect(page.switched).toEqual(['plans']);
    expect(perspectiveDock.isExpanded()).toBe(false);
  });

  test('空闲期限与用户操作竞争：重新选择重新计时，手动收起使旧期限失效', async () => {
    await mountDock();
    clickTab(page.el(), 0);
    act(() => { engine.advance(TOKENS.dockIdle - 0.1); });
    expect(perspectiveDock.isExpanded()).toBe(true);

    clickTab(page.el(), 1);
    act(() => { engine.advance(0.2); });
    expect(perspectiveDock.isExpanded(), '越过旧期限仍保持展开').toBe(true);
    act(() => { engine.advance(TOKENS.dockIdle); });
    expect(perspectiveDock.isExpanded(), '从最近一次操作起算的新期限生效').toBe(false);

    clickTab(page.el(), 0);
    page.settle(1);
    clickTab(page.el(), 0);
    page.settle(10);
    expect(perspectiveDock.isExpanded()).toBe(false);
    expect(page.width()).toBe(COL_W);
    expect(perspectiveDock.inspect().W.active).toBe(false);
  });

  test('减弱动态效果：展开无过冲且保持反向能力', async () => {
    await mountDock();
    act(() => { engine.setReduceMotion(true); });
    clickTab(page.el(), 0);
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      page.settle(0.05);
      peak = Math.max(peak, page.width());
    }
    expect(peak).toBeLessThanOrEqual(EXP_W);
    clickTab(page.el(), 0);
    page.settle(0.1);
    const view = perspectiveDock.inspect();
    const x0 = view.W.x;
    const v0 = view.W.v;
    clickTab(page.el(), 0);
    expect(view.W.x).toBe(x0);
    expect(view.W.v).toBe(v0);
    page.settle(2);
    expect(page.width()).toBe(EXP_W);
  });
});
