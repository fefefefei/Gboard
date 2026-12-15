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

test('weekly Rules forecast the next occurrence in Overview without duplicating Plans', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  const state = await client.execute('saveRule', { id: 'weekly', title: 'Read', schedule: { kind: 'weekly', weekdays: [5] } });
  assert.deepEqual(state.buckets.overviewPending.map(event => event.id), ['event-weekly:2026-12-04']);
  assert.deepEqual(state.buckets.plansEvents, []);
});

test('editing a weekly Rule realigns an unedited forecast and preserves its parent', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  await client.execute('saveRule', { id: 'weekly', title: 'Read', schedule: { kind: 'weekly', weekdays: [5] } });
  const state = await client.execute('saveRule', { id: 'weekly', title: 'Write', schedule: { kind: 'weekly', weekdays: [6], time: '09:00' } });
  assert.deepEqual(state.buckets.overviewPending.map(event => [event.id, event.title, event.scheduledAt]), [['event-weekly:2026-12-05', 'Write', '2026-12-05T09:00:00']]);
});

test('future countdown uses calendar dates for both Event kinds', async () => {
  const { formatCountdown } = await import('../../WebUI/modules/board-calendar.js');
  const now = new Date('2026-12-03T10:00:00');
  assert.equal(formatCountdown({ kind: 'scheduled', status: 'open', scheduledAt: '2026-12-10' }, now), '7 天后');
  assert.equal(formatCountdown({ kind: 'adhoc', status: 'open', dueAt: '2026-12-11' }, now), '12月11日');
  assert.equal(formatCountdown({ kind: 'scheduled', status: 'open', scheduledAt: '2027-01-05' }, now), '2027年1月5日');
});

test('completed Events append chronologically with ID as a stable tie breaker', async () => {
  let now = new Date('2026-12-03T10:00:00');
  const client = createBoardClient({ store: empty(), clock: () => now });
  for (const id of ['z', 'b', 'a']) await client.execute('saveEvent', { id, title: id });
  await client.execute('completeEvent', { id: 'z' });
  now = new Date('2026-12-03T11:00:00');
  await client.execute('completeEvent', { id: 'b' });
  const state = await client.execute('completeEvent', { id: 'a' });
  assert.deepEqual(state.buckets.overviewCompleted.map(event => event.id), ['z', 'a', 'b']);
});

test('purgeArchive clears both sections, prevents regeneration and preserves active work', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  await client.execute('saveRule', { id: 'daily', title: 'Read', schedule: { kind: 'daily' } });
  await client.execute('saveRule', { id: 'old', title: 'Old', schedule: { kind: 'daily' } });
  await client.execute('saveEvent', { id: 'future', title: 'Future', dueAt: '2026-12-06' });
  await client.execute('saveEvent', { id: 'stale', title: 'Stale', dueAt: '2026-12-02' });
  await client.execute('completeEvent', { id: 'stale' });
  await client.execute('completeEvent', { id: 'event-old:2026-12-03' });
  await client.execute('saveEvent', { id: 'dropped', title: 'Dropped' });
  await client.execute('archiveRecord', { id: 'dropped' });
  await client.execute('archiveRecord', { id: 'event-daily:2026-12-03' });
  await client.execute('archiveRecord', { kind: 'rule', id: 'old' });
  const state = await client.execute('purgeArchive');
  assert.deepEqual(state.buckets.archiveRecords, []);
  assert.deepEqual(state.buckets.archiveCompleted, []);
  assert.deepEqual(state.buckets.overviewPending.map(event => event.id), ['future']);
  assert.deepEqual(state.buckets.overviewCompleted.map(event => event.id), ['event-old:2026-12-03']);
  const afterSync = await client.execute('syncCalendar');
  assert.deepEqual(afterSync.events.map(event => event.id).sort(), ['event-old:2026-12-03', 'future']);
  assert.deepEqual(afterSync.rules.map(rule => [rule.id, rule.status, rule.skippedDays]), [['daily', 'active', ['2026-12-03']]]);
  assert.equal(afterSync.events.find(event => event.id === 'event-old:2026-12-03').ruleId, null);
});

test('purgeArchive on an empty Archive Box is an idempotent success', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  await client.execute('saveRule', { id: 'daily', title: 'Read', schedule: { kind: 'daily' } });
  const state = await client.execute('purgeArchive');
  assert.deepEqual(state.buckets.archiveRecords, []);
  assert.deepEqual(state.buckets.archiveCompleted, []);
  assert.deepEqual(state.events.map(event => event.id), ['event-daily:2026-12-03']);
  const again = await client.execute('purgeArchive');
  assert.deepEqual(again.events.map(event => event.id), ['event-daily:2026-12-03']);
  assert.equal(again.rules[0].status, 'active');
});

test('purgeArchive rotates a completed Event from yesterday before purging it', async () => {
  let now = new Date('2026-12-02T10:00:00');
  const client = createBoardClient({ store: empty(), clock: () => now });
  await client.execute('saveEvent', { id: 'done', title: 'Done', dueAt: '2026-12-02' });
  await client.execute('completeEvent', { id: 'done' });
  now = new Date('2026-12-03T10:00:00');
  const state = await client.execute('purgeArchive');
  assert.deepEqual(state.events, []);
  assert.deepEqual(state.buckets.archiveCompleted, []);
});

