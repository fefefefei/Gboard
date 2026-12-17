import { getBuckets } from './calendar.js';
import { engine } from './motion.js';
import { ui, viewState } from './state.js';
import { nativeCommand } from './native-state.js';
import { perspectiveDock } from './perspective-dock.js';
import { renderInspectorOnly } from './inspector.js';
import { createRecordCommits, eventCompletedIn, recordArchivedIn, recordPurgedFrom, recordRestoredIn } from './record-commits.js';
import { registerExitProvider } from './focus-gate.js';

let deps = {
  renderCurrentView() {},
  switchWindowView() {},
  openUnifiedEditor() {}
};

function connectRecordViews(next) {
  deps = { ...deps, ...next };
}

const RECORD_PREFIX = 'rule:';

function resolveRecord(cardId) {
  return cardId.startsWith(RECORD_PREFIX)
    ? { id: cardId.slice(RECORD_PREFIX.length), kind: 'rule' }
    : { id: cardId, kind: 'event' };
}

// 记录视角共用的写入/退场编排：确认即提交，提交终态与退场都完成才扣减反馈并刷新。
function createRecordViewController({ view, execute = (...args) => nativeCommand(...args) } = {}) {
  const commits = createRecordCommits({ execute });
  const sessions = new Map();
  let externalExit = null;

  const exitingIds = () => {
    const ids = [];
    for (const session of sessions.values()) {
      if (session.exitStarted && !session.done && !session.exitCleared) ids.push(...session.cardIds);
    }
    if (externalExit) ids.push(...externalExit.ids);
    return [...new Set(ids)];
  };

  const hasPending = () => exitingIds().length > 0;

  const refresh = () => {
    if (ui.view === view) deps.renderCurrentView();
  };

  const finish = () => {
    if (view === 'overdue' && ui.view === 'overdue' && !getBuckets().overdue.length) {
      deps.switchWindowView(perspectiveDock?.selectedKey?.() ?? 'overview');
      return;
    }
    refresh();
  };

  const settle = session => {
    if (!session.commitSettled || !session.exitSettled || session.done) return;
    session.done = true;
    sessions.delete(session.key);
    viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
    finish();
  };

  const giveUp = (session, message) => {
    if (session.done) return;
    session.done = true;
    sessions.delete(session.key);
    session.exitCleared = true;
    viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
    ui.lastAction = `error:${message}`;
    refresh();
  };

  const newSession = (key, cardIds) => ({
    key,
    cardId: cardIds[0],
    cardIds,
    commitSettled: false,
    exitStarted: false,
    exitSettled: false,
    exitSettledIds: new Set(),
    exitCleared: false,
    done: false
  });

  const markExitSettled = (session, ids) => {
    for (const id of ids) {
      if (session.cardIds.includes(id) && !session.exitSettledIds.has(id)) session.exitSettledIds.add(id);
    }
    if (session.cardIds.every(id => session.exitSettledIds.has(id))) session.exitSettled = true;
  };

  const startHold = (cardId, kind, phase) => {
    const record = resolveRecord(cardId);
    const command = kind === 'complete' ? 'completeEvent' : kind === 'archive' ? 'archiveRecord' : 'purgeRecord';
    const sessionKey = `${command}:${record.id}`;
    if (phase === 'feedback-end') {
      const session = sessions.get(sessionKey);
      if (!session || session.exitStarted || session.done) return;
      session.exitStarted = true;
      refresh();
      return;
    }
    if (sessions.has(sessionKey) || commits.pending(sessionKey)) return;
    const verify = kind === 'complete' ? eventCompletedIn : kind === 'archive' ? recordArchivedIn : recordPurgedFrom;
    const payload = { id: record.id, ...(kind === 'complete' ? {} : { kind: record.kind }) };
    const session = newSession(sessionKey, [cardId]);
    const ownsExit = commits.start({
      id: sessionKey,
      command,
      payload,
      verify: async () => verify(await execute('syncCalendar', {}), record.id),
      onCommitted: () => {
        ui.lastAction = `${command}:${cardId}`;
        session.commitSettled = true;
        settle(session);
      },
      onFailed: error => giveUp(session, error?.message || '操作失败'),
      onUnknown: () => giveUp(session, '操作结果未确认')
    });
    if (!ownsExit) return;
    viewState.confirmFeedbacks += 1;
    sessions.set(sessionKey, session);
  };

  const startRestore = cardId => {
    const record = resolveRecord(cardId);
    const sessionKey = `restoreRecord:${record.id}`;
    if (sessions.has(sessionKey) || commits.pending(sessionKey) || exitingIds().includes(cardId)) return;
    const session = newSession(sessionKey, [cardId]);
    const ownsExit = commits.start({
      id: sessionKey,
      command: 'restoreRecord',
      payload: { id: record.id, kind: record.kind },
      verify: async () => recordRestoredIn(await execute('syncCalendar', {}), record.id),
      onCommitted: () => {
        ui.lastAction = `restoreRecord:${cardId}`;
        session.commitSettled = true;
        settle(session);
      },
      onFailed: error => giveUp(session, error?.message || '恢复失败'),
      onUnknown: () => giveUp(session, '恢复结果未确认')
    });
    if (!ownsExit) return;
    viewState.confirmFeedbacks += 1;
    session.exitStarted = true;
    sessions.set(sessionKey, session);
    refresh();
  };

  const action = (cardId, kind, phase) => {
    if (kind === 'edit') {
      const record = resolveRecord(cardId);
      if (record.kind === 'rule') deps.openUnifiedEditor({ ruleId: record.id });
      else deps.openUnifiedEditor({ eventId: record.id });
      return;
    }
    if (kind === 'restore') {
      startRestore(cardId);
      return;
    }
    startHold(cardId, kind, phase);
  };

  const focus = id => {
    ui.focusedId = id;
    ui.lastAction = id ? `focus-card:${id}` : 'focus-collapse';
    engine.setActiveToken(id ? 'expand-card(240,21)' : 'collapse-card(240,21)');
    renderInspectorOnly();
  };

  const onExitSettled = ids => {
    for (const session of [...sessions.values()]) {
      if (!session.exitStarted || session.done) continue;
      markExitSettled(session, ids);
      if (session.exitSettled) settle(session);
    }
    if (externalExit) {
      for (const id of ids) externalExit.ids.delete(id);
      if (!externalExit.ids.size) {
        const { onSettled } = externalExit;
        externalExit = null;
        onSettled?.();
      }
    }
  };

  const exitAll = (ids, onSettled) => {
    if (!ids.length) {
      onSettled?.();
      return;
    }
    externalExit = { ids: new Set(ids), onSettled };
    refresh();
  };

  const teardown = () => {
    externalExit = null;
    for (const [key, session] of [...sessions]) {
      if (session.done) continue;
      session.exitSettled = true;
      session.exitCleared = true;
      if (session.commitSettled) settle(session);
      else if (!commits.pending(key)) {
        session.done = true;
        sessions.delete(key);
        viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
      }
    }
  };

  const flush = () => {
    externalExit = null;
    for (const [key, session] of [...sessions]) {
      if (session.done) continue;
      session.exitSettled = true;
      session.exitCleared = true;
      if (session.commitSettled) settle(session);
      else if (!commits.pending(key)) {
        session.done = true;
        sessions.delete(key);
        viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
      }
    }
  };

  registerExitProvider({ count: hasPending, flush });

  return { exitingIds, action, focus, onExitSettled, exitAll, teardown, flush };
}

export { connectRecordViews, createRecordViewController, resolveRecord };
