// 浏览器预览专用调试面板（proto-bar 与状态遥测）。仅由 app.js 在非原生环境动态加载，
// 正式发行包不含本模块与面板标记。hooks 由 app.js 注入依赖其模块内状态的演示操作。
import { engine, syncFadeVar } from '../modules/motion.js';
import { boardState, ui } from '../modules/state.js';
import { THEMES, setReducedMotion } from '../modules/app-settings.js';
import { nativeCommand, reportNativeError } from '../modules/native-state.js';
import { renderInspectorOnly } from '../modules/inspector.js';
import { boardWindow } from '../modules/desktop-board.js';
import { focusDeck } from '../modules/focus-card.js';

const CHROME_HTML = `
  <section id="stateInspector" class="state-inspector">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
      <strong>Gboard State &amp; Spring Telemetry</strong>
      <span id="telemetryToken" class="tabular" style="font-family:var(--mono);color:var(--muted);">idle</span>
    </div>
    <div class="telemetry-grid tabular">
      <div class="telemetry-box"><div class="telemetry-k">Active View</div><div class="telemetry-v" id="telView">overview</div></div>
      <div class="telemetry-box"><div class="telemetry-k">Focus Card</div><div class="telemetry-v" id="telFocus">none</div></div>
      <div class="telemetry-box"><div class="telemetry-k">Perspective Dock</div><div class="telemetry-v" id="telSwitcher">48 / 0</div></div>
      <div class="telemetry-box"><div class="telemetry-k">逾期 / 今日待办 / 今日已完成 / 未来</div><div class="telemetry-v" id="telCounts">—</div></div>
    </div>
    <pre id="stateJson" class="state-pre"></pre>
  </section>

  <div class="proto-bar">
    <button class="proto-chip" id="btnSlowMo">0.25× 慢放</button>
    <button class="proto-chip" id="btnReduceMotion">减弱动效</button>
    <button class="proto-chip" id="btnTheme">深色壁纸</button>
    <button class="proto-chip" id="btnToggleOverdueDemo">清空逾期</button>
    <button class="proto-chip" id="btnNextDay">次日</button>
    <button class="proto-chip" id="btnInspector">State</button>
    <button class="proto-chip" id="btnReset">重置数据</button>
    <button class="proto-chip" id="btnResumePreview" hidden>打开 Gboard</button>
  </div>
`;

export function installPreviewChrome({ resetDemoData, nextPreviewDay }) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('preview.css', import.meta.url).href;
  document.head.append(link);
  document.body.insertAdjacentHTML('beforeend', CHROME_HTML);

  document.getElementById('btnSlowMo').addEventListener('click', e => {
    engine.setDebugClock({ timeScale: engine.timeScale === 1 ? 0.25 : 1 });
    syncFadeVar();
    e.currentTarget.classList.toggle('on', engine.timeScale < 1);
    renderInspectorOnly();
  });
  document.getElementById('btnReduceMotion').addEventListener('click', () => setReducedMotion(!engine.reduceMotion));
  document.getElementById('btnTheme').addEventListener('click', () => {
    const idx = THEMES.findIndex(([key]) => key === boardState.store.prefs.theme);
    nativeCommand('updatePref', { key: 'theme', value: THEMES[(idx + 1) % THEMES.length][0] }).catch(reportNativeError);
  });
  document.getElementById('btnToggleOverdueDemo').addEventListener('click', () => {
    nativeCommand('demoOverdue').catch(reportNativeError);
  });
  document.getElementById('btnInspector').addEventListener('click', e => {
    ui.inspectorOpen = !ui.inspectorOpen;
    e.currentTarget.classList.toggle('on', ui.inspectorOpen);
    renderInspectorOnly();
  });
  document.getElementById('btnReset').addEventListener('click', () => resetDemoData?.());
  document.getElementById('btnNextDay').addEventListener('click', () => nextPreviewDay?.());
  document.getElementById('btnResumePreview').addEventListener('click', e => {
    e.currentTarget.hidden = true;
    boardWindow.hidden = false;
    focusDeck.remeasureTargets();
  });

  document.getElementById('btnTheme').textContent =
    THEMES.find(([key]) => key === boardState.store.prefs.theme)[1];
  document.getElementById('btnReduceMotion').classList.toggle('on', engine.reduceMotion);
}
