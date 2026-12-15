import test from 'node:test';
import assert from 'node:assert/strict';
import { createTagWrites, tagRemovedFrom, tagWrittenIn } from '../../WebUI/modules/tag-save.js';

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

test('a confirmed tag write submits once with the same identity and settles as committed', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const sends = [];
  const settled = [];
  const proceed = writes.start({
    id: 'tag_reading',
    send: () => { sends.push('tag_reading'); return Promise.resolve(); },
    onCommitted: () => settled.push('committed'),
    onError: message => settled.push(`error:${message}`)
  });
  assert.equal(proceed, true);
  assert.equal(writes.pending('tag_reading'), true);
  await flush();
  assert.deepEqual(settled, ['committed']);
  assert.deepEqual(sends, ['tag_reading']);
  assert.equal(writes.pending('tag_reading'), false);
});

test('a duplicate write on the same tag is refused while one is in flight', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const sends = [];
  let settle;
  writes.start({
    id: 'tag_reading',
    send: () => { sends.push('same-payload'); return new Promise(resolve => { settle = resolve; }); }
  });
  const again = writes.start({
    id: 'tag_reading',
    send: () => { sends.push('duplicate'); return Promise.resolve(); }
  });
  assert.equal(again, false);
  assert.equal(writes.pending('tag_reading'), true);
  assert.deepEqual(sends, ['same-payload']);
  settle();
  await flush();
  assert.equal(writes.pending('tag_reading'), false);
});

test('a definite failure reports the native message and frees the tag for a fresh intent', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const settled = [];
  let attempt = 0;
  writes.start({
    id: 'tag_reading',
    send: () => { attempt += 1; return attempt === 1 ? Promise.reject(new Error('A six-digit Hex color is required')) : Promise.resolve(); },
    onCommitted: () => settled.push('committed'),
    onError: message => settled.push(message)
  });
  await flush();
  assert.deepEqual(settled, ['A six-digit Hex color is required']);
  assert.equal(writes.pending('tag_reading'), false);
  const proceed = writes.start({
    id: 'tag_reading',
    send: () => Promise.resolve(),
    onCommitted: () => settled.push('committed')
  });
  assert.equal(proceed, true);
  await flush();
  assert.deepEqual(settled, ['A six-digit Hex color is required', 'committed']);
});

test('a result that stays unknowable after the retry surfaces an unconfirmed feedback and frees the tag', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const settled = [];
  const sends = [];
  writes.start({
    id: 'tag_reading',
    send: () => { sends.push('same-payload'); return new Promise(() => {}); },
    verify: async () => { throw new Error('verify lost'); },
    onError: message => settled.push(message)
  });
  await clock.timers[0].fire();
  await clock.timers[1].fire();
  assert.deepEqual(settled, ['Tag 保存结果未确认']);
  assert.equal(sends.length, 2);
  assert.equal(writes.pending('tag_reading'), false);
});

test('a lost reply is settled by the authoritative snapshot without resending', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const sends = [];
  const settled = [];
  writes.start({
    id: 'tag_reading',
    send: () => { sends.push('same-payload'); return new Promise(() => {}); },
    verify: async () => true,
    onCommitted: () => settled.push('committed')
  });
  await clock.timers[0].fire();
  assert.deepEqual(settled, ['committed']);
  assert.equal(sends.length, 1);
  assert.equal(writes.pending('tag_reading'), false);
});

test('unrelated tag writes proceed independently while one is stuck in flight', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const settled = [];
  writes.start({
    id: 'tag_stuck',
    send: () => new Promise(() => {}),
    verify: async () => { throw new Error('lost'); }
  });
  const proceed = writes.start({
    id: 'tag_reading',
    send: () => Promise.resolve(),
    onCommitted: () => settled.push('reading committed')
  });
  assert.equal(proceed, true);
  await flush();
  assert.deepEqual(settled, ['reading committed']);
  assert.equal(writes.pending('tag_stuck'), true);
  await clock.timers[0].fire();
  assert.equal(writes.pending('tag_stuck'), true);
});

