import { renderOverview } from './overview.js';
import { mountPerspectiveDock, perspectiveDock } from './perspective-dock.js';
import { focusDeck, mountFocusCard, setActiveCol } from './focus-card.js';
import { boardWindow, renderCurrentView, renderViewMotion, resetBoardFrame, switchWindowView, updateTopBarUI } from './desktop-board.js';
import { bridge, isNative } from './environment.js';
import { applyNativeState, connectNativeState, nativeCommand, reportNativeError, syncNativeSettings } from './native-state.js';
import { TOKENS, clamp, engine, mk, syncFadeVar } from './motion.js';
import { boardState, nativeState, railPress, ui, viewLayers, viewState } from './state.js';
import { connectInspector, renderInspectorOnly, updateTelemetryLive } from './inspector.js';
import { cancelTopTransient } from './view-effects.js';
import { ICONS } from './icons.js';
import { formatYMD, getBuckets, localTimestamp, syncCalendar, weekdayNames } from './calendar.js';
import { connectEventEditor, openUnifiedEditor } from './event-editor.js';
import { connectAppSettings, THEMES, motionPreference, setReducedMotion, setTheme, stopHotkeyRecording } from './app-settings.js';
import { createSeedStore, previewClock, simNow } from './preview-store.js';

connectInspector({ dockTelemetry: () => perspectiveDock.telemetry() });
connectEventEditor({ switchWindowView });
connectAppSettings({ resetBoardFrame, exitPreview: () => {
  boardWindow.hidden = true;
  document.getElementById('btnResumePreview').hidden = false;
} });
mountPerspectiveDock({ switchWindowView });
mountFocusCard({ renderCurrentView, switchWindowView, openUnifiedEditor, renderOverview });
connectNativeState({ boardWindow, focusDeck, perspectiveDock, renderCurrentView, switchWindowView,
  updateTopBarUI, renderInspectorOnly, setTheme, setReducedMotion, stopHotkeyRecording });
let frameX = 0;
let frameY = 0;
boardWindow.addEventListener('pointerdown', e => {
  if (isNative) {
    if (e.button === 0 && e.target.closest('.window-topbar') && !e.target.closest('button, input, textarea, [role=tablist], #viewDock')) nativeCommand('beginWindowDrag').catch(reportNativeError);
    return;
  }
  const handle = e.target.closest('.window-grip, .window-resize');
  if (!handle || e.button !== 0) return;
  const bounds = boardWindow.getBoundingClientRect();
  const x = Number(handle.dataset.x || 0);
  const y = Number(handle.dataset.y || 0);
  const moving = !x && !y;
  const initialX = boardWindow.style.translate ? frameX : 0;
  const initialY = boardWindow.style.translate ? frameY : 0;
  handle.setPointerCapture(e.pointerId);
  const move = event => {
    const dx = event.clientX - e.clientX;
    const dy = event.clientY - e.clientY;
    const width = x ? clamp(bounds.width + dx * x, Math.min(340, innerWidth - 32), innerWidth - 32) : bounds.width;
    const height = y ? clamp(bounds.height + dy * y, Math.min(300, innerHeight - 108), innerHeight - 108) : bounds.height;
    if (x) boardWindow.style.width = width + 'px';
    if (y) boardWindow.style.height = height + 'px';
    frameX = initialX + (moving ? dx : (width - bounds.width) * x / 2);
    frameY = initialY + (moving ? dy : y === -1 ? bounds.height - height : 0);
    boardWindow.style.translate = `${frameX}px ${frameY}px`;
    if (!moving) focusDeck.remeasureTargets();
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true });
});

engine.frameHooks.add(() => {
  renderViewMotion();
  perspectiveDock.frameRender();
  focusDeck.frameRender();
  if (isNative && !viewState.pendingConfirmations && !nativeState.nativeMutationCount && !focusDeck.hasPendingExits() && nativeState.deferredNativeState) {
    const state = nativeState.deferredNativeState;
    nativeState.deferredNativeState = null;
    applyNativeState(state);
  }
  if (!viewState.pendingConfirmations && !nativeState.nativeMutationCount && !focusDeck.hasPendingExits() && viewState.deferredView) {
    const nextView = viewState.deferredView;
    viewState.deferredView = null;
    viewState.deferredColumn = null;
    switchWindowView(nextView);
  } else if (!viewState.pendingConfirmations && !nativeState.nativeMutationCount && !focusDeck.hasPendingExits() && viewState.deferredColumn) {
    const { col, keepFocus } = viewState.deferredColumn;
    viewState.deferredColumn = null;
    if (ui.view === 'overview') setActiveCol(col, keepFocus);
  }
  updateTelemetryLive();
});

