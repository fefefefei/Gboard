import { getBuckets } from './calendar.js';
import { nativeState, railPress, ui, viewLayers, viewState } from './state.js';
import { ICONS } from './icons.js';
import { renderOverview } from './overview.js';
import { renderPlans } from './plans.js';
import { renderOverdueBoard } from './overdue-board.js';
import { renderArchiveView } from './archive-box.js';
import { renderEditorView } from './event-editor.js';
import { renderSettingsView } from './app-settings.js';
import { disposeViewEffects } from './view-effects.js';
import { focusDeck } from './focus-card.js';
import { renderInspectorOnly } from './inspector.js';
import { client } from './environment.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { TOKENS, clamp, engine } from './motion.js';

// Overdue Trigger 状态投影桥由组合根连接；未连接时（直测替身宿主）回写旧骨架 DOM（#119 收口移除）。
let overdueTriggerBridge = null;
function connectOverdueTrigger(bridge) {
  overdueTriggerBridge = bridge;
}

function updateTopBarUI() {
  const { overdue } = getBuckets();
  viewState.lastOverdue = overdue.map(ev => ev.id).join(',');
  const showOverdue = overdue.length > 0 || ui.view === 'overdue';
  const active = ui.view === 'overdue';
  if (overdueTriggerBridge) {
    overdueTriggerBridge.sync({ count: overdue.length, active, visible: showOverdue });
  } else {
    const wrap = document.getElementById('overdueTriggerWrap');
    const ovBtn = document.getElementById('btnOverdueToggle');
    wrap.classList.toggle('hidden', !showOverdue);
    ovBtn.disabled = !showOverdue;
    ovBtn.setAttribute('aria-pressed', String(active));
    ovBtn.classList.toggle('active', active);
    ovBtn.innerHTML = `${ICONS.overdue}<span class="overdue-badge-num tabular">${overdue.length}</span>`;
  }

  document.getElementById('btnToolNew').classList.toggle('active-tool', ui.view === 'editor');
  document.getElementById('btnToolSettings').classList.toggle('active-tool', ui.view === 'settings');
}

// 组合根在 React 外壳挂载后回填；直测仍在模块加载期从同构替身宿主解析。
let viewport = document.getElementById('windowViewport');
let boardWindow = document.getElementById('boardWindow');
function connectDesktopBoardShell(nextBoardWindow, nextViewport) {
  boardWindow = nextBoardWindow;
  viewport = nextViewport;
}
const viewRenderers = { overview: renderOverview, plans: renderPlans, overdue: renderOverdueBoard, archive: renderArchiveView, editor: renderEditorView, settings: renderSettingsView };

function createViewLayer(pane, value) {
  return { pane, fade: engine.acquire({ value, params: TOKENS.fade }) };
}

// 退场层：交互权立即交出，退场稳定到达后才移除面板并释放句柄；返回时本转换被取代，回调自动失效
function retireViewLayer(key, layer) {
  layer.pane.inert = true;
  layer.fade.retarget(0, result => {
    if (result !== 'completed') return;
    layer.pane.remove();
    if (viewLayers.get(key) === layer) viewLayers.delete(key);
    layer.fade.release();
  });
}

function renderCurrentView() {
  disposeViewEffects();
  focusDeck.reset();
  if (!viewState.activePane) {
    viewState.activePane = document.createElement('div');
    viewState.activePane.className = 'view-pane';
    viewport.appendChild(viewState.activePane);
  }
  const scroll = new Map([...viewState.activePane.querySelectorAll('[data-scroll]')].map(el => [el.dataset.scroll, el.scrollTop]));
  viewRenderers[ui.view](viewState.activePane);
  viewState.activePane.querySelectorAll('[data-scroll]').forEach(el => { el.scrollTop = scroll.get(el.dataset.scroll) || 0; });
  updateTopBarUI();
  renderInspectorOnly();
}

function mountInitialViewLayer() {
  if (viewLayers.has(ui.view) || !viewState.activePane) return;
  viewLayers.set(ui.view, createViewLayer(viewState.activePane, 1));
}

function switchWindowView(nextView) {
  railPress.retarget(1);
  if (focusDeck.hasPendingExits() || nativeState.nativeMutationCount) { viewState.deferredView = nextView; return; }
  if (nextView === ui.view) return;
  const prevView = ui.view;
  if (prevView === 'editor') { ui.editorDraft = null; ui.syncTagPicker = null; }
  if (client.capabilities.nativeWindow && prevView === 'settings') nativeCommand('cancelHotkeyCapture').catch(reportNativeError);
  ui.focusedId = null;
  ui.view = nextView;
  ui.lastAction = `view:${prevView}->${nextView}`;
  const outgoing = viewLayers.get(prevView);
  if (outgoing) retireViewLayer(prevView, outgoing);

  let incoming = viewLayers.get(nextView);
  if (!incoming) {
    const pane = document.createElement('div');
    pane.className = 'view-pane';
    pane.style.opacity = '0';
    // 淡入完成前不接受点击，避免透明新面板吞掉第一下
    pane.style.pointerEvents = 'none';
    viewport.appendChild(pane);
    incoming = createViewLayer(pane, 0);
    viewLayers.set(nextView, incoming);
  }
  incoming.fade.retarget(1);
  incoming.pane.inert = false;
  viewState.activePane = incoming.pane;
  viewport.appendChild(viewState.activePane);
  renderCurrentView();
}

function renderViewMotion() {
  for (const [, { pane, fade }] of viewLayers) {
    const progress = clamp(fade.x, 0, 1);
    pane.style.opacity = String(progress);
    pane.style.transform = `scale(${0.985 + 0.015 * progress})`;
    pane.style.pointerEvents = progress > 0.5 ? '' : 'none';
  }
}

function resetBoardFrame() {
  if (client.capabilities.nativeWindow) { nativeCommand('resetBoardFrame').catch(reportNativeError); return; }
  ['width', 'height', 'translate'].forEach(property => boardWindow.style.removeProperty(property));
  focusDeck.remeasureTargets();
}

export { connectDesktopBoardShell, connectOverdueTrigger, updateTopBarUI, boardWindow, renderCurrentView, mountInitialViewLayer, switchWindowView, renderViewMotion, resetBoardFrame };
