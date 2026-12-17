import { createElement } from 'react';
import { getBuckets } from './calendar.js';
import { engine } from './motion.js';
import { ui, viewState } from './state.js';
import { focusDeck, setActiveCol } from './focus-card.js';
import { nativeCommand } from './native-state.js';
import { createRecordCommits, eventCompletedIn, recordArchivedIn, recordRestoredIn } from './record-commits.js';
import { renderInspectorOnly } from './inspector.js';
import { viewDisposers } from './view-effects.js';
import { mountViewSlot } from '../src/components/viewSlot.js';
import { Overview } from '../src/components/Overview.jsx';

const OVERVIEW_COLUMNS = { pending: '今日待办', completed: '今日已完成' };
const PENDING_TIERS = [
  { key: 'today', context: 'overview' },
  { key: 'anytime', context: 'overview' },
  { key: 'future', context: 'overview-future' }
];

let onRenderCurrentView;
let onOpenUnifiedEditor;

function connectOverview({ renderCurrentView, openUnifiedEditor }) {
  onRenderCurrentView = renderCurrentView;
  onOpenUnifiedEditor = openUnifiedEditor;
}

let overviewSlot = null;
const overviewColumnRef = { current: null };
// 写入契约（ADR-0006）：打卡/归档确认即提交，反馈窗口走完再补位退场，提交终态与退场
// 都完成才收尾渲染；明确失败立即恢复并放弃退场。退场改由 React 切片编排后，未决退场
// 经 focusDeck.registerExternalExits 并入公共闸门，换栏编排经 registerColumnSwitch 委托。
let controller = null;

function overviewController() {
  if (controller) return controller;
  controller = {
    commits: createRecordCommits({ execute: nativeCommand }),
    exiting: [],
    exitingRail: [],
    sessions: new Map()
  };
  focusDeck.registerExternalExits({
    count: () => controller.exiting.length,
    flush: () => {
      // pagehide 强制收口：未决退场按已收口结算，提交会话随后由写入契约收尾
      controller.exiting = [];
      for (const session of controller.sessions.values()) {
        if (session.ownsExit && !session.exitSettled && !session.done) session.exitSettled = true;
      }
      settleSessions();
    }
  });
  focusDeck.registerColumnSwitch(col => overviewColumnRef.current?.switchColumns(col));
  return controller;
}

// 收口全部可收口会话：提交终态与退场都完成时恰一次扣减反馈并触发收尾渲染
function settleSessions() {
  if (!controller) return;
  for (const [key, session] of [...controller.sessions]) {
    if (!session.commitSettled || !session.exitSettled || session.done) continue;
    session.done = true;
    controller.sessions.delete(key);
    controller.exiting = controller.exiting.filter(id => id !== session.cardId);
    viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
    onRenderCurrentView();
  }
}

function giveUp(sessionKey, message) {
  const session = controller.sessions.get(sessionKey);
  if (!session || session.done) return;
  session.done = true;
  controller.sessions.delete(sessionKey);
  controller.exiting = controller.exiting.filter(id => id !== session.cardId);
  viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
  ui.lastAction = `error:${message}`;
  onRenderCurrentView();
}

function startHoldSession(cardId, kind, phase) {
  const ctrl = overviewController();
  const command = kind === 'complete' ? 'completeEvent' : 'archiveRecord';
  const sessionKey = `${command}:${cardId}`;
  if (phase === 'confirm') {
    const session = { cardId, ownsExit: false, commitSettled: false, exitSettled: false, done: false };
    // 反馈计数只在提交身份成立时入账：同记录提交中再确认不叠加（否则计数永不回落）
    session.ownsExit = ctrl.commits.start({
      id: sessionKey,
      command,
      payload: { id: cardId, ...(command === 'completeEvent' ? {} : { kind: cardId.startsWith('rule:') ? 'rule' : 'event' }) },
      verify: kind === 'complete'
        ? async () => eventCompletedIn(await nativeCommand('syncCalendar', {}), cardId)
        : async () => recordArchivedIn(await nativeCommand('syncCalendar', {}), cardId),
      onCommitted: () => { ui.lastAction = `${command}:${cardId}`; session.commitSettled = true; settleSessions(); },
      onFailed: error => giveUp(sessionKey, error?.message || '操作失败'),
      onUnknown: () => giveUp(sessionKey, '操作结果未确认')
    });
    if (session.ownsExit) viewState.confirmFeedbacks += 1;
    ctrl.sessions.set(sessionKey, session);
    return;
  }
  // phase === 'feedback-end'：确认反馈窗口走完，开始补位退场（退场稳定后经 onExitSettled 收口）
  const session = ctrl.sessions.get(sessionKey);
  if (!session?.ownsExit || session.exitSettled) return;
  ctrl.exiting = [...new Set([...ctrl.exiting, cardId])];
  renderOverview(viewState.activePane);
}

