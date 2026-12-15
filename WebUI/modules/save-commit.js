// 依据 ADR-0006：同一意图重试保持操作身份，提交结果区分提交中/成功/明确未写入/结果未知
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_AUTO_ATTEMPTS = 2;

function defaultSchedule(callback, delay) {
  const timer = setTimeout(callback, delay);
  return () => clearTimeout(timer);
}

function createSaveCommit({ send, verify = null, onStateChange = null, timeoutMs = DEFAULT_TIMEOUT_MS, schedule = defaultSchedule } = {}) {
  let state = 'idle';
  let attempts = 0;
  let attemptToken = 0;
  let cancelTimeout = null;

  function settle(next, error) {
    cancelTimeout?.();
    cancelTimeout = null;
    state = next;
    onStateChange?.(next, error ? { error } : {});
  }

  function clearTimer() {
    cancelTimeout?.();
    cancelTimeout = null;
  }

  function submit() {
    attempts += 1;
    const token = ++attemptToken;
    state = 'submitting';
    onStateChange?.('submitting', {});
    clearTimer();
    cancelTimeout = schedule(() => { void handleTimeout(token); }, timeoutMs);
    send().then(
      () => { if (token === attemptToken) settle('committed'); },
      error => { if (token === attemptToken) settle('failed', error); }
    );
  }

  async function handleTimeout(token) {
    if (token !== attemptToken) return;
    cancelTimeout = null;
    state = 'unknown';
    onStateChange?.('unknown', { interim: true });
    let written;
    try {
      written = verify ? Boolean(await verify()) : false;
    } catch {
      written = null;
    }
    if (token !== attemptToken) return;
    if (written === true) return settle('committed');
    if (written === false) {
      if (attempts < MAX_AUTO_ATTEMPTS) return submit();
      return settle('failed');
    }
    if (attempts < MAX_AUTO_ATTEMPTS) return submit();
    return settle('unknown');
  }

  return {
    get state() { return state; },
    start() {
      if (state !== 'idle') return;
      attempts = 0;
      submit();
    },
    retry() {
      if (state !== 'failed' && state !== 'unknown') return;
      attempts = 0;
      submit();
    }
  };
}

export { createSaveCommit };
