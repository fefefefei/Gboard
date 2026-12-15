import { boardState, ui } from './state.js';
import { engine } from './motion.js';
import { getBuckets } from './calendar.js';

let getDockTelemetry;

function connectInspector({ dockTelemetry }) {
  getDockTelemetry = dockTelemetry;
}

function updateTelemetryLive() {
  if (!ui.inspectorOpen) return;
  const token = document.getElementById('telemetryToken');
  const switcher = document.getElementById('telSwitcher');
  if (!token || !switcher) return;
  token.textContent = engine.activeToken;
  const st = getDockTelemetry();
  switcher.textContent = `${st.w.toFixed(0)} / ${st.stripX.toFixed(0)} (${st.expanded ? 'open' : '1-icon'})`;
}

function renderInspectorOnly() {
  const panel = document.getElementById('stateInspector');
  if (!panel) return;
  panel.classList.toggle('open', ui.inspectorOpen);
  if (!ui.inspectorOpen) return;
  const b = getBuckets();
  document.getElementById('telView').textContent = ui.view;
  document.getElementById('telFocus').textContent = ui.focusedId || 'none';
  document.getElementById('telCounts').textContent = `${b.overdue.length} / ${b.pending.length} / ${b.completed.length} / ${b.future.length}`;
  updateTelemetryLive();
  document.getElementById('stateJson').textContent = JSON.stringify({
    view: ui.view,
    focusedId: ui.focusedId,
    prefs: boardState.store.prefs,
    lastAction: ui.lastAction,
    tags: boardState.store.tags,
    rules: boardState.store.rules,
    events: boardState.store.events
  }, null, 2);
}

export { connectInspector, updateTelemetryLive, renderInspectorOnly };
