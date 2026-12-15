import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecordCommits, eventCompletedIn, recordArchivedIn, recordPurgedFrom, recordRestoredIn, archiveClearedIn } from '../../WebUI/modules/record-commits.js';

// Record 提交写入契约测试：Seam 为 createRecordCommits 公开接口（注入 execute/schedule 替身，
// 时钟为外部边界）。观察确认即提交、同记录重复拦截、无关记录并行、明确失败/结果未知与核对重发。

const flush = () => new Promise(resolve => setImmediate(resolve));

function fakeClock() {
  const timers = [];
  const schedule = (callback, delay) => {
    const timer = { callback, delay, cancelled: false };
    timers.push(timer);
    return () => { timer.cancelled = true; };
  };
  return { schedule, timers };
}

test('确认即提交：send 恰一次携带命令与载荷，成功回调恰一次', async () => {
  const clock = fakeClock();
  const calls = [];
  const settled = [];
  const commits = createRecordCommits({ schedule: clock.schedule, execute: (command, payload) => { calls.push({ command, payload }); return Promise.resolve(); } });

  const proceed = commits.start({
    id: 'completeEvent:e1',
    command: 'completeEvent',
    payload: {},
    onCommitted: () => settled.push('committed')
  });
  assert.equal(proceed, true, '确认后立即发起提交');
  assert.equal(commits.pending('completeEvent:e1'), true, '提交中标记在册');
  assert.deepEqual(calls, [{ command: 'completeEvent', payload: {} }], '提交在 start 时同步发出');
  await flush();
  assert.deepEqual(settled, ['committed']);
  assert.equal(commits.pending('completeEvent:e1'), false, '终态后在册清除');
});

test('同一记录提交中重复提交被拦截，不同记录并行互不影响', async () => {
  const clock = fakeClock();
  const calls = [];
  const pending = new Map();
  const commits = createRecordCommits({
    schedule: clock.schedule,
    execute: (command, payload) => {
      calls.push(command + ':' + payload.id);
      return new Promise(resolve => pending.set(payload.id, resolve));
    }
  });

  commits.start({ id: 'completeEvent:a', command: 'completeEvent', payload: { id: 'a' } });
  const duplicate = commits.start({ id: 'completeEvent:a', command: 'completeEvent', payload: { id: 'a' } });
  assert.equal(duplicate, false, '同记录提交中拒绝重复提交');
  assert.deepEqual(calls, ['completeEvent:a'], '重复提交不得再次 send');

  const parallel = commits.start({ id: 'completeEvent:b', command: 'completeEvent', payload: { id: 'b' } });
  assert.equal(parallel, true, '无关记录 B 在 A 提交中可并行提交');
  await flush();
  assert.deepEqual(calls, ['completeEvent:a', 'completeEvent:b'], 'B 的提交不被 A 阻塞');

  pending.get('a')();
  await flush();
  assert.equal(commits.pending('completeEvent:a'), false, 'A 结算后在册清除');
  const retried = commits.start({ id: 'completeEvent:a', command: 'completeEvent', payload: { id: 'a' } });
  assert.equal(retried, true, 'A 终结后可再次提交');
});

test('明确失败携带错误上抛；结果未知先核对权威数据再决定重发', async () => {
  const clock = fakeClock();
  const settled = [];
  const commits = createRecordCommits({
    schedule: clock.schedule,
    execute: () => Promise.reject(new Error('native boom'))
  });
  commits.start({
    id: 'purgeRecord:x',
    command: 'purgeRecord',
    payload: { id: 'x' },
    onFailed: error => settled.push(`failed:${error.message}`)
  });
  await flush();
  assert.deepEqual(settled, ['failed:native boom'], '明确未写入按失败上报');
});

test('超时进结果未知：核对已写入则成功、未写入则同载荷去重重发', async () => {
  const clock = fakeClock();
  const sends = [];
  let verifies = 0;
  const commits = createRecordCommits({
    schedule: clock.schedule,
    execute: () => { sends.push('completeEvent:a'); return new Promise(() => {}); }
  });

  commits.start({
    id: 'completeEvent:a',
    command: 'completeEvent',
    payload: { id: 'a' },
    verify: () => { verifies += 1; return Promise.resolve(eventCompletedIn({ events: [{ id: 'a', completedAt: '2026-12-03T10:00:00' }] }, 'a')); },
    onCommitted: () => sends.push('committed')
  });
  assert.deepEqual(sends, ['completeEvent:a']);
  clock.timers[0].callback();
  await flush();
  assert.equal(verifies, 1, '超时先核对权威数据');
  assert.deepEqual(sends, ['completeEvent:a', 'committed'], '核对确认已写入则不再重发');
});

