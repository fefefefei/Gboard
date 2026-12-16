import { boardState, ui, viewState } from './state.js';
import { registerFocusLists, renderRecordContent, renderRecordSection } from './record-components.js';
import { renderHoldConfirmBtnHtml, bindHoldConfirmBtn } from './hold-confirm.js';
import { focusDeck } from './focus-card.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { createRecordCommits, archiveClearedIn } from './record-commits.js';

// 永久清理走写入契约：确认即提交；提交实例按注入的 execute 惰性创建，同一 execute 的
// 重渲染复用同一实例（拦截重复提交的活跃表不随渲染丢弃），execute 变化即测试隔离边界。
let archiveCommits = null;
let archiveCommitsExecute = null;
// 重渲染即丢弃旧 hold 挂载的 DOM：先销毁并把未决退场按已收口结算，提交仍照常收尾
let teardownPurgeHold = null;

function renderArchiveView(container, { execute } = {}) {
  const run = execute || nativeCommand;
  if (!archiveCommits || archiveCommitsExecute !== run) {
    archiveCommits = createRecordCommits({ execute: run });
    archiveCommitsExecute = run;
  }
  teardownPurgeHold?.();
  teardownPurgeHold = null;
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
  const mount = bindHoldConfirmBtn(container.querySelector('[data-purge-archive]'), {
    withConfetti: false,
    onConfirm: () => {
      // 反馈计数只在提交身份成立时入账：同记录提交中再确认不叠加（否则计数永不回落，状态同步被无限推迟）
      session.ownsExit = archiveCommits.start({
        id: 'purgeArchive',
        command: 'purgeArchive',
        payload: {},
        verify: async () => archiveClearedIn(await run('syncCalendar', {})),
        onCommitted: () => { session.commitSettled = true; settle(); },
        onFailed: error => giveUp(error?.message || '清理失败'),
        onUnknown: () => giveUp('清理结果未确认')
      });
      if (session.ownsExit) viewState.confirmFeedbacks += 1;
    },
    onFeedbackEnd: () => {
      if (!session.ownsExit || session.exitSettled) return;
      focusDeck.exitCards(container.querySelectorAll('.ex-card'), () => { session.exitSettled = true; settle(); });
    }
  });
  if (mount) {
    teardownPurgeHold = () => {
      mount.destroy();
      if (session.ownsExit && !session.exitSettled && !session.done) {
        session.exitSettled = true;
        settle();
      }
    };
  }
  registerFocusLists(container);
}

export { renderArchiveView };
