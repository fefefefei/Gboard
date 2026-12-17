import { engine } from './motion.js';
import { boardState, nativeState, viewState } from './state.js';
import { mountAppSettingsViewSlot } from '../src/components/AppSettings.jsx';
import { syncTransient, resetGlassMotion, viewDisposers } from './view-effects.js';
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

// 迁移期挂载桥（#119 收口）：App Settings 视角由 React 身份 AppSettings 渲染；
// 与旧模板同频整体重建（flushSync 保证模板之后的查询与探针看到已提交 DOM），
// 原生联动（updatePref / 快捷键录制 / 数据目录）沿用生产命令面。
let settingsViewSlot = null;
function renderSettingsView(container) {
  settingsViewSlot?.dispose();
  settingsViewSlot = null;
  if (!container || container.nodeType !== 1) return;
  const prefs = boardState.store.prefs;
  const permission = { authorized: '已授权', granted: '已授权', denied: '已拒绝', notDetermined: '未授权', default: '未授权', provisional: '已授权', ephemeral: '已授权' }[nativeState.notificationPermission || window.Notification?.permission] || '不可用';
  settingsViewSlot = mountAppSettingsViewSlot(container, {
    hotkey: prefs.hotkey,
    permissionLabel: permission,
    dataDirectory: nativeState.dataDirectory || '~/Library/Application Support/Gboard',
    prefs,
    displayGroups: PREF_SEGMENTS.filter(group => group.key === 'displayAnchor' || group.key === 'theme'),
    systemGroups: PREF_SEGMENTS.filter(group => group.key === 'archivePurgeDays' || group.key === 'launchAtLogin'),
    onPrefChange: (key, value) => nativeCommand('updatePref', { key, value }).catch(reportNativeError),
    onResetFrame: () => onResetBoardFrame(),
    onExitPreview: () => {
      if (client.capabilities.nativeWindow) nativeCommand('quitApp').catch(reportNativeError);
      else onExitPreview();
    },
    stopRecording: () => stopHotkeyRecording()
  });
  viewDisposers.push(() => {
    settingsViewSlot?.dispose();
    settingsViewSlot = null;
  });
}

export { connectAppSettings, THEMES, motionPreference, setTheme, setReducedMotion, stopHotkeyRecording, renderSettingsView };
