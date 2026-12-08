import { formatYMD } from './board-calendar.js';
import { createPreviewBoardAdapter } from './preview-board-adapter.js';

function createBoardClient({ transport, store, clock = () => new Date(), seed = () => store, resetClock = () => {}, advanceClock = () => {}, schedule = (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); } }) {
  const adapter = transport || createPreviewBoardAdapter({ store, clock });
  const listeners = new Set();
  let current = transport ? structuredClone(store) : adapter.snapshot();
  let fingerprint = JSON.stringify(current);
  let cancelDeadline = null;
  let cancelStaleRefresh = null;
  let staleRefreshSignature;
  function requestSync(delay) {
    return schedule(() => execute('syncCalendar').catch(error => {
      // 拉取失败时允许下一个权威快照重试，避免过期 buckets 永久停留
      staleRefreshSignature = undefined;
      listeners.forEach(listener => listener('operationDidFail', { message: error.message }));
    }), delay);
  }
  function scheduleRefresh() {
    if (!transport) return;
    const now = clock();
    const nowMs = now.getTime();
    const today = formatYMD(now);
    const dueTime = event => {
      const eligible = event.status === 'open' && event.kind === 'adhoc' && event.dueAt?.length > 10 && event.reopenedOn !== today;
      const time = eligible ? new Date(event.dueAt).getTime() : NaN;
      return Number.isFinite(time) ? time : null;
    };
    const upcoming = current.events.map(dueTime).filter(time => time !== null && time >= nowMs);
    cancelDeadline?.();
    cancelDeadline = upcoming.length ? requestSync(Math.min(2147483647, Math.max(1, Math.min(...upcoming) - nowMs + 1))) : null;
    const stale = (current.buckets.overviewPending ?? []).filter(event => {
      const time = dueTime(event);
      return time !== null && time < nowMs;
    });
    const signature = stale.map(event => `${event.id}:${event.dueAt}`).sort().join('|');
    if (stale.length && signature !== staleRefreshSignature) {
      staleRefreshSignature = signature;
      cancelStaleRefresh?.();
      cancelStaleRefresh = requestSync(1);
    } else if (!stale.length && cancelStaleRefresh) {
      cancelStaleRefresh();
      cancelStaleRefresh = null;
    }
  }
  async function execute(command, payload = {}) {
    if (!transport && command === 'resetPreview') { resetClock(); publish(adapter.reset(seed())); return structuredClone(current); }
    if (!transport && command === 'advancePreviewDay') { advanceClock(); command = 'syncCalendar'; }
    const result = await adapter[transport ? 'request' : 'execute'](command, payload);
    publish(result);
    return structuredClone(result?.state ? { ...current, ...result, state: current } : current);
  }
  function publish(payload) {
    const state = payload?.state || payload;
    if (!state?.tags || !state?.events || !state?.rules || !state?.prefs || !state?.buckets) return;
    const next = { ...state, tags: state.tags.map(tag => ({ ...tag, isDefault: tag.id === 'default' })) };
    const nextFingerprint = JSON.stringify(next);
    current = structuredClone(next);
    scheduleRefresh();
    if (nextFingerprint === fingerprint) return;
    fingerprint = nextFingerprint;
    listeners.forEach(listener => listener('stateDidSync', structuredClone(current)));
  }
  if (transport) transport.subscribe((event, payload) => {
    if (event === 'stateDidSync') publish(payload);
    else {
      if (event === 'hotkeyDidCapture') {
        const hotkey = typeof payload === 'string' ? payload : payload.hotkey;
        if (hotkey) publish({ ...current, prefs: { ...current.prefs, hotkey } });
      }
      listeners.forEach(listener => listener(event, payload));
    }
  });
  return {
    capabilities: Object.freeze({ nativeWindow: Boolean(transport), systemHotkey: Boolean(transport), lockedPointer: Boolean(transport), preview: !transport }),
    now: () => new Date(clock()),
    snapshot: () => structuredClone(current),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    execute,
  };
}

export { createBoardClient };