test('a delete and a write on the same tag are mutually exclusive as a real conflict', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const sends = [];
  let settle;
  writes.start({
    id: 'tag_reading',
    send: () => { sends.push('upsert'); return new Promise(resolve => { settle = resolve; }); }
  });
  const deletion = writes.start({
    id: 'tag_reading',
    send: () => { sends.push('delete'); return Promise.resolve(); }
  });
  assert.equal(deletion, false);
  settle();
  await flush();
  writes.start({
    id: 'tag_reading',
    send: () => { sends.push('delete'); return new Promise(() => {}); }
  });
  const rewrite = writes.start({
    id: 'tag_reading',
    send: () => { sends.push('upsert'); return Promise.resolve(); }
  });
  assert.equal(rewrite, false);
  assert.deepEqual(sends, ['upsert', 'delete']);
});

test('an unverified timeout retries once with the same identity and commits', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const sends = [];
  const settled = [];
  let settle;
  writes.start({
    id: 'tag_reading',
    send: () => { sends.push('same-payload'); return new Promise(resolve => { settle = resolve; }); },
    verify: async () => false,
    onCommitted: () => settled.push('committed')
  });
  await clock.timers[0].fire();
  assert.equal(sends.length, 2);
  settle();
  await flush();
  assert.deepEqual(settled, ['committed']);
  assert.equal(writes.pending('tag_reading'), false);
});

test('a proven unwritten retry after the second timeout settles as failed with feedback', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const settled = [];
  writes.start({
    id: 'tag_reading',
    send: () => new Promise(() => {}),
    verify: async () => false,
    onError: message => settled.push(message)
  });
  await clock.timers[0].fire();
  await clock.timers[1].fire();
  assert.deepEqual(settled, ['Tag 保存失败']);
  assert.equal(writes.pending('tag_reading'), false);
});

test('a stale reply arriving after the retry settled cannot dispatch the commit twice', async () => {
  const clock = fakeClock();
  const writes = createTagWrites({ schedule: clock.schedule });
  const settled = [];
  const pending = [];
  writes.start({
    id: 'tag_reading',
    send: () => new Promise(resolve => { pending.push(resolve); }),
    verify: async () => false,
    onCommitted: () => settled.push('committed'),
    onError: message => settled.push(message)
  });
  await clock.timers[0].fire();
  pending[1]();
  await flush();
  assert.deepEqual(settled, ['committed']);
  pending[0]();
  await flush();
  assert.deepEqual(settled, ['committed']);
  assert.equal(writes.pending('tag_reading'), false);
});

// 权威快照核对谓词：换色/换图标必须字段级一致；删除必须消失且关联对象已回迁
const stateWith = ({ tags = [], rules = [], events = [] }) => ({ tags, rules, events });

test('a tag counts as written only when the snapshot carries the exact intended fields', () => {
  const intended = { id: 'tag_reading', color: '#34C759', icon: 'book' };
  assert.equal(tagWrittenIn(stateWith({ tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }] }), intended), false);
  assert.equal(tagWrittenIn(stateWith({ tags: [{ id: 'tag_reading', color: '#FF9500', icon: 'book' }] }), intended), false);
  assert.equal(tagWrittenIn(stateWith({ tags: [{ id: 'tag_reading', color: '#34C759', icon: 'circle' }] }), intended), false);
  assert.equal(tagWrittenIn(stateWith({ tags: [{ id: 'tag_reading', color: '#34C759', icon: 'book' }] }), intended), true);
});

test('a tag counts as removed only when it is gone and no rule or event still references it', () => {
  const rebound = stateWith({
    tags: [{ id: 'default', color: '#8E8E93', icon: 'circle' }],
    rules: [{ id: 'daily', tagId: 'default' }],
    events: [{ id: 'one', tagId: 'default' }]
  });
  const stillReferenced = stateWith({
    tags: [],
    rules: [{ id: 'daily', tagId: 'tag_reading' }],
    events: [{ id: 'one', tagId: 'default' }]
  });
  const stillPresent = stateWith({
    tags: [{ id: 'tag_reading', color: '#34C759', icon: 'book' }],
    rules: [{ id: 'daily', tagId: 'default' }],
    events: []
  });
  assert.equal(tagRemovedFrom(stillPresent, 'tag_reading'), false);
  assert.equal(tagRemovedFrom(stillReferenced, 'tag_reading'), false);
  assert.equal(tagRemovedFrom(rebound, 'tag_reading'), true);
});
