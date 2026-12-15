import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaveCommit } from '../../WebUI/modules/save-commit.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

function fakeClock() {
  const timers = [];
  const schedule = (callback, delay) => {
    const timer = { callback, delay, cancelled: false, fire: async () => { if (!timer.cancelled) await callback(); } };
    timers.push(timer);
    return () => { timer.cancelled = true; };
  };
  return { schedule, timers };
}

test('a confirmed save starts one submission immediately and settles as committed', async () => {
  const clock = fakeClock();
  const sends = [];
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return Promise.resolve(); },
    schedule: clock.schedule
  });
  commit.start();
  assert.equal(commit.state, 'submitting');
  await flush();
  assert.equal(commit.state, 'committed');
  assert.equal(sends.length, 1);
  assert.equal(clock.timers[0].cancelled, true);
});

test('duplicate submissions of the same intent are blocked while one is in flight', async () => {
  const clock = fakeClock();
  const sends = [];
  let settle;
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return new Promise(resolve => { settle = resolve; }); },
    schedule: clock.schedule
  });
  commit.start();
  commit.start();
  commit.retry();
  assert.equal(commit.state, 'submitting');
  assert.equal(sends.length, 1);
  settle();
  await flush();
  assert.equal(commit.state, 'committed');
});

test('a definite failure restores retryability and reuses the same send identity', async () => {
  const clock = fakeClock();
  const sends = [];
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return Promise.reject(new Error('bridge unavailable')); },
    schedule: clock.schedule
  });
  commit.start();
  await flush();
  assert.equal(commit.state, 'failed');
  commit.retry();
  await flush();
  assert.equal(commit.state, 'failed');
  assert.deepEqual(sends, ['same-payload', 'same-payload']);
});

test('retrying from a definite failure keeps the operation identity until committed', async () => {
  const clock = fakeClock();
  const sends = [];
  let failNext = true;
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return failNext ? Promise.reject(new Error('lost')) : Promise.resolve(); },
    verify: async () => false,
    schedule: clock.schedule
  });
  commit.start();
  await flush();
  assert.equal(commit.state, 'failed');
  failNext = false;
  commit.retry();
  await flush();
  assert.equal(commit.state, 'committed');
  assert.deepEqual(sends, ['same-payload', 'same-payload']);
});

test('a timed out reply is resolved by verifying the authoritative result', async () => {
  const clock = fakeClock();
  const sends = [];
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return new Promise(() => {}); },
    verify: async () => true,
    schedule: clock.schedule
  });
  commit.start();
  await clock.timers[0].fire();
  assert.equal(commit.state, 'committed');
  assert.equal(sends.length, 1);
});

test('a timeout with no authoritative record retries once with the same identity and commits', async () => {
  const clock = fakeClock();
  const sends = [];
  let settle;
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return new Promise(resolve => { settle = resolve; }); },
    verify: async () => false,
    schedule: clock.schedule
  });
  commit.start();
  await clock.timers[0].fire();
  assert.equal(commit.state, 'submitting');
  assert.equal(sends.length, 2);
  settle();
  await flush();
  assert.equal(commit.state, 'committed');
});

test('after the automatic retry times out twice a proven unwritten result settles as failed', async () => {
  const clock = fakeClock();
  const sends = [];
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return new Promise(() => {}); },
    verify: async () => false,
    schedule: clock.schedule
  });
  commit.start();
  await clock.timers[0].fire();
  await clock.timers[1].fire();
  assert.equal(commit.state, 'failed');
  assert.equal(sends.length, 2);
});

test('a result that stays unknowable after the retry settles as unknown without waiting forever', async () => {
  const clock = fakeClock();
  const sends = [];
  const commit = createSaveCommit({
    send: () => { sends.push('same-payload'); return new Promise(() => {}); },
    verify: async () => { throw new Error('verify lost'); },
    schedule: clock.schedule
  });
  commit.start();
  await clock.timers[0].fire();
  await clock.timers[1].fire();
  assert.equal(commit.state, 'unknown');
  assert.equal(sends.length, 2);
  assert.equal(clock.timers.length, 2);
});

test('a stale reply arriving after a retry settled cannot overwrite the newer state', async () => {
  const clock = fakeClock();
  const pending = [];
  const states = [];
  const commit = createSaveCommit({
    send: () => new Promise(resolve => { pending.push(resolve); }),
    verify: async () => false,
    onStateChange: state => states.push(state),
    schedule: clock.schedule
  });
  commit.start();
  await clock.timers[0].fire();
  pending[1]();
  await flush();
  assert.equal(commit.state, 'committed');
  pending[0]();
  await flush();
  assert.equal(commit.state, 'committed');
  assert.deepEqual(states, ['submitting', 'unknown', 'submitting', 'committed']);
});

test('unrelated commits proceed independently while one is stuck in flight', async () => {
  const clock = fakeClock();
  const stuck = createSaveCommit({ send: () => new Promise(() => {}), verify: async () => { throw new Error('lost'); }, schedule: clock.schedule });
  const sends = [];
  const healthy = createSaveCommit({ send: () => { sends.push(1); return Promise.resolve(); }, schedule: clock.schedule });
  stuck.start();
  healthy.start();
  await flush();
  assert.equal(healthy.state, 'committed');
  assert.equal(stuck.state, 'submitting');
  await clock.timers[0].fire();
  assert.equal(stuck.state, 'submitting');
  assert.equal(healthy.state, 'committed');
  assert.equal(clock.timers.length, 3);
});
