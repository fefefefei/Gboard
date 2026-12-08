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
import { perspectiveDock } from './perspective-dock.js';
import { renderInspectorOnly } from './inspector.js';
import { client } from './environment.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { TOKENS, clamp, engine, mk } from './motion.js';

function updateTopBarUI() {
  const { overdue } = getBuckets();
  viewState.lastOverdue = overdue.map(ev => ev.id).join(',');
  const wrap = document.getElementById('overdueTriggerWrap');
  const ovBtn = document.getElementById('btnOverdueToggle');
  const showOverdue = overdue.length > 0 || ui.view === 'overdue';
  wrap.classList.toggle('hidden', !showOverdue);
  ovBtn.disabled = !showOverdue;
  ovBtn.setAttribute('aria-pressed', String(ui.view === 'overdue'));
  ovBtn.classList.toggle('active', ui.view === 'overdue');
  ovBtn.innerHTML = `${ICONS.overdue}<span class="overdue-badge-num tabular">${overdue.length}</span>`;

  document.getElementById('btnToolNew').classList.toggle('active-tool', ui.view === 'editor');
  document.getElementById('btnToolSettings').classList.toggle('active-tool', ui.view === 'settings');
}

const viewport = document.getElementById('windowViewport');
const boardWindow = document.getElementById('boardWindow');
const viewRenderers = { overview: renderOverview, plans: renderPlans, overdue: renderOverdueBoard, archive: renderArchiveView, editor: renderEditorView, settings: renderSettingsView };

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
  perspectiveDock.updateBadges();
  updateTopBarUI();
  renderInspectorOnly();
}

function switchWindowView(nextView) {
  railPress.t = 1;
  if (viewState.pendingConfirmations || focusDeck.hasPendingExits() || nativeState.nativeMutationCount) { viewState.deferredView = nextView; return; }
  if (nextView === ui.view) return;
  const prevView = ui.view;
  if (prevView === 'editor') { ui.editorDraft = null; ui.syncTagPicker = null; }
  if (client.capabilities.nativeWindow && prevView === 'settings') nativeCommand('cancelHotkeyCapture').catch(reportNativeError);
  ui.focusedId = null;
  ui.view = nextView;
  ui.lastAction = `view:${prevView}->${nextView}`;
  const outgoing = viewLayers.get(prevView);
  if (outgoing) {
    outgoing.spring.t = 0;
    outgoing.pane.inert = true;
  }

  let incoming = viewLayers.get(nextView);
  if (!incoming) {
    const pane = document.createElement('div');
    pane.className = 'view-pane';
    pane.style.opacity = '0';
    // 淡入完成前不接受点击，避免透明新面板吞掉第一下
    pane.style.pointerEvents = 'none';
    viewport.appendChild(pane);
    incoming = { pane, spring: mk(0, TOKENS.fade) };
    viewLayers.set(nextView, incoming);
  }
  incoming.spring.t = 1;
  incoming.pane.inert = false;
  viewState.activePane = incoming.pane;
  viewport.appendChild(viewState.activePane);
  renderCurrentView();
}

function renderViewMotion() {
  for (const [key, { pane, spring }] of viewLayers) {
    const progress = clamp(spring.x, 0, 1);
    pane.style.opacity = String(progress);
    pane.style.transform = `scale(${0.985 + 0.015 * progress})`;
    pane.style.pointerEvents = progress > 0.5 ? '' : 'none';
    if (spring.t === 0 && Math.abs(spring.x) < 0.01 && Math.abs(spring.v) < 0.05) {
      pane.remove();
      viewLayers.delete(key);
      engine.springs.delete(spring);
    }
  }
}

function resetBoardFrame() {
  if (client.capabilities.nativeWindow) { nativeCommand('resetBoardFrame').catch(reportNativeError); return; }
  ['width', 'height', 'translate'].forEach(property => boardWindow.style.removeProperty(property));
  focusDeck.remeasureTargets();
}

export { updateTopBarUI, boardWindow, renderCurrentView, switchWindowView, renderViewMotion, resetBoardFrame };