test('weekly forecasts respect today, skipped dates, day advancement and deactivation', async () => {
  let now = new Date('2026-12-03T10:00:00');
  const client = createBoardClient({ store: empty(), clock: () => now });
  let state = await client.execute('saveRule', { id: 'weekly', title: 'Read', schedule: { kind: 'weekly', weekdays: [4, 5, 6] } });
  assert.deepEqual(state.buckets.overviewPending.map(event => event.id), ['event-weekly:2026-12-03']);
  await client.execute('completeEvent', { id: 'event-weekly:2026-12-03' });
  state = await client.execute('syncCalendar');
  assert.deepEqual(state.buckets.overviewPending, []);
  now = new Date('2026-12-04T10:00:00');
  state = await client.execute('syncCalendar');
  assert.deepEqual(state.buckets.overviewPending.map(event => event.id), ['event-weekly:2026-12-04']);
  await client.execute('archiveRecord', { id: 'event-weekly:2026-12-04' });
  now = new Date('2026-12-05T10:00:00');
  state = await client.execute('syncCalendar');
  assert.deepEqual(state.buckets.overviewPending.map(event => event.id), ['event-weekly:2026-12-05']);
  state = await client.execute('archiveRecord', { kind: 'rule', id: 'weekly' });
  assert.deepEqual(state.buckets.overviewPending, []);
});

test('archiving a forecast keeps its Rule active and finds the next available day on sync', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  await client.execute('saveRule', { id: 'weekly', title: 'Read', schedule: { kind: 'weekly', weekdays: [5, 6] } });
  await client.execute('archiveRecord', { id: 'event-weekly:2026-12-04' });
  const state = await client.execute('syncCalendar');
  assert.equal(state.rules[0].status, 'active');
  assert.deepEqual(state.buckets.overviewPending.map(event => event.id), ['event-weekly:2026-12-05']);
});

const nativeSnapshot = events => ({ ...empty(), events, buckets: { overviewPending: [], overviewCompleted: [], overdue: [], plansRules: [], plansEvents: [], archiveRecords: [], archiveCompleted: [] } });
const flush = () => new Promise(resolve => setImmediate(resolve));

test('duplicate delivery of the same save request keeps one record with the final fields', async () => {
  const client = createBoardClient({ store: empty(), clock: () => new Date('2026-12-03T10:00:00') });
  const event = { id: 'one', title: 'Read', note: 'mindfully', tagId: 'default', dueAt: null, reminderLevel: 'silent', remindAt: null, kind: 'adhoc', status: 'open' };
  await client.execute('saveEvent', { event });
  const state = await client.execute('saveEvent', { event });
  assert.deepEqual(state.events.map(item => [item.id, item.title, item.note]), [['one', 'Read', 'mindfully']]);
});

test('a reply arriving after its pushed snapshot still yields a single state sync', async () => {
  let receive;
  const snapshot = nativeSnapshot([]);
  const transport = { subscribe(listener) { receive = listener; }, async request() { return snapshot; } };
  const client = createBoardClient({ transport, store: empty() });
  const observed = [];
  const stop = client.subscribe((event, payload) => observed.push([event, payload]));
  const state = await client.execute('bootstrap');
  receive('stateDidSync', snapshot);
  assert.equal(observed.length, 1);
  assert.deepEqual(state.events, []);
  stop();
});

test('a save reply left in flight does not block unrelated operations or pushed snapshots', async () => {
  let receive;
  const commands = [];
  const saved = nativeSnapshot([{ id: 'one', title: 'One' }]);
  const transport = {
    subscribe(listener) { receive = listener; },
    request(command) {
      commands.push(command);
      if (command === 'saveEvent') return new Promise(() => {});
      return Promise.resolve(saved);
    }
  };
  const client = createBoardClient({ transport, store: empty() });
  await client.execute('bootstrap');
  client.execute('saveEvent', { event: { id: 'one', title: 'One' } });
  const synced = await client.execute('syncCalendar');
  assert.deepEqual(synced.events.map(event => event.id), ['one']);
  receive('stateDidSync', saved);
  assert.deepEqual(client.snapshot().events.map(event => event.id), ['one']);
});

test('an abandoned submission after the editor closed still publishes the authoritative snapshot', async () => {
  let receive;
  const saved = nativeSnapshot([{ id: 'one', title: 'One' }]);
  const transport = { subscribe(listener) { receive = listener; }, async request() { return saved; } };
  const client = createBoardClient({ transport, store: empty() });
  const received = [];
  const stop = client.subscribe((event, payload) => { if (event === 'stateDidSync') received.push(payload.events.map(item => item.id)); });
  await client.execute('bootstrap');
  client.execute('saveEvent', { event: { id: 'one', title: 'One' } });
  await flush();
  assert.equal(received.at(-1)?.[0], 'one');
  assert.deepEqual(client.snapshot().events.map(event => event.id), ['one']);
  stop();
});
