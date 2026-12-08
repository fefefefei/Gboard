import test from 'node:test';
import assert from 'node:assert/strict';
import { createBoardClient } from '../../WebUI/modules/board-client.js';

const empty = () => ({ tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }], rules: [], events: [], prefs: { theme: 'system', archivePurgeDays: 0 } });

test('restoring a Rule reopens its archived instance today without duplicating it', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  await client.execute('saveRule', { rule: { id: 'daily', title: 'Read', schedule: { kind: 'daily' } } });
  await client.execute('archiveRecord', { kind: 'rule', id: 'daily' });
  const state = await client.execute('restoreRecord', { kind: 'rule', id: 'daily' });
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].status, 'open');
  assert.deepEqual(state.buckets.overviewPending.map(item => item.id), ['event-daily:2026-12-03']);
});

test('edited instances survive Rule updates and purged instances do not regenerate', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  await client.execute('saveRule', { id: 'daily', title: 'Read', schedule: { kind: 'daily' } });
  const id = 'event-daily:2026-12-03';
  await client.execute('saveEvent', { id, title: 'Read another book' });
  let state = await client.execute('saveRule', { id: 'daily', title: 'Write', schedule: { kind: 'daily' } });
  assert.equal(state.events[0].title, 'Read another book');
  await client.execute('archiveRecord', { id });
  await client.execute('purgeRecord', { id });
  state = await client.execute('syncCalendar');
  assert.deepEqual(state.events, []);
});

test('Tag deletion migrates records and invalid commands leave state unchanged', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  await client.execute('upsertTag', { id: 'book', color: '#123456', icon: 'book' });
  await client.execute('saveEvent', { id: 'read', title: 'Read', tagId: 'book' });
  let state = await client.execute('deleteTag', { id: 'book' });
  assert.equal(state.events[0].tagId, 'default');
  await assert.rejects(client.execute('deleteTag', { id: 'default' }), /protected/);
  await assert.rejects(client.execute('saveEvent', { id: 'read', title: '' }), /title/);
  assert.deepEqual(client.snapshot(), state);
  state.events[0].title = 'external edit';
  assert.equal(client.snapshot().events[0].title, 'Read');
});

test('preview buckets preserve ordering, future records and completed history under cleanup', async () => {
  let now = new Date('2026-12-03T10:00:00');
  const client = createBoardClient({ store: empty(), clock: () => now });
  await client.execute('saveEvent', { id: 'b', title: 'B', dueAt: '2026-12-03' });
  await client.execute('saveEvent', { id: 'a', title: 'A', dueAt: '2026-12-03' });
  await client.execute('saveEvent', { id: 'future', title: 'Future', dueAt: '2026-12-05' });
  assert.deepEqual(client.snapshot().buckets.overviewPending.map(event => event.id), ['a', 'b', 'future']);
  await client.execute('completeEvent', { id: 'a' });
  await client.execute('archiveRecord', { id: 'b' });
  now = new Date('2026-12-20T10:00:00');
  const state = await client.execute('updatePref', { key: 'archivePurgeDays', value: 14 });
  assert.deepEqual(state.buckets.archiveCompleted.map(event => event.id), ['a']);
  assert.deepEqual(state.buckets.archiveRecords, []);
});

test('native client consumes authoritative buckets and coalesces response with pushed snapshot', async () => {
  let receive;
  const authoritative = { ...empty(), events: [{ id: 'one', title: 'One' }], buckets: { overviewPending: [], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } };
  const transport = { subscribe(listener) { receive = listener; }, async request() { receive('stateDidSync', authoritative); return authoritative; } };
  const client = createBoardClient({ transport, store: empty() });
  const observed = [];
  const stop = client.subscribe((event, payload) => observed.push([event, payload]));
  const state = await client.execute('bootstrap');
  assert.deepEqual(state.buckets.overviewPending, []);
  assert.equal(state.events.length, 1);
  assert.equal(observed.length, 1);
  stop();
  receive('appearanceDidChange', { appearance: 'dark' });
  assert.equal(observed.length, 1);
});

test('Plans Rule order matches native creation time and ID order', async () => {
  const store = empty();
  store.rules = [
    { id: 'b', title: 'B', status: 'active', createdAt: '2026-12-02T08:00:00', schedule: { kind: 'daily' } },
    { id: 'later', title: 'Later', status: 'active', createdAt: '2026-12-03T08:00:00', schedule: { kind: 'daily' } },
    { id: 'a', title: 'A', status: 'active', createdAt: '2026-12-02T08:00:00', schedule: { kind: 'daily' } }
  ];
  const client = createBoardClient({ store, clock: () => new Date('2026-12-03T10:00:00') });
  assert.deepEqual(client.snapshot().buckets.plansRules.map(rule => rule.id), ['a', 'b', 'later']);
});

