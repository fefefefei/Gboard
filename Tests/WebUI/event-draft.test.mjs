import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventDraft } from '../../WebUI/modules/event-draft.js';

const now = () => new Date('2026-12-03T10:00:00');
test('schedule and reminder toggles preserve editable values and produce one consistent payload', () => {
  const draft = createEventDraft({ now, id: () => 'one' });
  draft.change({ field: 'title', value: ' Read ' });
  draft.change({ field: 'scheduled', value: true });
  draft.change({ field: 'notifyOnce', value: true });
  draft.change({ field: 'reminderTime', value: '11:30' });
  draft.change({ field: 'scheduled', value: false });
  assert.equal(draft.prepareSave().payload.event.remindAt, null);
  draft.change({ field: 'scheduled', value: true });
  draft.change({ field: 'notifyOnce', value: true });
  const saved = draft.prepareSave();
  assert.equal(saved.payload.event.title, 'Read');
  assert.equal(saved.payload.event.dueAt, '2026-12-03');
  assert.equal(saved.payload.event.remindAt, '2026-12-03T11:30:00');
  assert.equal(saved.payload.event.reminderLevel, 'alert');
});

test('existing Scheduled Events retain their kind and original day during editing', () => {
  const draft = createEventDraft({ event: { id: 'instance', kind: 'scheduled', scheduledAt: '2026-12-01T08:00:00', title: 'Read', note: '', tagId: 'default', reminderLevel: 'alert', remindAt: '2026-12-01T07:30:00', status: 'open' }, now });
  draft.change({ field: 'type', value: 'once' });
  draft.change({ field: 'title', value: 'Edited' });
  draft.change({ field: 'scheduleTime', value: '09:00' });
  const result = draft.prepareSave();
  assert.equal(draft.snapshot().type, 'instance');
  assert.equal(result.payload.event.scheduledAt, '2026-12-01T09:00:00');
  assert.equal(result.payload.event.remindAt, '2026-12-01T07:30:00');
  assert.equal(result.target, 'overdue');
});

test('weekly validation and mode round trips retain the chosen days and reminder', () => {
  const draft = createEventDraft({ now, id: () => 'weekly' });
  draft.change({ field: 'title', value: 'Write' });
  draft.change({ field: 'type', value: 'rule' });
  draft.change({ field: 'scheduleKind', value: 'weekly' });
  assert.equal(draft.prepareSave().error.field, 'weekdays');
  draft.change({ field: 'weekday', value: 3 });
  draft.change({ field: 'notifyRecurring', value: true });
  draft.change({ field: 'type', value: 'once' });
  draft.change({ field: 'type', value: 'rule' });
  const result = draft.prepareSave();
  assert.equal(result.command, 'saveRule');
  assert.deepEqual(result.payload.rule.schedule.weekdays, [3]);
  assert.equal(result.payload.rule.schedule.remindTime, '09:00');
  const copy = draft.snapshot(); copy.scheduleWeekdays.push(6);
  assert.deepEqual(draft.snapshot().scheduleWeekdays, [3]);
});

test('invalid title, calendar dates and incomplete reminder never produce save commands', () => {
  const draft = createEventDraft({ now });
  assert.equal(draft.prepareSave().error.field, 'title');
  draft.change({ field: 'title', value: 'Read' });
  draft.change({ field: 'scheduled', value: true });
  draft.change({ field: 'dueDate', value: '2026-02-30' });
  assert.equal(draft.prepareSave().error.field, 'due');
  draft.change({ field: 'dueDate', value: '2026-12-04' });
  draft.change({ field: 'notifyOnce', value: true });
  draft.change({ field: 'reminderTime', value: '25:00' });
  assert.equal(draft.prepareSave().error.field, 'reminder');
});

test('new Event can be saved when the host does not expose crypto.randomUUID', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  try {
    const draft = createEventDraft({ now });
    draft.change({ field: 'title', value: 'Read' });
    const result = draft.prepareSave();
    assert.equal(result.command, 'saveEvent');
    assert.equal(typeof result.payload.event.id, 'string');
    assert.ok(result.payload.event.id.length > 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    else delete globalThis.crypto;
  }
});

test('retries of a new Event keep the same operation identity', () => {
  let issued = 0;
  const draft = createEventDraft({ now, id: () => `generated-${++issued}` });
  draft.change({ field: 'title', value: 'Read' });
  const first = draft.prepareSave();
  const retry = draft.prepareSave();
  assert.equal(first.payload.event.id, 'generated-1');
  assert.equal(retry.payload.event.id, 'generated-1');
  assert.equal(issued, 1);
});

test('retries of a new Rule keep the same operation identity even after further edits', () => {
  let issued = 0;
  const draft = createEventDraft({ now, id: () => `generated-${++issued}` });
  draft.change({ field: 'title', value: 'Write' });
  draft.change({ field: 'type', value: 'rule' });
  const first = draft.prepareSave();
  assert.equal(first.payload.rule.id, 'generated-1');
  draft.change({ field: 'title', value: 'Write daily' });
  draft.change({ field: 'scheduleKind', value: 'weekly' });
  draft.change({ field: 'weekday', value: 2 });
  const retry = draft.prepareSave();
  assert.equal(retry.payload.rule.id, 'generated-1');
  assert.equal(retry.payload.rule.title, 'Write daily');
  assert.equal(issued, 1);
});

test('editing an existing Event reuses its recorded id on every save', () => {
  const draft = createEventDraft({ event: { id: 'existing', kind: 'adhoc', title: 'Old', note: '', tagId: 'default', status: 'open' }, now });
  draft.change({ field: 'title', value: 'New' });
  assert.equal(draft.prepareSave().payload.event.id, 'existing');
  assert.equal(draft.prepareSave().payload.event.id, 'existing');
});
