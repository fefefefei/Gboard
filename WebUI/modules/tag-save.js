import { createSaveCommit } from './save-commit.js';

// 依据 ADR-0006：同一 Tag 的写入（创建/换色/换图标/删除）共用操作身份并互斥，
// 结果区分提交中/成功/明确未写入/结果未知；提交独立于 Tag Picker 组件生命周期。
function createTagWrites({ schedule } = {}) {
  const active = new Map();
  function start({ id, send, verify = null, onCommitted = null, onError = null }) {
    if (active.has(id)) return false;
    const commit = createSaveCommit({
      send,
      verify,
      schedule,
      onStateChange: (state, detail) => {
        if (detail.interim) return;
        if (state !== 'submitting' && active.get(id) === commit) active.delete(id);
        if (state === 'committed') return onCommitted?.();
        if (state === 'failed') return onError?.(detail.error?.message || 'Tag 保存失败');
        if (state === 'unknown') return onError?.('Tag 保存结果未确认');
      }
    });
    active.set(id, commit);
    commit.start();
    return true;
  }
  return { start, pending: id => active.has(id) };
}

// 权威核对：upsert 语义下同 id 且字段与本次意图一致才算写入（换色/换图标不能只看存在）
function tagWrittenIn(state, tag) {
  return (state?.tags || []).some(item => item.id === tag.id && item.color === tag.color && item.icon === tag.icon);
}

// 权威核对：删除要求 Tag 消失且 rules/events 的关联已回迁（副作用一并核对，ADR-0006）
function tagRemovedFrom(state, id) {
  const gone = !(state?.tags || []).some(item => item.id === id);
  const rebound = !(state?.rules || []).some(rule => rule.tagId === id) && !(state?.events || []).some(event => event.tagId === id);
  return gone && rebound;
}

export { createTagWrites, tagWrittenIn, tagRemovedFrom };