test('native deadlines request a fresh authoritative snapshot without another user action', async () => {
  let now = new Date('2026-12-03T09:59:59');
  const event = { id: 'due', kind: 'adhoc', title: 'Due', status: 'open', dueAt: '2026-12-03T10:00:00' };
  const pending = { ...empty(), events: [event], buckets: { overviewPending: [event], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } };
  const expired = { ...pending, buckets: { ...pending.buckets, overviewPending: [], overdue: [event] } };
  const alarms = [];
  const commands = [];
  const transport = { subscribe() {}, async request(command) { commands.push(command); return command === 'bootstrap' ? pending : expired; } };
  const client = createBoardClient({ transport, store: empty(), clock: () => now, schedule(callback, delay) { const alarm = { callback, delay, cancelled: false }; alarms.push(alarm); return () => { alarm.cancelled = true; }; } });
  await client.execute('bootstrap');
  assert.equal(alarms.length, 1);
  now = new Date('2026-12-03T10:00:01');
  await alarms[0].callback();
  assert.deepEqual(commands, ['bootstrap', 'syncCalendar']);
  assert.deepEqual(client.snapshot().buckets.overdue.map(item => item.id), ['due']);
});

test('a stale pending Event requests an immediate refresh without dropping the future deadline', async () => {
  let now = new Date('2026-12-03T09:59:59');
  const stale = { id: 'stale', kind: 'adhoc', title: 'Stale', status: 'open', dueAt: '2026-12-03T09:00:00' };
  const future = { id: 'future', kind: 'adhoc', title: 'Future', status: 'open', dueAt: '2026-12-03T10:00:00' };
  const state = { ...empty(), events: [stale, future], buckets: { overviewPending: [stale, future], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } };
  const alarms = [];
  const transport = { subscribe() {}, async request() { return state; } };
  const client = createBoardClient({ transport, store: empty(), clock: () => now, schedule(callback, delay) { const alarm = { callback, delay, cancelled: false }; alarms.push(alarm); return () => { alarm.cancelled = true; }; } });
  await client.execute('bootstrap');
  assert.equal(alarms.length, 2);
  assert.equal(alarms.filter(alarm => alarm.delay === 1).length, 1);
  assert.equal(alarms.filter(alarm => alarm.delay > 1).length, 1);
});

test('a failed stale refresh is retried by the next authoritative snapshot', async () => {
  let now = new Date('2026-12-03T09:59:59');
  let receive;
  let failing = false;
  const stale = { id: 'stale', kind: 'adhoc', title: 'Stale', status: 'open', dueAt: '2026-12-03T09:00:00' };
  const state = { ...empty(), events: [stale], buckets: { overviewPending: [stale], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } };
  const alarms = [];
  const commands = [];
  const transport = { subscribe(listener) { receive = listener; }, async request(command) { commands.push(command); if (failing) throw new Error('bridge'); return state; } };
  const client = createBoardClient({ transport, store: empty(), clock: () => now, schedule(callback) { const alarm = { callback, cancelled: false }; alarms.push(alarm); return () => { alarm.cancelled = true; }; } });
  await client.execute('bootstrap');
  failing = true;
  await alarms[0].callback();
  assert.equal(alarms.length, 1);
  failing = false;
  receive('stateDidSync', state);
  assert.equal(alarms.length, 2);
  await alarms[1].callback();
  assert.deepEqual(commands, ['bootstrap', 'syncCalendar', 'syncCalendar']);
});

test('a duplicate authoritative snapshot does not cancel the pending stale refresh', async () => {
  let now = new Date('2026-12-03T09:59:59');
  let receive;
  const stale = { id: 'stale', kind: 'adhoc', title: 'Stale', status: 'open', dueAt: '2026-12-03T09:00:00' };
  const state = { ...empty(), events: [stale], buckets: { overviewPending: [stale], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } };
  const alarms = [];
  const commands = [];
  const transport = { subscribe(listener) { receive = listener; }, async request(command) { commands.push(command); return state; } };
  const client = createBoardClient({ transport, store: empty(), clock: () => now, schedule(callback) { const alarm = { callback, cancelled: false }; alarms.push(alarm); return () => { alarm.cancelled = true; }; } });
  await client.execute('bootstrap');
  assert.equal(alarms.length, 1);
  now = new Date('2026-12-03T10:00:01');
  receive('stateDidSync', state);
  assert.equal(alarms[0].cancelled, false);
  assert.equal(alarms.length, 1);
  await alarms[0].callback();
  assert.deepEqual(commands, ['bootstrap', 'syncCalendar']);
});

test('a snapshot delivered after its deadline still triggers one refresh and cannot spin on a stale reply', async () => {
  let now = new Date('2026-12-03T09:59:59');
  let receive;
  const event = { id: 'due', kind: 'adhoc', title: 'Due', status: 'open', dueAt: '2026-12-03T10:00:00' };
  const state = { ...empty(), events: [event], buckets: { overviewPending: [event], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } };
  const alarms = [];
  const commands = [];
  const transport = { subscribe(listener) { receive = listener; }, async request(command) { commands.push(command); return state; } };
  const client = createBoardClient({ transport, store: empty(), clock: () => now, schedule(callback) { const alarm = { callback, cancelled: false }; alarms.push(alarm); return () => { alarm.cancelled = true; }; } });
  await client.execute('bootstrap');
  now = new Date('2026-12-03T10:00:01');
  receive('stateDidSync', state);
  assert.equal(alarms[0].cancelled, true);
  assert.equal(alarms.length, 2);
  await alarms[1].callback();
  assert.deepEqual(commands, ['bootstrap', 'syncCalendar']);
  assert.equal(alarms.length, 2);
});