document.addEventListener('click', e => {
  if (perspectiveDock.isExpanded() && !e.target.closest('#viewDock')) {
    perspectiveDock.setExpanded(false);
  }
  if (ui.focusedId && !e.target.closest('.ex-card.expanded')) {
    focusDeck.setFocused(null);
  }
});

window.addEventListener('resize', () => {
  focusDeck.remeasureTargets();
});

const toolNew = document.getElementById('btnToolNew');
const toolSet = document.getElementById('btnToolSettings');
const overdueBtn = document.getElementById('btnOverdueToggle');
toolNew.innerHTML = ICONS.plus;
toolSet.innerHTML = ICONS.settings;

const secondaryViewTriggers = { editor: toolNew, settings: toolSet, overdue: overdueBtn };
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing || e.repeat) return;
  if (cancelTopTransient()) { e.preventDefault(); e.stopPropagation(); return; }
  const trigger = secondaryViewTriggers[ui.view];
  if (!trigger) return;
  e.preventDefault();
  trigger.click();
}, true);

overdueBtn.addEventListener('click', e => {
  e.stopPropagation();
  if (perspectiveDock.isExpanded()) perspectiveDock.setExpanded(false);
  switchWindowView(ui.view === 'overdue' ? perspectiveDock.selectedKey() : 'overdue');
});

toolNew.addEventListener('click', e => {
  e.stopPropagation();
  if (perspectiveDock.isExpanded()) perspectiveDock.setExpanded(false);
  if (ui.view === 'editor') {
    switchWindowView(ui.prevView === 'overdue' && getBuckets().overdue.length ? 'overdue' : perspectiveDock.selectedKey());
  } else {
    openUnifiedEditor();
  }
});

toolSet.addEventListener('click', e => {
  e.stopPropagation();
  if (perspectiveDock.isExpanded()) perspectiveDock.setExpanded(false);
  if (ui.view === 'settings') {
    switchWindowView(ui.prevView === 'overdue' && getBuckets().overdue.length ? 'overdue' : perspectiveDock.selectedKey());
  } else {
    if (ui.view !== 'editor') ui.prevView = ui.view;
    switchWindowView('settings');
  }
});

document.getElementById('btnSlowMo').addEventListener('click', e => {
  engine.timeScale = engine.timeScale === 1 ? 0.25 : 1;
  syncFadeVar();
  e.currentTarget.classList.toggle('on', engine.timeScale < 1);
  renderInspectorOnly();
});

motionPreference.addEventListener('change', e => setReducedMotion(e.matches));
document.getElementById('btnReduceMotion').addEventListener('click', () => setReducedMotion(!engine.reduceMotion));
document.getElementById('btnTheme').addEventListener('click', () => {
  const idx = THEMES.findIndex(([key]) => key === boardState.store.prefs.theme);
  setTheme(THEMES[(idx + 1) % THEMES.length][0]);
  if (ui.view === 'settings') renderCurrentView();
});
document.getElementById('btnToggleOverdueDemo').addEventListener('click', () => {
  const { overdue } = getBuckets();
  if (overdue.length > 0) {
    const nowIso = localTimestamp(simNow());
    overdue.forEach(ev => { ev.status = 'archived'; ev.completedAt = nowIso; ev.archivedAt = nowIso; });
    ui.lastAction = 'demo-clear-overdue';
    if (ui.view === 'overdue') switchWindowView(perspectiveDock.selectedKey());
    else renderCurrentView();
  } else {
    ['e2', 'e5'].forEach(id => {
      const ev = boardState.store.events.find(e => e.id === id);
      if (ev) { ev.status = 'open'; delete ev.completedAt; delete ev.archivedAt; }
    });
    ui.lastAction = 'demo-restore-overdue';
    renderCurrentView();
  }
});
document.getElementById('btnInspector').addEventListener('click', e => {
  ui.inspectorOpen = !ui.inspectorOpen;
  e.currentTarget.classList.toggle('on', ui.inspectorOpen);
  renderInspectorOnly();
});
document.getElementById('btnReset').addEventListener('click', () => {
  boardState.store = createSeedStore();
  ui.focusedId = null;
  ui.activeCol = 'pending';
  previewClock.simOffset = 0;
  calendarSeen = simNow();
  viewState.lastOverdue = '';
  syncCalendar();
  setTheme(boardState.store.prefs.theme);
  resetBoardFrame();
  refreshCalendar();
  railPress.x = railPress.t = 1; railPress.v = 0;

  ui.editorDraft = null;
  ui.lastAction = 'reset-seed';
  if (ui.view === 'overview') renderCurrentView();
  else perspectiveDock.selectKey('overview', false);
});

