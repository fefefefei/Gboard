import { formatYMD } from './board-calendar.js';
import { createPreviewBoardAdapter } from './preview-board-adapter.js';

function createBoardClient({ transport, store, clock = () => new Date(), seed = () => store, resetClock = () => {}, advanceClock = () => {}, schedule = (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); } }) {
  const adapter = transport || createPreviewBoardAdapter({ store, clock });
  const listeners = new Set();
  let current = transport ? structuredClone(store) : adapter.snapshot();
  let fingerprint = JSON.stringify(current);
  let cancelDeadline;
  function scheduleDeadline() {
    if (!transport) return;
    cancelDeadline?.();
    cancelDeadline = null;
    const now = clock();
    const deadlines = current.events.filter(event => event.status === 'open' && event.kind === 'adhoc' && event.dueAt?.length > 10 && event.reopenedOn !== formatYMD(now))
      .map(event => new Date(event.dueAt).getTime()).filter(time => Number.isFinite(time) && time >= now.getTime());
    if (!deadlines.length) return;
    const delay = Math.min(2147483647, Math.max(1, Math.min(...deadlines) - now.getTime() + 1));
    cancelDeadline = schedule(() => execute('syncCalendar').catch(error => {
      listeners.forEach(listener => listener('operationDidFail', { message: error.message }));
    }), delay);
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
    scheduleDeadline();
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
