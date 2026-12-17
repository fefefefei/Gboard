import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { focusDeck, mountFocusCard } from '../../WebUI/modules/focus-card.js';
import { mountPerspectiveDock } from '../../WebUI/modules/perspective-dock.js';
import { plansViewProps } from '../../WebUI/modules/plans.js';
import { client } from '../../WebUI/modules/environment.js';
import { nativeCommand } from '../../WebUI/modules/native-state.js';
import { boardState, viewState } from '../../WebUI/modules/state.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { Plans } from '../../WebUI/src/components/Plans.jsx';

// Plans 视角测试：Seam 为 renderPlans 公开接口与渲染出的分区骨架。观察循环计划与
// 未来事项的展示、停用与编辑入口的挂载、以及视角句柄的卸载释放。

mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
// 写入路径依赖原生态注入（生产装配入口）：与 tag-picker 套件同款无视觉替身
import { connectNativeState } from '../../WebUI/modules/native-state.js';
connectNativeState({
  boardWindow: {}, perspectiveDock: { selectedKey: () => 'plans' },
  focusDeck, remeasureTargets() {}, hasPendingExits: () => false,
  renderCurrentView() {}, switchWindowView() {}, updateTopBarUI() {}, renderInspectorOnly() {},
  setTheme() {}, setReducedMotion() {}, stopHotkeyRecording() {}
});
// 卡头点击路径会征询视角坞的展开态：按生产骨架装配一个最小坞（收起态），与 index.html 同构。
document.documentElement.style.setProperty('--perspective-size', '16px');
const dockSkeleton = document.createElement('div');
dockSkeleton.innerHTML = `
  <div id="viewDock" class="view-dock" data-module="perspective-dock" aria-label="Perspective Dock">
    <div id="viewDockBg" class="view-dock-bg"></div>
    <div id="viewDockMask" class="view-dock-mask">
      <div id="viewDockTrack" class="view-dock-track">
        <div id="viewBaseIcons" class="view-icons base" role="tablist"></div>
        <div id="viewInd" class="view-indicator"></div>
        <div id="viewTopIcons" class="view-icons top" aria-hidden="true"></div>
      </div>
    </div>
  </div>`;
document.body.appendChild(dockSkeleton);
mountPerspectiveDock({ switchWindowView() {} });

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
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<Plans {...plansViewProps()} />); });
  viewState.activePane = container;
  page = {
    container,
    unmount: () => {
      // 与 renderCurrentView 同序：先跑视图销毁队列再复位 focusDeck，句柄全部释放
      act(() => { root.unmount(); disposeViewEffects(); focusDeck.reset(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const clickHead = (container, cardId) => act(() => {
  container.querySelector(`[data-card-id="${cardId}"] .ex-head`)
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
    // 停用循环计划：Hold-to-Archive 手势按钮（生产 Hold Confirmation 经槽位挂载）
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

  test('卡片运动由生产 focusDeck 接管：点击卡头聚焦，同栏其余卡退居后景', () => {
    freshPlans({
      rules: [
        { id: 'r1', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'default' },
        { id: 'r2', title: '每周复盘', schedule: { kind: 'weekly', weekdays: [1], time: '20:00' }, status: 'active', tagId: 'default' }
      ]
    });
    act(() => { focusDeck.frameRender(); });
    clickHead(page.container, 'rule:r1');
    expect(page.container.querySelector('[data-card-id="rule:r1"]').classList.contains('expanded')).toBe(true);
    expect(page.container.querySelector('[data-card-id="rule:r2"]').classList.contains('recessed')).toBe(true);
    act(() => { engine.advance(1); focusDeck.frameRender(); });
    expect(focusDeck.inspect('rule:r1').s.t).toBe(1.018);
  });

  test('卸载释放句柄：视角句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    freshPlans({
      rules: [{ id: 'r1', title: '每日拉伸', schedule: { kind: 'daily', time: '07:30' }, status: 'active', tagId: 'default' }],
      future: [{ id: 'f1', title: '预约牙科复查', scheduledAt: '2026-12-25T10:00:00', status: 'open', tagId: 'default' }]
    });
    clickHead(page.container, 'rule:r1');
    act(() => { engine.advance(0.2); focusDeck.frameRender(); });
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});

describe('Plans 停用提交', () => {
  // —— 迁移自 stub-dom 套件 focus-card.test.mjs「Plans 停用整条 Rule」的公开交互覆盖 ——
  test('停用循环计划：归档命令携带 kind rule，权威状态落到 archived', async () => {
    await act(async () => { await nativeCommand('resetPreview'); });
    boardState.store = client.snapshot();
    act(() => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      viewState.activePane = container;
      const root = createRoot(container);
      root.render(<Plans {...plansViewProps()} />);
      page = {
        container,
        unmount: () => {
          act(() => { root.unmount(); disposeViewEffects(); focusDeck.reset(); });
          container.remove();
          page = null;
        }
      };
    });
    act(() => { focusDeck.frameRender(); });
    const button = page.container.querySelector('[data-list="rules"] [data-hold-archive] button');
    expect(button?.getAttribute('aria-label')).toBe('停用循环计划');
    const ruleId = button.closest('[data-card-id]').dataset.cardId.slice('rule:'.length);
    act(() => { button.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true })); });
    act(() => { engine.advance(0.9); });
    await act(async () => {});
    await act(async () => {});
    expect(client.snapshot().rules.find(rule => rule.id === ruleId).status, '整条 Rule 停用（kind rule 载荷）').toBe('archived');
    act(() => { engine.advance(3); focusDeck.frameRender(); });
    await act(async () => {});
    expect(viewState.confirmFeedbacks, '提交与退场都完成后反馈计数归零').toBe(0);
  });
});