let calendarSeen = simNow();

function refreshCalendar() {
  const now = simNow();
  const dayChanged = formatYMD(now) !== formatYMD(calendarSeen);
  const changed = syncCalendar(now, dayChanged ? calendarSeen : now);
  calendarSeen = now;
  const overdue = getBuckets(now).overdue.map(ev => ev.id).join(',');
  document.getElementById('menubarClock').textContent = `${now.getMonth() + 1}月${now.getDate()}日 周${weekdayNames[now.getDay()]} ${now.toTimeString().slice(0, 5)}`;
  if (!viewState.activePane || (!dayChanged && !changed && overdue === viewState.lastOverdue)) return;
  viewState.lastOverdue = overdue;
  if (ui.view === 'editor' || ui.view === 'settings' || (viewState.pendingConfirmations || focusDeck.hasPendingExits())) {
    perspectiveDock.updateBadges();
    updateTopBarUI();
    renderInspectorOnly();
  } else if (ui.view === 'overdue' && !overdue) {
    switchWindowView(perspectiveDock.selectedKey());
  } else {
    renderCurrentView();
  }
}

document.getElementById('btnNextDay').addEventListener('click', () => {
  const now = simNow();
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  previewClock.simOffset += next.getTime() - now.getTime();
  refreshCalendar();
});
document.getElementById('btnResumePreview').addEventListener('click', e => {
  e.currentTarget.hidden = true;
  boardWindow.hidden = false;
  focusDeck.remeasureTargets();
});

const flushDeferredCommits = () => {
  focusDeck.flushPendingCommits();
  if (nativeState.deferredNativeState) {
    const state = nativeState.deferredNativeState;
    nativeState.deferredNativeState = null;
    applyNativeState(state);
  }
};
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDeferredCommits(); });
window.addEventListener('pagehide', flushDeferredCommits);

function reportRuntimeError(kind, error) {
  const message = error?.message || String(error || 'Unknown error');
  const payload = {
    kind,
    view: ui.view,
    commit: nativeState.sourceCommit || 'preview',
    message,
    stack: error?.stack || ''
  };
  console.error('[GBOARD_RUNTIME_ERROR]', payload);
  if (isNative) bridge.request('reportRuntimeError', payload).catch(() => {});
}

window.addEventListener('error', event => {
  reportRuntimeError('error', event.error || new Error(event.message || 'Script error'));
});
window.addEventListener('unhandledrejection', event => {
  reportRuntimeError('unhandledrejection', event.reason instanceof Error ? event.reason : new Error(String(event.reason)));
});

setTheme(boardState.store.prefs.theme);
setReducedMotion(engine.reduceMotion);
syncCalendar();
viewState.lastOverdue = getBuckets().overdue.map(ev => ev.id).join(',');
renderCurrentView();
viewLayers.set('overview', { pane: viewState.activePane, spring: mk(1, TOKENS.fade) });
refreshCalendar();
setInterval(refreshCalendar, 1000);
if (isNative) nativeCommand('bootstrap').then(result => {
  nativeState.systemAppearance = result.appearance || null;
  nativeState.notificationPermission = result.notificationPermission || null;
  nativeState.dataDirectory = result.dataDirectory || '';
  if (result.sourceCommit) nativeState.sourceCommit = result.sourceCommit;
  setTheme(boardState.store.prefs.theme);
  if (typeof result.reduceMotion === 'boolean') setReducedMotion(result.reduceMotion);
  if (ui.view === 'settings') syncNativeSettings();
  return bridge.request('webReady', { view: ui.view, commit: nativeState.sourceCommit }).catch(() => {});
}).catch(error => {
  reportRuntimeError('bootstrap', error);
  reportNativeError(error);
});

