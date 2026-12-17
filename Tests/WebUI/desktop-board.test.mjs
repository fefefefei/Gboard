import test from 'node:test';
import assert from 'node:assert/strict';
import { installBrowserStubs, StubElement, StubResizeObserver } from './helpers/stub-dom.js';

// Desktop Board 视图层过渡行为测试：Seam 为 desktop-board 公开接口
// （switchWindowView/renderCurrentView/renderViewMotion/mountInitialViewLayer）、
// state.js 的 viewLayers 共享层表与 motion.js 的 engine.advance 可控时间。
// 断言只针对交互权移交、运动连续性、完成契约驱动的层清理与返回规则，
// 不断言像素、帧数或弹簧耗时。

// 浏览器边界替身必须先于任何 WebUI 模块导入安装。
const { docRoot } = installBrowserStubs();
globalThis.ResizeObserver = StubResizeObserver;
globalThis.matchMedia = query => ({ matches: false, addEventListener() {} });
// 桌面外壳骨架（index.html 的看板与顶栏）：desktop-board 在导入期与 updateTopBarUI 中按 id 装配
const boardShell = new StubElement('div');
boardShell.innerHTML = `
  <div id="boardWindow" class="board-window"></div>
  <div id="windowViewport" class="window-viewport"></div>
  <div id="overdueTriggerWrap" class="overdue-trigger-wrap"></div>
  <button type="button" id="btnOverdueToggle" aria-label="逾期"><span class="overdue-badge-num"></span></button>
  <button type="button" id="btnToolNew" aria-label="新建事件"></button>
  <button type="button" id="btnToolSettings" aria-label="设置"></button>`;
docRoot.appendChild(boardShell);

const board = await import('../../WebUI/modules/desktop-board.js');
const focusCard = await import('../../WebUI/modules/focus-card.js');
const { engine } = await import('../../WebUI/modules/motion.js');
const { nativeState, ui, viewLayers, viewState } = await import('../../WebUI/modules/state.js');

focusCard.mountFocusCard({ renderCurrentView() {}, switchWindowView() {}, openUnifiedEditor() {}, renderOverview() {} });
board.connectViewHost({
  updateView() {},
  removeView() {},
  updateOverdue({ count, active, visible }) {
    const wrap = document.getElementById('overdueTriggerWrap');
    const button = document.getElementById('btnOverdueToggle');
    wrap.classList.toggle('hidden', !visible);
    button.disabled = !visible;
    button.setAttribute('aria-pressed', String(active));
    button.querySelector('.overdue-badge-num').textContent = String(count);
  }
});

const settle = () => {
  engine.advance(4);
  board.renderViewMotion();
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
  nativeState.nativeMutationCount = 0;
  ui.view = 'overview';
  ui.focusedId = null;
  ui.editorDraft = null;
  ui.lastAction = 'test-reset';
  board.renderCurrentView();
  board.mountInitialViewLayer();
};

const layerOf = key => viewLayers.get(key);

test('初始视角落位：首视角以静止层存在，重复落位幂等', () => {
  resetBoard();
  assert.equal(viewLayers.size, 1);
  const layer = layerOf('overview');
  assert.equal(layer.fade.x, 1);
  assert.equal(layer.fade.v, 0);
  assert.equal(layer.fade.active, false);
  assert.equal(layer.pane.isConnected, true);
  board.mountInitialViewLayer();
  assert.equal(viewLayers.size, 1, '重复落位不重复建层');
});

test('A → B：旧视角立即交出交互权，双视角视觉重叠，完成后旧层销毁', () => {
  resetBoard();
  const overviewPane = layerOf('overview').pane;
  board.switchWindowView('plans');
  assert.equal(ui.view, 'plans');
  assert.equal(overviewPane.inert, true, '旧视角立即不接收输入');
  assert.equal(layerOf('plans').pane.inert, false, '新视角立即取得交互权');
  assert.equal(overviewPane.isConnected, true, '切换瞬间双视角视觉重叠');
  assert.equal(viewLayers.size, 2);

  const outgoingFade = layerOf('overview').fade;
  settle();
  assert.equal(overviewPane.isConnected, false, '退场完成后面板才移除');
  assert.equal(outgoingFade.released, true, '退场完成后运动句柄释放');
  assert.equal(viewLayers.size, 1);
  assert.equal(layerOf('plans').fade.x, 1);
  assert.equal(layerOf('plans').pane.style.opacity, '1');
});

test('B → A 途中返回：同一视觉对象从当前状态反向，过时移除回调失效', () => {
  resetBoard();
  const overviewLayer = layerOf('overview');
  board.switchWindowView('plans');
  engine.advance(0.06);
  const x0 = overviewLayer.fade.x;
  const v0 = overviewLayer.fade.v;
  assert.notEqual(v0, 0, '前置条件：退场处于运动中');
  board.switchWindowView('overview');
  assert.equal(overviewLayer.fade.x, x0, '返回瞬间值连续（C⁰）');
  assert.equal(overviewLayer.fade.v, v0, '返回瞬间速度连续（C¹）');
  assert.equal(layerOf('overview')?.pane, overviewLayer.pane, '同一视觉对象复用原面板与句柄');
  assert.equal(overviewLayer.pane.inert, false, '返回的视角立即取得交互权');
  settle();
  assert.equal(overviewLayer.pane.isConnected, true, '过时移除回调不得移除已返回的面板');
  assert.equal(layerOf('overview').fade.x, 1);
  assert.equal(viewLayers.size, 1, 'plans 层退场完成后正常销毁');
});

