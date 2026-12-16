import { engine } from './motion.js';
import { boardState, nativeState, viewState } from './state.js';
import { escapeHtml } from './event-note.js';
import { ICONS } from './icons.js';
import { bindScrollEdgeFade, syncTransient, resetGlassMotion, viewDisposers } from './view-effects.js';
import { mountBaseSelectionSlot } from '../src/components/BaseSelection.jsx';
import { client } from './environment.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { renderInspectorOnly } from './inspector.js';

let onResetBoardFrame;
let onExitPreview;

function connectAppSettings({ resetBoardFrame, exitPreview }) {
  onResetBoardFrame = resetBoardFrame;
  onExitPreview = exitPreview;
}

const THEMES = [['system', '跟随系统'], ['dark', '深色'], ['light', '浅色']];
const PREF_SEGMENTS = [
  { key: 'displayAnchor', label: '显示位置', options: [{ key: '常驻显示器', label: '常驻显示器' }, { key: '当前光标屏', label: '当前光标屏' }] },
  { key: 'theme', label: '外观', options: THEMES.map(([value, text]) => ({ key: value, label: text })) },
  { key: 'archivePurgeDays', label: '归档自动清理', options: [{ key: 0, label: '手动' }, { key: 14, label: '14 天' }, { key: 30, label: '30 天' }] },
  { key: 'launchAtLogin', label: '开机自启', options: [{ key: false, label: '关' }, { key: true, label: '开' }] }
];
const systemLight = matchMedia('(prefers-color-scheme: light)');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');

function setReducedMotion(on) {
  engine.setReduceMotion(on);
  if (on) resetGlassMotion();
  document.body.classList.toggle('reduce-motion', on);
  document.getElementById('btnReduceMotion')?.classList.toggle('on', on);
  renderInspectorOnly();
}

let themeApplied = false;
let themeFadeTimer;

function setTheme(id) {
  const resolved = id === 'system' ? (nativeState.systemAppearance || (systemLight.matches ? 'light' : 'dark')) : id;
  // 调试面板标记在预览环境由 dev/preview-chrome.js 注入，原生界面不存在
  const themeChip = document.getElementById('btnTheme');
  if (themeChip) themeChip.textContent = THEMES.find(([key]) => key === id)[1];
  if (themeApplied && document.body.dataset.theme !== resolved) {
    const root = document.documentElement;
    root.classList.add('theme-fade');
    void root.offsetWidth;
    clearTimeout(themeFadeTimer);
    themeFadeTimer = setTimeout(() => root.classList.remove('theme-fade'), 480);
  }
  themeApplied = true;
  document.body.dataset.theme = resolved;
}

systemLight.addEventListener('change', () => setTheme(boardState.store.prefs.theme));

function stopHotkeyRecording(notifyNative = true) {
  const recorder = viewState.activePane?.querySelector('#recordHotkey');
  if (!recorder?.classList.contains('key-recording')) return;
  syncTransient(stopHotkeyRecording, false);
  if (notifyNative && client.capabilities.nativeWindow) nativeCommand('cancelHotkeyCapture').catch(reportNativeError);
  recorder.classList.remove('key-recording');
  recorder.setAttribute('aria-pressed', 'false');
  recorder.textContent = boardState.store.prefs.hotkey;
}

