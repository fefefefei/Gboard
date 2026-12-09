import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnalogClock } from '../../WebUI/modules/analog-clock.js';
import { createEventDraft } from '../../WebUI/modules/event-draft.js';

test('clock toggles all-day and restores time in EventDraft payload', () => {
  const draft = createEventDraft({ now: () => new Date('2026-12-03T10:00:00'), id: () => 'one' });
  draft.change({ field: 'title', value: 'Read' });
  draft.change({ field: 'scheduled', value: true });
  const clock = createAnalogClock('', value => draft.change({ field: 'dueTime', value }));
  assert.equal(clock.snapshot().display, '--:--');
  clock.toggle();
  assert.equal(draft.prepareSave().payload.event.dueAt, '2026-12-03T09:00:00');
  clock.stepMinutes(1);
  clock.toggle();
  assert.equal(draft.prepareSave().payload.event.dueAt, '2026-12-03');
  clock.toggle();
  assert.equal(draft.prepareSave().payload.event.dueAt, '2026-12-03T09:05:00');
});

test('clock hands continue across midnight while digital segments wrap independently', () => {
  const clock = createAnalogClock('23:55');
  clock.stepMinutes(1);
  assert.deepEqual(clock.snapshot(), { display: '00:00', minuteAngle: 360, hourAngle: 360, enabled: true });
  clock.stepMinutes(-1);
  assert.equal(clock.snapshot().display, '23:55');
  clock.stepHours(1);
  assert.equal(clock.snapshot().display, '00:55');
  clock.stepMinuteSegment(1);
  assert.equal(clock.snapshot().display, '00:00');
  assert.equal(clock.snapshot().hourAngle % 360, 0);
  clock.toggle();
  clock.stepMinuteSegment(-1);
  assert.equal(clock.snapshot().display, '00:55');
  assert.equal(clock.snapshot().hourAngle % 360, 27.5);
});

test('reminder clock preserves a required time and adjusts one minute at a time', () => {
  const draft = createEventDraft({ now: () => new Date('2026-12-03T10:00:00'), id: () => 'one' });
  draft.change({ field: 'title', value: 'Read' });
  draft.change({ field: 'scheduled', value: true });
  draft.change({ field: 'notifyOnce', value: true });
  const clock = createAnalogClock(draft.snapshot().reminderTime, value => draft.change({ field: 'reminderTime', value }),
    { allowAllDay: false, minuteStep: 1 });
  clock.stepMinuteSegment(1);
  clock.toggle();
  assert.equal(clock.snapshot().display, '12:01');
  assert.equal(draft.prepareSave().payload.event.remindAt, '2026-12-03T12:01:00');
});
