import { createSaveCommit } from './save-commit.js';

// 依据 ADR-0006：unknown 核对须覆盖「已写入但未收到回复」。编辑的记录本就存在，只看 id 会把
// 静默未写入的保存误判为成功，因此编辑按本次载荷的字段逐一核对（参照 tag-save.tagWrittenIn）；
// 集合字段（weekdays）按无序集合、对象字段（schedule）按键序无关比较，原生补充字段不参与。
const sameFieldValue = (written, stored) => {
  if (Array.isArray(written)) return Array.isArray(stored) && written.length === stored.length && written.every(item => stored.includes(item));
  if (written && typeof written === 'object') {
    return Boolean(stored) && typeof stored === 'object' && !Array.isArray(stored)
      && Object.entries(written).every(([field, value]) => sameFieldValue(value, stored[field]));
  }
  return written === stored;
};

function saveWrittenIn(records, saved) {
  return (records || []).some(record => record.id === saved.id
    && Object.entries(saved).every(([field, value]) => sameFieldValue(value, record[field])));
}

// 编排 Event Editor 的一次保存意图：拦截重复、核对未知结果、恢复可编辑（ADR-0006）
function startEditorSave({ draft, prepared, send, verify, editorOpen, onNavigate, onError, onBusyChange, schedule }) {
  if (draft.commit) return false;
  let busy = false;
  const setBusy = next => {
    if (busy === next) return;
    busy = next;
    onBusyChange(next);
  };
  const commit = createSaveCommit({
    send,
    verify,
    schedule,
    onStateChange: (state, detail) => {
      if (detail.interim) return;
      if (state !== 'submitting') draft.commit = null;
      setBusy(state === 'submitting');
      if (state === 'committed') {
        if (editorOpen()) onNavigate(prepared.target);
        return;
      }
      if (state === 'failed') return onError(detail.error?.message || '保存失败');
      if (state === 'unknown') return onError('保存结果未确认');
    }
  });
  draft.commit = commit;
  commit.start();
  return true;
}

export { saveWrittenIn, startEditorSave };