function renderSettingsView(container) {
  const prefs = boardState.store.prefs;
  const permission = { authorized: '已授权', granted: '已授权', denied: '已拒绝', notDetermined: '未授权', default: '未授权', provisional: '已授权', ephemeral: '已授权' }[nativeState.notificationPermission || window.Notification?.permission] || '不可用';
  container.innerHTML = `
    <div class="subview-card" data-module="app-settings">
      <div class="settings-stack" data-scroll="settings">
        <div class="settings-panel">
          <span class="settings-sec-title">外观与窗口</span>
          <div class="setting-kv"><span>全局快捷键</span>
            <button type="button" class="seg-pill on tabular" id="recordHotkey" aria-label="录制全局快捷键">${escapeHtml(prefs.hotkey)}</button>
          </div>
          <div class="setting-kv"><span>显示位置</span>
            <span data-pref-slot="displayAnchor"></span>
          </div>
          <div class="setting-kv"><span>外观</span><span data-pref-slot="theme"></span></div>
          <div class="setting-kv"><span>重置位置与尺寸</span>
            <button type="button" class="sym-btn sm" id="resetBoardFrame" aria-label="重置位置与尺寸">${ICONS.reset}</button>
          </div>
        </div>
        <div class="settings-panel">
          <span class="settings-sec-title">系统与数据</span>
          <div class="setting-kv"><span>通知权限</span><button type="button" class="seg-pill setting-value" id="openNotificationSettings" aria-label="通知权限">${permission}</button></div>
          <div class="setting-kv"><span>归档自动清理</span>
            <span data-pref-slot="archivePurgeDays"></span>
          </div>
          <div class="setting-kv"><span>开机自启</span>
            <span data-pref-slot="launchAtLogin"></span>
          </div>
          <div class="setting-kv"><span>应用数据目录</span>
            <button type="button" class="sym-btn sm" id="showDataFolder" aria-label="打开应用数据目录" aria-expanded="false">${ICONS.folder}</button>
          </div>
          <div class="setting-path setting-value" id="dataFolderPath" hidden>${escapeHtml(nativeState.dataDirectory || '~/Library/Application Support/Gboard')}</div>
        </div>
        <div class="settings-panel settings-exit">
          <div class="setting-kv"><span>退出应用</span>
            <button type="button" class="sym-btn sm danger" id="exitPreview" aria-label="退出应用">${ICONS.power}</button>
          </div>
        </div>
      </div>
    </div>
  `;

  for (const group of PREF_SEGMENTS) {
    const slot = container.querySelector(`[data-pref-slot="${group.key}"]`);
    if (!slot) continue;
    const bridge = mountBaseSelectionSlot(slot, {
      kind: 'group',
      label: group.label,
      options: group.options,
      value: prefs[group.key],
      onSelect: value => nativeCommand('updatePref', { key: group.key, value }).catch(reportNativeError)
    });
    viewDisposers.push(bridge.dispose);
  }
  bindScrollEdgeFade(container.querySelector('.settings-stack'));

  const recorder = container.querySelector('#recordHotkey');
  recorder.addEventListener('click', () => {
    if (recorder.classList.contains('key-recording')) { stopHotkeyRecording(); return; }
    recorder.classList.add('key-recording');
    recorder.setAttribute('aria-pressed', 'true');
    recorder.textContent = '录制中…';
    syncTransient(stopHotkeyRecording, true);
    if (client.capabilities.nativeWindow) nativeCommand('startHotkeyCapture').catch(reportNativeError);
  });
  recorder.addEventListener('blur', () => stopHotkeyRecording());
  recorder.addEventListener('keydown', e => {
    if (client.capabilities.nativeWindow) return;
    if (!recorder.classList.contains('key-recording')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || ['Control', 'Alt', 'Shift', 'Meta', 'Dead', 'Process'].includes(e.key)) return;
    const modifiers = [e.ctrlKey && '⌃', e.altKey && '⌥', e.shiftKey && '⇧', e.metaKey && '⌘'].filter(Boolean).join('');
    const hotkey = [modifiers, e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join(' ');
    nativeCommand('capturePreviewHotkey', { hotkey }).then(() => { stopHotkeyRecording(); renderInspectorOnly(); }).catch(reportNativeError);
  });

  container.querySelector('#resetBoardFrame').addEventListener('click', onResetBoardFrame);
  const folder = container.querySelector('#showDataFolder');
  const path = container.querySelector('#dataFolderPath');
  folder.addEventListener('click', () => {
    if (client.capabilities.nativeWindow) { nativeCommand('revealDataDirectory').catch(reportNativeError); return; }
    path.hidden = !path.hidden;
    folder.setAttribute('aria-expanded', String(!path.hidden));
  });
  container.querySelector('#openNotificationSettings').addEventListener('click', () => {
    if (!client.capabilities.nativeWindow) return;
    if (nativeState.notificationPermission === 'notDetermined') nativeCommand('requestNotificationPermission').catch(reportNativeError);
    else nativeCommand('openNotificationSettings').catch(reportNativeError);
  });
  container.querySelector('#exitPreview').addEventListener('click', () => {
    if (client.capabilities.nativeWindow) { nativeCommand('quitApp').catch(reportNativeError); return; }
    onExitPreview();
  });
}

export { connectAppSettings, THEMES, motionPreference, setTheme, setReducedMotion, stopHotkeyRecording, renderSettingsView };