function restoreSession(cardId) {
  const ctrl = overviewController();
  const sessionKey = `restoreRecord:${cardId}`;
  if (ctrl.commits.pending(sessionKey) || ctrl.exiting.includes(cardId)) return;
  const session = { cardId, ownsExit: true, commitSettled: false, exitSettled: false, done: false };
  viewState.confirmFeedbacks += 1;
  ctrl.sessions.set(sessionKey, session);
  ctrl.commits.start({
    id: sessionKey,
    command: 'restoreRecord',
    payload: { id: cardId, kind: cardId.startsWith('rule:') ? 'rule' : 'event' },
    verify: async () => recordRestoredIn(await nativeCommand('syncCalendar', {}), cardId),
    onCommitted: () => { ui.lastAction = `restoreRecord:${cardId}`; session.commitSettled = true; settleSessions(); },
    onFailed: error => giveUp(sessionKey, error?.message || '恢复失败'),
    onUnknown: () => giveUp(sessionKey, '恢复结果未确认')
  });
  // 恢复点击即确认并立即提交，补位退场并行（生产 restoreCommit 同构）
  ctrl.exiting = [...new Set([...ctrl.exiting, cardId])];
  renderOverview(viewState.activePane);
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

function onCardAction(cardId, kind, phase) {
  if (kind === 'edit') {
    const card = buildDetailCards().find(entry => entry.id === cardId);
    if (card?.record) onOpenUnifiedEditor(card.record.schedule ? { ruleId: card.record.id } : { eventId: card.record.id });
    return;
  }
  if (kind === 'restore') {
    restoreSession(cardId);
    return;
  }
  startHoldSession(cardId, kind, phase);
}

function onDeckFocus(id) {
  ui.focusedId = id;
  ui.lastAction = id ? `focus-card:${id}` : 'focus-collapse';
  engine.setActiveToken(id ? 'expand-card(240,21)' : 'collapse-card(240,21)');
  renderInspectorOnly();
}

function renderOverview(container) {
  if (!container || container.nodeType !== 1) return;
  const ctrl = overviewController();
  const buckets = getBuckets();
  const showingPending = ui.activeCol === 'pending';
  const railKey = showingPending ? 'completed' : 'pending';
  const props = {
    activeCol: ui.activeCol,
    railKey,
    railLabel: OVERVIEW_COLUMNS[railKey],
    railCards: (showingPending ? buckets.completed : buckets.pending).map(ev => ({ id: ev.id, tagId: ev.tagId })),
    railExitingIds: ctrl.exitingRail,
    detailCards: buildDetailCards(),
    exitingIds: ctrl.exiting,
    onToggleRail: keepFocus => {
      // 生产 setActiveCol：pendingExits/原生变更时经 deferredColumn 延迟，聚焦收起与
      // railPress 冲量留在生产函数；换栏编排经注册委托由 Overview 切片执行。
      setActiveCol(railKey, keepFocus);
    },
    onColumnChange: col => {
      // 旧栏互补集合减去新栏互补集合即为滑出卡：数据未动，纯视角视觉退场
      const previousRailIds = railIdsOf(ui.activeCol === 'pending' ? 'completed' : 'pending');
      ui.activeCol = col;
      const nextRailIds = railIdsOf(ui.activeCol === 'pending' ? 'completed' : 'pending');
      ctrl.exitingRail = previousRailIds.filter(id => !nextRailIds.includes(id));
      renderOverview(viewState.activePane);
    },
    onRailExitSettled: () => {
      ctrl.exitingRail = [];
      renderOverview(viewState.activePane);
    },
    onAction: onCardAction,
    onFocusChange: onDeckFocus,
    onExitSettled: ids => {
      for (const session of controller.sessions.values()) {
        if (ids.includes(session.cardId)) session.exitSettled = true;
      }
      settleSessions();
    }
  };
  if (!overviewSlot || overviewSlot.container !== container) {
    overviewSlot?.dispose();
    overviewSlot = {
      ...mountViewSlot(container, createElement(Overview, { ref: overviewColumnRef, ...props })),
      container
    };
    viewDisposers.push(() => {
      if (viewState.activePane === container) return;
      overviewSlot?.dispose();
      overviewSlot = null;
    });
  } else {
    overviewSlot.render(createElement(Overview, { ref: overviewColumnRef, ...props }));
  }
}

export { connectOverview, renderOverview };
