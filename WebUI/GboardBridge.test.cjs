const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function bridgeContext(native = true) {
  const messages = [];
  const window = native ? { webkit: { messageHandlers: { GboardBridge: { postMessage: message => messages.push(message) } } } } : {};
  vm.runInNewContext(fs.readFileSync(`${__dirname}/GboardBridge.js`, 'utf8'), { window, Map, Set, Promise, Error, setTimeout, clearTimeout });
  return { bridge: window.GboardBridge, messages };
}

test('GboardBridge sends rule JSON unchanged and correlates authoritative replies', async () => {
  const { bridge, messages } = bridgeContext();
  const rule = { id: 'r1', title: '早间服药', tagId: 'default', defaultNote: '**饭后**', schedule: { kind: 'weekly', weekdays: [1, 5], time: '', remindTime: '08:00' }, reminderLevel: 'alert', skippedDays: ['2026-12-01'], status: 'active', createdAt: '2026-12-03T07:30:00' };
  const pending = bridge.request('saveRule', { rule });
  assert.equal(messages.length, 1);
  const message = messages[0];
  assert.equal(message.command, 'saveRule');
  assert.equal(JSON.stringify(message.payload), JSON.stringify({ rule }));
  assert.equal(typeof message.id, 'string');
  const result = { state: { tags: [], rules: [rule], events: [], prefs: {} } };
  bridge.receive({ id: message.id, result });
  assert.equal(await pending, result);
});

test('GboardBridge events remain independent of replies and unsubscribe cleanly', async () => {
  const { bridge, messages } = bridgeContext();
  const events = [];
  const unsubscribe = bridge.subscribe((event, payload) => events.push({ event, payload }));
  const bootstrap = bridge.request('bootstrap');
  bridge.receive({ event: 'stateDidSync', payload: { tags: [{ id: 'default' }], rules: [], events: [], prefs: {} } });
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'stateDidSync');
  bridge.receive({ id: messages[0].id, error: { message: 'Invalid record' } });
  await assert.rejects(bootstrap, /Invalid record/);
  unsubscribe();
  bridge.receive({ event: 'appearanceDidChange', payload: 'light' });
  assert.equal(events.length, 1);
});

test('Tag Picker lock acknowledgement, relative input and cancellation stay independent of request replies', async () => {
  const { bridge, messages } = bridgeContext();
  const received = [];
  bridge.subscribe((event, payload) => received.push({ event, payload }));
  const begin = bridge.request('beginTagGesture');
  assert.equal(messages[0].command, 'beginTagGesture');
  bridge.receive({ event: 'tagGestureDidBegin', payload: {} });
  bridge.receive({ event: 'tagGestureInput', payload: { kind: 'move', dx: -3.5, dy: 8 } });
  bridge.receive({ id: messages[0].id, result: {} });
  await begin;
  bridge.receive({ event: 'tagGestureInput', payload: { kind: 'scroll', dy: -12 } });
  bridge.receive({ event: 'tagGestureDidCancel', payload: {} });
  assert.equal(received.map(item => item.event).join(','), 'tagGestureDidBegin,tagGestureInput,tagGestureInput,tagGestureDidCancel');
  assert.deepEqual(received[1].payload, { kind: 'move', dx: -3.5, dy: 8 });
  const end = bridge.request('endTagGesture');
  assert.equal(messages[1].command, 'endTagGesture');
  bridge.receive({ id: messages[1].id, result: {} });
  await end;
});
