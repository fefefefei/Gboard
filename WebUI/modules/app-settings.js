import { engine } from './motion.js';
import { boardState, nativeState, viewState } from './state.js';
import { escapeHtml } from './event-note.js';
import { ICONS } from './icons.js';
import { bindScrollEdgeFade, mountElasticSegmented, syncTransient, resetGlassMotion } from './view-effects.js';
import { isNative } from './environment.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { syncCalendar } from './calendar.js';
import { renderInspectorOnly } from './inspector.js';

let onResetBoardFrame;
let onExitPreview;

function connectAppSettings({ resetBoardFrame, exitPreview }) {
  onResetBoardFrame = resetBoardFrame;
  onExitPreview = exitPreview;
}

const THEMES = [['system', '跟随系统'], ['dark', '深色'], ['light', '浅色']];
const systemLight = matchMedia('(prefers-color-scheme: light)');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');

function setReducedMotion(on) {
  engine.reduceMotion = on;
  if (on) resetGlassMotion();
  document.body.classList.toggle('reduce-motion', on);
  document.getElementById('btnReduceMotion').classList.toggle('on', on);
  renderInspectorOnly();
}

let themeApplied = false;
let themeFadeTimer;

function setTheme(id) {
  boardState.store.prefs.theme = id;
  const resolved = id === 'system' ? (nativeState.systemAppearance || (systemLight.matches ? 'light' : 'dark')) : id;
  document.getElementById('btnTheme').textContent = THEMES.find(([key]) => key === id)[1];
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
  if (notifyNative && isNative) nativeCommand('cancelHotkeyCapture').catch(reportNativeError);
  recorder.classList.remove('key-recording');
  recorder.setAttribute('aria-pressed', 'false');
  recorder.textContent = boardState.store.prefs.hotkey;
}

function renderSettingsView(container) {
  const prefs = boardState.store.prefs;
  const permission = { authorized: '已授权', granted: '已授权', denied: '已拒绝', notDetermined: '未授权', default: '未授权', provisional: '已授权', ephemeral: '已授权' }[nativeState.notificationPermission || window.Notification?.permission] || '不可用';
  const segment = (key, values, label) => `<div class="seg-pills" role="group" aria-label="${label}">${values.map(([value, text]) =>
    `<button type="button" class="seg-pill ${prefs[key] === value ? 'on' : ''}" data-pref="${key}" data-value="${value}" aria-pressed="${prefs[key] === value}">${text}</button>`).join('')}</div>`;
  container.innerHTML = `
    <div class="subview-card" data-module="app-settings">
      <div class="settings-stack" data-scroll="settings">
        <div class="settings-panel">
          <span class="settings-sec-title">外观与窗口</span>
          <div class="setting-kv"><span>全局快捷键</span>
            <button type="button" class="seg-pill on tabular" id="recordHotkey" aria-label="录制全局快捷键">${escapeHtml(prefs.hotkey)}</button>
          </div>
          <div class="setting-kv"><span>显示位置</span>
            ${segment('displayAnchor', [['常驻显示器', '常驻显示器'], ['当前光标屏', '当前光标屏']], '显示位置')}
          </div>
          <div class="setting-kv"><span>外观</span>${segment('theme', THEMES, '外观')}</div>
          <div class="setting-kv"><span>重置位置与尺寸</span>
            <button type="button" class="sym-btn sm" id="resetBoardFrame" aria-label="重置位置与尺寸">${ICONS.reset}</button>
          </div>
        </div>
        <div class="settings-panel">
          <span class="settings-sec-title">系统与数据</span>
          <div class="setting-kv"><span>通知权限</span><button type="button" class="seg-pill setting-value" id="openNotificationSettings" aria-label="通知权限">${permission}</button></div>
          <div class="setting-kv"><span>归档自动清理</span>
            ${segment('archivePurgeDays', [[0, '手动'], [14, '14 天'], [30, '30 天']], '归档自动清理')}
          </div>
          <div class="setting-kv"><span>开机自启</span>
            ${segment('launchAtLogin', [[false, '关'], [true, '开']], '开机自启')}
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

  container.querySelectorAll('.seg-pills').forEach(mountElasticSegmented);
  bindScrollEdgeFade(container.querySelector('.settings-stack'));
  container.querySelectorAll('[data-pref]').forEach(btn => btn.addEventListener('click', () => {
    const key = btn.dataset.pref;
    const value = btn.dataset.value;
    if (isNative) {
      nativeCommand('updatePref', { key, value: key === 'displayAnchor' || key === 'theme' ? value : JSON.parse(value) }).catch(reportNativeError);
      return;
    }
    if (key === 'theme') setTheme(value);
    else prefs[key] = key === 'displayAnchor' ? value : JSON.parse(value);
    const group = btn.closest('.seg-pills');
    group.querySelectorAll('[data-pref]').forEach(item => {
      item.classList.toggle('on', item === btn);
      item.setAttribute('aria-pressed', String(item === btn));
    });
    group._syncElastic?.(false);
    if (key === 'archivePurgeDays') syncCalendar();
    renderInspectorOnly();
  }));

  const recorder = container.querySelector('#recordHotkey');
  recorder.addEventListener('click', () => {
    if (recorder.classList.contains('key-recording')) { stopHotkeyRecording(); return; }
    recorder.classList.add('key-recording');
    recorder.setAttribute('aria-pressed', 'true');
    recorder.textContent = '录制中…';
    syncTransient(stopHotkeyRecording, true);
    if (isNative) nativeCommand('startHotkeyCapture').catch(reportNativeError);
  });
  recorder.addEventListener('blur', () => stopHotkeyRecording());
  recorder.addEventListener('keydown', e => {
    if (isNative) return;
    if (!recorder.classList.contains('key-recording')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || ['Control', 'Alt', 'Shift', 'Meta', 'Dead', 'Process'].includes(e.key)) return;
    const modifiers = [e.ctrlKey && '⌃', e.altKey && '⌥', e.shiftKey && '⇧', e.metaKey && '⌘'].filter(Boolean).join('');
    prefs.hotkey = [modifiers, e.code === 'Space' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join(' ');
    stopHotkeyRecording();
    renderInspectorOnly();
  });

  container.querySelector('#resetBoardFrame').addEventListener('click', onResetBoardFrame);
  const folder = container.querySelector('#showDataFolder');
  const path = container.querySelector('#dataFolderPath');
  folder.addEventListener('click', () => {
    if (isNative) { nativeCommand('revealDataDirectory').catch(reportNativeError); return; }
    path.hidden = !path.hidden;
    folder.setAttribute('aria-expanded', String(!path.hidden));
  });
  container.querySelector('#openNotificationSettings').addEventListener('click', () => {
    if (!isNative) return;
    if (nativeState.notificationPermission === 'notDetermined') nativeCommand('requestNotificationPermission').catch(reportNativeError);
    else nativeCommand('openNotificationSettings').catch(reportNativeError);
  });
  container.querySelector('#exitPreview').addEventListener('click', () => {
    if (isNative) { nativeCommand('quitApp').catch(reportNativeError); return; }
    onExitPreview();
  });
}

export { connectAppSettings, THEMES, motionPreference, setTheme, setReducedMotion, stopHotkeyRecording, renderSettingsView };
