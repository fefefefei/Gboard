import { boardState, nativeState, ui, viewState } from './state.js';
import { DEFAULT_TAG_COLORS } from './icons.js';
import { getBuckets } from './calendar.js';
import { bridge, isNative } from './environment.js';

let boardWindow, focusDeck, perspectiveDock;
let renderCurrentView, switchWindowView, updateTopBarUI, renderInspectorOnly, setTheme, setReducedMotion;

function connectNativeState(dependencies) {
  ({ boardWindow, focusDeck, perspectiveDock, renderCurrentView, switchWindowView,
    updateTopBarUI, renderInspectorOnly, setTheme, setReducedMotion } = dependencies);
  if (isNative) bridge.subscribe((event, payload) => {
    if (event === 'stateDidSync') applyNativeState(payload);
    if (event === 'appearanceDidChange') {
      nativeState.systemAppearance = typeof payload === 'string' ? payload : payload.appearance;
      setTheme(boardState.store.prefs.theme);
    }
    if (event === 'reduceMotionDidChange') setReducedMotion(typeof payload === 'boolean' ? payload : payload.reduceMotion);
    if (event === 'hotkeyDidCapture') {
      const hotkey = typeof payload === 'string' ? payload : payload.hotkey;
      if (hotkey) boardState.store.prefs.hotkey = hotkey;
      const recorder = viewState.activePane?.querySelector('#recordHotkey');
      if (recorder) { recorder.classList.remove('key-recording'); recorder.setAttribute('aria-pressed', 'false'); recorder.textContent = boardState.store.prefs.hotkey; }
    }
    if (event === 'notificationPermissionDidChange') {
      nativeState.notificationPermission = typeof payload === 'string' ? payload : payload.notificationPermission;
      if (ui.view === 'settings') syncNativeSettings();
    }
    if (event === 'boardVisibilityDidChange') {
      boardWindow.dataset.visible = String(typeof payload === 'boolean' ? payload : payload.visible);
      focusDeck.remeasureTargets();
    }
  });
}

function reportNativeError(error) {
  ui.lastAction = `error:${error.message}`;
  const field = viewState.activePane?.querySelector('#editorError');
  if (field) { field.textContent = error.message; field.hidden = false; }
  if (ui.view !== 'editor' && ui.view !== 'settings') renderCurrentView();
  else renderInspectorOnly();
}

function applyNativeState(payload) {
  const state = payload?.state || payload;
  if (!state?.tags || !state?.rules || !state?.events || !state?.prefs) return;
  if (viewState.pendingConfirmations || nativeState.nativeMutationCount > 0 || focusDeck.hasPendingExits()) { nativeState.deferredNativeState = state; return; }
  const tagsChanged = JSON.stringify(boardState.store.tags) !== JSON.stringify(state.tags) || JSON.stringify(boardState.store.tagColors) !== JSON.stringify(state.tagColors);
  boardState.store = { ...state, tags: state.tags.map(tag => ({ ...tag, isDefault: tag.id === 'default' })), tagColors: state.tagColors || state.prefs.tagPaletteColors || [...DEFAULT_TAG_COLORS] };
  setTheme(boardState.store.prefs.theme);
  if (ui.view === 'editor') {
    if (tagsChanged) ui.syncTagPicker?.();
    perspectiveDock.updateBadges();
    updateTopBarUI();
    renderInspectorOnly();
  } else if (ui.view === 'settings') {
    syncNativeSettings();
    perspectiveDock.updateBadges();
    updateTopBarUI();
  } else if (ui.view === 'overdue' && !getBuckets().overdue.length) switchWindowView(perspectiveDock.selectedKey());
  else renderCurrentView();
}

function syncNativeSettings() {
  viewState.activePane?.querySelectorAll('[data-pref]').forEach(button => {
    const value = button.dataset.value;
    const selected = String(boardState.store.prefs[button.dataset.pref]) === value;
    button.classList.toggle('on', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  viewState.activePane?.querySelectorAll('.seg-pills').forEach(group => group._syncElastic?.(false));
  const recorder = viewState.activePane?.querySelector('#recordHotkey');
  if (recorder && !recorder.classList.contains('key-recording')) recorder.textContent = boardState.store.prefs.hotkey;
  const permission = viewState.activePane?.querySelector('#openNotificationSettings');
  if (permission) permission.textContent = { authorized: '已授权', granted: '已授权', denied: '已拒绝', notDetermined: '未授权', provisional: '已授权' }[nativeState.notificationPermission] || '不可用';
}

async function nativeCommand(command, payload = {}) {
  nativeState.nativeMutationCount += 1;
  try {
    const result = await bridge.request(command, payload);
    if (result?.state || result?.tags) nativeState.deferredNativeState = result.state || result;
    return result;
  } finally {
    nativeState.nativeMutationCount -= 1;
    if (nativeState.nativeMutationCount === 0 && nativeState.deferredNativeState) {
      const state = nativeState.deferredNativeState;
      nativeState.deferredNativeState = null;
      applyNativeState(state);
    }
  }
}


export { connectNativeState, reportNativeError, applyNativeState, syncNativeSettings, nativeCommand };
