import { createSaveCommit } from './save-commit.js';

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

export { startEditorSave };
