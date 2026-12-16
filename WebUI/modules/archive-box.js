import { boardState, ui, viewState } from './state.js';
import { registerFocusLists, renderRecordContent, renderRecordSection } from './record-components.js';
import { renderHoldConfirmBtnHtml, bindHoldConfirmBtn } from './hold-confirm.js';
import { focusDeck } from './focus-card.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { createRecordCommits, archiveClearedIn } from './record-commits.js';

// 永久清理走写入契约：确认即提交，实例跨重渲染存活以拦截重复提交
let archiveCommits = createRecordCommits({ execute: nativeCommand });

function renderArchiveView(container, { execute } = {}) {
  if (execute) archiveCommits = createRecordCommits({ execute });
  const inactive = boardState.store.buckets.archiveRecords;
  const history = boardState.store.buckets.archiveCompleted;
  const actions = inactive.length || history.length ? `<div class="subview-actions">${renderHoldConfirmBtnHtml({ variant: 'danger', size: 'sm', label: '长按清空归档箱', attrs: 'data-purge-archive' })}</div>` : '';
  container.innerHTML = `
    <div class="subview-card" data-module="archive-box">
      ${renderRecordContent('归档', 'archive',
        renderRecordSection('inactive', '已停用 / 已归档', inactive, 'archive') +
        renderRecordSection('history', '历史已完成', history, 'archive'), actions)}
    </div>
  `;
  // done 终态闩：giveUp（含失败晚于退场起点）与 settle 恰有一个收尾会话，反馈计数恰扣一次。
  const session = { ownsExit: false, commitSettled: false, exitSettled: false, done: false };
  const settle = () => {
    if (!session.commitSettled || !session.exitSettled || session.done) return;
    session.done = true;
    viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
  };
  const giveUp = message => {
    if (session.done) return;
    session.done = true;
    session.ownsExit = false;
    viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
    ui.lastAction = `error:${message}`;
    reportNativeError(new Error(message));
  };
  bindHoldConfirmBtn(container.querySelector('[data-purge-archive]'), {
    withConfetti: false,
    onConfirm: () => {
      viewState.confirmFeedbacks += 1;
      session.ownsExit = archiveCommits.start({
        id: 'purgeArchive',
        command: 'purgeArchive',
        payload: {},
        verify: async () => archiveClearedIn(await nativeCommand('syncCalendar', {})),
        onCommitted: () => { session.commitSettled = true; settle(); },
        onFailed: error => giveUp(error?.message || '清理失败'),
        onUnknown: () => giveUp('清理结果未确认')
      });
    },
    onFeedbackEnd: () => {
      if (!session.ownsExit || session.exitSettled) return;
      focusDeck.exitCards(container.querySelectorAll('.ex-card'), () => { session.exitSettled = true; settle(); });
    }
  });
  registerFocusLists(container);
}

export { renderArchiveView };
