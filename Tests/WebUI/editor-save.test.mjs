import test from 'node:test';
import assert from 'node:assert/strict';
import { saveWrittenIn, startEditorSave } from '../../WebUI/modules/editor-save.js';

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

// —— 权威核对（ADR-0006「已写入但未收到回复」）：编辑的记录本就存在，只看 id 会漏掉静默未写入 ——

test('saveWrittenIn requires the written fields to match for edits, not just existence', () => {
  const saved = { id: 'one', title: 'New title', note: 'updated', tagId: 'health', dueAt: null, reminderLevel: 'silent', remindAt: null };
  assert.equal(saveWrittenIn([{ id: 'one', title: 'New title', note: 'updated', tagId: 'health', dueAt: null, reminderLevel: 'silent', remindAt: null }], saved), true);
  assert.equal(saveWrittenIn([{ id: 'one', title: 'Old title', note: '', tagId: 'default', dueAt: null, reminderLevel: 'silent', remindAt: null }], saved), false,
    '静默未写入的编辑（快照仍是旧值）不得核验为已写入');
  assert.equal(saveWrittenIn([{ id: 'other', title: 'New title' }], saved), false);
  assert.equal(saveWrittenIn([], saved), false);
  const rule = { id: 'r1', title: 'Read', defaultNote: '', tagId: 'health', reminderLevel: 'alert', schedule: { kind: 'weekly', weekdays: [1, 3], time: '07:30' } };
  assert.equal(saveWrittenIn([{ id: 'r1', title: 'Read', defaultNote: '', tagId: 'health', reminderLevel: 'alert',
    schedule: { time: '07:30', weekdays: [3, 1], kind: 'weekly' } }], rule), true, 'weekdays 按无序集合、schedule 按键序无关比较');
  assert.equal(saveWrittenIn([{ id: 'r1', title: 'Read', defaultNote: '', tagId: 'health', reminderLevel: 'alert',
    schedule: { kind: 'weekly', weekdays: [1], time: '07:30' } }], rule), false);
});

test('an edit lost in flight with stale snapshot values is not reported committed', async () => {
  const clock = fakeClock();
  const draft = { commit: null };
  const observed = { navigations: [], errors: [], busy: [] };
  const prepared = { command: 'saveEvent', payload: { event: { id: 'one', title: 'New title' } }, target: 'overview' };
  startEditorSave({
    draft,
    prepared,
    send: () => new Promise(() => {}),
    // 回复丢失后的权威快照仍是被编辑前的旧值
    verify: async () => saveWrittenIn([{ id: 'one', title: 'Old title' }], prepared.payload.event),
    editorOpen: () => true,
    onNavigate: target => observed.navigations.push(target),
    onError: message => observed.errors.push(message),
    onBusyChange: busy => observed.busy.push(busy),
    schedule: clock.schedule
  });
  await clock.timers[0].fire();
  await clock.timers[1].fire();
  assert.deepEqual(observed.navigations, [], '编辑未落库不得报告 committed 并导航离开');
  assert.deepEqual(observed.errors, ['保存失败'], '核验为未写入时明确失败并保留草稿');
  assert.deepEqual(observed.busy, [true, false]);
  assert.equal(draft.commit, null, '草稿恢复可编辑（同一意图可再次保存）');
});

test('an edit lost in flight but present in the authoritative snapshot still commits', async () => {
  const clock = fakeClock();
  const draft = { commit: null };
  const observed = { navigations: [], errors: [] };
  const prepared = { command: 'saveRule', payload: { rule: { id: 'r1', title: 'New title', defaultNote: '', tagId: 'health', reminderLevel: 'silent', schedule: { kind: 'daily', weekdays: [], time: '09:00' } } }, target: 'plans' };
  startEditorSave({
    draft,
    prepared,
    send: () => new Promise(() => {}),
    verify: async () => saveWrittenIn([prepared.payload.rule], prepared.payload.rule),
    editorOpen: () => true,
    onNavigate: target => observed.navigations.push(target),
    onError: message => observed.errors.push(message),
    onBusyChange: () => {},
    schedule: clock.schedule
  });
  await clock.timers[0].fire();
  assert.deepEqual(observed.navigations, ['plans'], '已写入但未收到回复时核验成功并照常导航');
  assert.deepEqual(observed.errors, []);
});
