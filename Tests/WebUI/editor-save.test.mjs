import test from 'node:test';
import assert from 'node:assert/strict';
import { startEditorSave } from '../../WebUI/modules/editor-save.js';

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

function harness({ send, verify } = {}, { editorOpen = () => true } = {}) {
  const clock = fakeClock();
  const observed = { sends: [], navigations: [], errors: [], busy: [] };
  const draft = { commit: null };
  const start = (prepared) => startEditorSave({
    draft,
    prepared: prepared || { command: 'saveEvent', payload: { event: { id: 'one', title: 'Read' } }, target: 'overview' },
    send: send || (() => { observed.sends.push(1); return new Promise(() => {}); }),
    verify,
    editorOpen,
    onNavigate: target => observed.navigations.push(target),
    onError: message => observed.errors.push(message),
    onBusyChange: busy => observed.busy.push(busy),
    schedule: clock.schedule
  });
  return { clock, observed, start };
}

test('a confirmed editor save submits once and reports busy until it settles', async () => {
  let settle;
  const { observed, start } = harness({ send: () => { observed.sends.push(1); return new Promise(resolve => { settle = resolve; }); } });
  const proceed = start();
  assert.equal(proceed, true);
  assert.deepEqual(observed.busy, [true]);
  assert.equal(observed.sends.length, 1);
  start();
  assert.equal(observed.sends.length, 1);
  settle();
  await flush();
  assert.deepEqual(observed.busy, [true, false]);
});

test('a committed save navigates only while the editor still shows the submitted draft', async () => {
  let settle;
  let open = true;
  const { observed, start } = harness({ send: () => new Promise(resolve => { settle = resolve; }) }, { editorOpen: () => open });
  start({ command: 'saveEvent', payload: { event: { id: 'one', title: 'Read' } }, target: 'plans' });
  open = false;
  settle();
  await flush();
  assert.deepEqual(observed.navigations, []);
  assert.deepEqual(observed.busy, [true, false]);
});

test('a committed save keeps the editor closed path free of navigation when the user left', async () => {
  let settle;
  let open = true;
  const { observed, start } = harness({ send: () => new Promise(resolve => { settle = resolve; }) }, { editorOpen: () => open });
  start();
  settle();
  await flush();
  assert.deepEqual(observed.navigations, ['overview']);
});

test('a definite failure restores editing with the native error and allows an immediate retry', async () => {
  let attempt = 0;
  const { observed, start } = harness({ send: () => { attempt += 1; return attempt === 1 ? Promise.reject(new Error('A title is required')) : Promise.resolve(); } });
  start();
  await flush();
  assert.deepEqual(observed.errors, ['A title is required']);
  assert.deepEqual(observed.busy, [true, false]);
  const proceed = start();
  assert.equal(proceed, true);
  await flush();
  assert.deepEqual(observed.navigations, ['overview']);
});

test('an unknown result after timeout verification surfaces an unconfirmed feedback', async () => {
  const { observed, start, clock } = harness({ verify: async () => { throw new Error('lost'); } });
  start();
  await clock.timers[0].fire();
  await clock.timers[1].fire();
  assert.deepEqual(observed.errors, ['保存结果未确认']);
  assert.deepEqual(observed.busy, [true, false]);
});

test('a timeout resolves through the authoritative snapshot without disturbing the editor', async () => {
  const { observed, start, clock } = harness({ verify: async () => true });
  start();
  await clock.timers[0].fire();
  assert.deepEqual(observed.navigations, ['overview']);
  assert.deepEqual(observed.errors, []);
  assert.deepEqual(observed.busy, [true, false]);
});
