import { getBuckets } from './calendar.js';
import { engine } from './motion.js';
import { nativeState, railPress, ui, viewState } from './state.js';
import { renderInspectorOnly } from './inspector.js';
import { hasPendingExits, registerExitProvider } from './focus-gate.js';
import { connectRecordViews, createRecordViewController } from './record-view.js';

const OVERVIEW_COLUMNS = { pending: '今日待办', completed: '今日已完成' };
const PENDING_TIERS = [
  { key: 'today', context: 'overview' },
  { key: 'anytime', context: 'overview' },
  { key: 'future', context: 'overview-future' }
];

let onRenderCurrentView = () => {};
let controller = null;
let railExiting = [];
const overviewColumnRef = { current: null };

function overviewController() {
  if (controller) return controller;
  controller = createRecordViewController({ view: 'overview' });
  registerExitProvider({
    count: () => railExiting.length,
    flush: () => { railExiting = []; }
  });
  return controller;
}

function connectOverview({ renderCurrentView, openUnifiedEditor }) {
  onRenderCurrentView = renderCurrentView;
  connectRecordViews({ renderCurrentView, openUnifiedEditor });
  overviewController();
}

function railIdsOf(col) {
  const buckets = getBuckets();
  return (col === 'pending' ? buckets.pending : buckets.completed).map(ev => ev.id);
}

function buildDetailCards() {
  const buckets = getBuckets();
  const showingPending = ui.activeCol === 'pending';
  const tiers = showingPending
    ? PENDING_TIERS.map(tier => ({ records: buckets[tier.key], context: tier.context }))
    : [{ records: buckets.completed, context: 'overview' }];
  const cards = [];
  let firstTier = true;
  for (const tier of tiers) {
    if (!tier.records.length) continue;
    if (!firstTier) cards.push({ id: `tier-divider-${cards.length}`, divider: true });
    firstTier = false;
    for (const record of tier.records) {
      cards.push({ id: `${record.schedule ? 'rule:' : ''}${record.id}`, record, context: tier.context });
    }
  }
  return cards;
}

function renderOverview() {
  if (ui.view === 'overview') onRenderCurrentView?.();
}

function overviewViewProps() {
  const ctrl = overviewController();
  const buckets = getBuckets();
  const showingPending = ui.activeCol === 'pending';
  const railKey = showingPending ? 'completed' : 'pending';
  return {
    ref: overviewColumnRef,
    activeCol: ui.activeCol,
    railKey,
    railLabel: OVERVIEW_COLUMNS[railKey],
    railCards: (showingPending ? buckets.completed : buckets.pending).map(ev => ({ id: ev.id, tagId: ev.tagId })),
    railExitingIds: railExiting,
    detailCards: buildDetailCards(),
    exitingIds: ctrl.exitingIds(),
    onToggleRail: keepFocus => setActiveCol(railKey, keepFocus),
    onColumnChange: col => {
      // 旧栏互补集合减去新栏互补集合即为滑出卡：数据未动，纯视角视觉退场
      const previousRailIds = railIdsOf(ui.activeCol === 'pending' ? 'completed' : 'pending');
      ui.activeCol = col;
      const nextRailIds = railIdsOf(ui.activeCol === 'pending' ? 'completed' : 'pending');
      railExiting = previousRailIds.filter(id => !nextRailIds.includes(id));
      renderOverview();
    },
    onRailExitSettled: () => {
      railExiting = [];
      renderOverview();
    },
    onAction: ctrl.action,
    onFocusChange: ctrl.focus,
    onExitSettled: ctrl.onExitSettled,
    onTeardown: () => {
      railExiting = [];
      ctrl.teardown();
    }
  };
}

function setActiveCol(col, keepFocus) {
  if (hasPendingExits() || nativeState.nativeMutationCount) { viewState.deferredColumn = { col, keepFocus }; return; }
  if (ui.activeCol === col) return;
  railPress.retarget(1, { velocity: railPress.v - 0.7 });
  overviewColumnRef.current?.switchColumns(col);
  if (keepFocus) viewState.activePane?.querySelector('.compressed')?.focus({ preventScroll: true });
  engine.setActiveToken('column-fall(260,24)');
  ui.lastAction = `focus-col:${col}`;
  renderInspectorOnly();
}

export { connectOverview, overviewViewProps, renderOverview, setActiveCol };
