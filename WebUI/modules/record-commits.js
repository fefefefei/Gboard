import { createSaveCommit } from './save-commit.js';

// 打卡/归档/清理共用写入编排（ADR-0006）：同一条记录提交中拦截重复，不同记录并行互不影响。
// 提交独立于组件生命周期：确认即 start，组件销毁不取消，核对按同一操作身份去重重发。
function createRecordCommits({ execute, schedule } = {}) {
  const active = new Map();
  function start({ id, command, payload = {}, verify = null, onCommitted = null, onFailed = null, onUnknown = null }) {
    if (active.has(id)) return false;
    const commit = createSaveCommit({
      schedule,
      send: () => execute(command, payload),
      verify,
      onStateChange: (state, detail) => {
        if (detail.interim) return;
        if (state !== 'submitting' && active.get(id) === commit) active.delete(id);
        if (state === 'committed') return onCommitted?.();
        if (state === 'failed') return onFailed?.(detail.error);
        if (state === 'unknown') return onUnknown?.();
      }
    });
    active.set(id, commit);
    commit.start();
    return true;
  }
  return { start, pending: id => active.has(id) };
}

// 权威核对（对 execute 返回的快照判定）：打卡以 completedAt 为准，逾期打卡同样落 completedAt
const eventCompletedIn = (state, id) => (state?.events || []).some(event => event.id === id && event.completedAt);

const recordArchivedIn = (state, id) =>
  (state?.events || []).some(event => event.id === id && event.status === 'archived') ||
  (state?.rules || []).some(rule => rule.id === id && rule.status === 'archived');

const recordPurgedFrom = (state, id) =>
  !(state?.events || []).some(event => event.id === id) && !(state?.rules || []).some(rule => rule.id === id);

// 恢复/撤销完成以原生终态为准：Event 回到 open，Rule 回到 active
const recordRestoredIn = (state, id) =>
  (state?.events || []).some(event => event.id === id && event.status === 'open') ||
  (state?.rules || []).some(rule => rule.id === id && rule.status === 'active');

const archiveClearedIn = state => !(state?.buckets?.archiveRecords || []).length && !(state?.buckets?.archiveCompleted || []).length;

export { createRecordCommits, eventCompletedIn, recordArchivedIn, recordPurgedFrom, recordRestoredIn, archiveClearedIn };