test('核对确认未写入：同载荷自动重发恰一次后成功', async () => {
  const clock = fakeClock();
  const sends = [];
  let written = false;
  const commits = createRecordCommits({
    schedule: clock.schedule,
    execute: (command, payload) => { sends.push(`${command}:${payload.id}`); return new Promise(resolve => { setImmediate(resolve); }); }
  });
  commits.start({
    id: 'archiveRecord:r',
    command: 'archiveRecord',
    payload: { id: 'r', kind: 'rule' },
    verify: () => Promise.resolve(written)
  });
  clock.timers[0].callback();
  await flush();
  assert.deepEqual(sends, ['archiveRecord:r', 'archiveRecord:r'], '同一操作身份重发一次');
  written = true;
  clock.timers[1].callback();
  await flush();
  assert.equal(commits.pending('archiveRecord:r'), false, '重发后终结');
});

// —— 权威核对纯函数：期望值来自原生命令语义（completedAt/archived/记录消失/归档桶为空） ——

test('核对纯函数：打卡看 completedAt，归档看 status，清理看消失，清档看两个归档桶', () => {
  const state = {
    events: [
      { id: 'done', completedAt: '2026-12-03T10:00:00', status: 'completed' },
      { id: 'archived', status: 'archived', completedAt: null },
      { id: 'overdue-done', status: 'archived', completedAt: '2026-12-03T10:00:00' },
      { id: 'open', status: 'open', completedAt: null }
    ],
    rules: [{ id: 'daily', status: 'archived' }, { id: 'active', status: 'active' }],
    buckets: { archiveRecords: [{ id: 'archived' }], archiveCompleted: [{ id: 'overdue-done' }] }
  };
  assert.equal(eventCompletedIn(state, 'done'), true);
  assert.equal(eventCompletedIn(state, 'overdue-done'), true, '逾期打卡同样落 completedAt');
  assert.equal(eventCompletedIn(state, 'open'), false);
  assert.equal(eventCompletedIn(state, 'missing'), false);
  assert.equal(recordArchivedIn(state, 'archived'), true);
  assert.equal(recordArchivedIn(state, 'daily'), true, 'Rule 归档同样按 status 判定');
  assert.equal(recordArchivedIn(state, 'open'), false);
  assert.equal(recordPurgedFrom(state, 'gone'), true);
  assert.equal(recordPurgedFrom(state, 'done'), false);
  assert.equal(recordRestoredIn(state, 'open'), true);
  assert.equal(recordRestoredIn(state, 'gone'), false);
  assert.equal(recordRestoredIn(state, 'done'), false, '已完成的记录尚未恢复');
  assert.equal(recordRestoredIn(state, 'archived'), false, '已归档的记录尚未恢复');
  assert.equal(archiveClearedIn(state), false);
  assert.equal(archiveClearedIn({ buckets: { archiveRecords: [], archiveCompleted: [] } }), true);
  assert.equal(archiveClearedIn(undefined), true, '无归档数据视作已清空');
});

test('核对纯函数：恢复看 Event 回到 open、Rule 回到 active', () => {
  const state = {
    events: [
      { id: 'undone', status: 'open', completedAt: null },
      { id: 'done', status: 'completed', completedAt: '2026-12-03T10:00:00' },
      { id: 'archived', status: 'archived', completedAt: null }
    ],
    rules: [{ id: 'active-rule', status: 'active' }, { id: 'archived-rule', status: 'archived' }]
  };
  assert.equal(recordRestoredIn(state, 'undone'), true, '恢复后的 Event 以 open 状态落库');
  assert.equal(recordRestoredIn(state, 'active-rule'), true, '恢复后的 Rule 以 active 状态落库');
  assert.equal(recordRestoredIn(state, 'done'), false);
  assert.equal(recordRestoredIn(state, 'archived-rule'), false);
});