test('A → B → C → A 连续打断：最终回到 A，无排队回放', () => {
  resetBoard();
  const overviewLayer = layerOf('overview');
  board.switchWindowView('plans');
  engine.advance(0.04);
  board.switchWindowView('archive');
  engine.advance(0.04);
  board.switchWindowView('overview');
  settle();
  assert.equal(ui.view, 'overview');
  assert.equal(layerOf('overview')?.pane, overviewLayer.pane);
  assert.equal(overviewLayer.fade.x, 1);
  assert.equal(overviewLayer.pane.isConnected, true);
  assert.equal(viewLayers.size, 1, 'plans 与 archive 层完成退场后销毁');
});

test('A → B → B 重复目标：不重启、不建重复层', () => {
  resetBoard();
  board.switchWindowView('plans');
  engine.advance(0.05);
  const layer = layerOf('plans');
  const fade = { x: layer.fade.x, v: layer.fade.v, t: layer.fade.t };
  board.switchWindowView('plans');
  assert.equal(viewLayers.get('plans'), layer, '重复同步复用同一层');
  assert.equal(layer.fade.x, fade.x);
  assert.equal(layer.fade.v, fade.v);
  assert.equal(layer.fade.t, fade.t);
  assert.equal(viewLayers.size, 2);
});

test('转换中刷新：同一面板延续运动与内容重建', () => {
  resetBoard();
  board.switchWindowView('plans');
  engine.advance(0.05);
  const pane = layerOf('plans').pane;
  const x0 = layerOf('plans').fade.x;
  const v0 = layerOf('plans').fade.v;
  board.renderCurrentView();
  assert.equal(viewState.activePane, pane, '刷新不重建视觉对象');
  assert.equal(layerOf('plans').fade.x, x0, '刷新不改写运动值');
  assert.equal(layerOf('plans').fade.v, v0);
  settle();
  assert.equal(layerOf('plans').fade.x, 1);
  assert.equal(viewState.activePane, pane);
});

test('减弱动态效果：切换保持连续与交互权移交，无过冲', () => {
  engine.reduceMotion = true;
  try {
    resetBoard();
    const overviewPane = layerOf('overview').pane;
    board.switchWindowView('plans');
    assert.equal(overviewPane.inert, true);
    let peak = 0;
    for (let i = 0; i < 40; i++) {
      engine.advance(0.05);
      peak = Math.max(peak, layerOf('plans').fade.x);
    }
    board.renderViewMotion();
    assert.ok(peak <= 1 + 1e-6, `透明度无过冲（峰值 ${peak.toFixed(4)} ≤ 1）`);
    assert.equal(layerOf('plans').pane.style.opacity, '1');
    assert.equal(layerOf('overview'), undefined, '退场层完成移除后从层表销毁');
    assert.equal(overviewPane.isConnected, false);
  } finally {
    engine.reduceMotion = false;
  }
});

test('编辑器进入与返回：返回后旧回调不把用户拉回编辑器', () => {
  resetBoard();
  board.switchWindowView('editor');
  assert.equal(ui.view, 'editor');
  board.switchWindowView('overview');
  settle();
  assert.equal(ui.view, 'overview');
  assert.equal(viewState.deferredView, null);
  assert.equal(viewLayers.size, 1, '编辑器层退场后销毁');
  assert.equal(layerOf('overview').pane.isConnected, true);
});

test('逾期视角与计划视角直接互切：入口状态与最终内容一致', () => {
  resetBoard();
  board.switchWindowView('overdue');
  board.renderViewMotion();
  const trigger = document.getElementById('btnOverdueToggle');
  assert.equal(trigger.getAttribute('aria-pressed'), 'true', '逾期视角下入口呈激活态');
  board.switchWindowView('plans');
  assert.equal(ui.view, 'plans', '不经总览直接切换');
  settle();
  assert.equal(trigger.getAttribute('aria-pressed'), 'false', '离开逾期视角入口恢复');
  assert.equal(viewLayers.size, 1);
  assert.equal(layerOf('plans').fade.x, 1);
});

test('视角切换不改变用户设定的窗口外框', () => {
  resetBoard();
  const frame = board.boardWindow;
  frame.style.width = '520px';
  frame.style.height = '380px';
  frame.style.translate = '24px 16px';
  board.switchWindowView('archive');
  board.switchWindowView('editor');
  board.switchWindowView('overview');
  settle();
  assert.equal(frame.style.width, '520px');
  assert.equal(frame.style.height, '380px');
  assert.equal(frame.style.translate, '24px 16px');
});

// #99 语义回归（合并自原确认反馈测试）：确认反馈播放中切视角立即生效。
test('确认反馈播放中切视角立即生效：confirmFeedbacks 不再延迟视角切换', () => {
  resetBoard();
  viewState.confirmFeedbacks = 1;
  try {
    board.switchWindowView('plans');
    assert.equal(ui.view, 'plans', '视角切换立即执行，不进入延迟队列');
    assert.equal(viewState.deferredView, null, '无遗留延迟视角');
  } finally {
    viewState.confirmFeedbacks = 0;
  }
});
