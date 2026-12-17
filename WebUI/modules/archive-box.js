import { boardState, ui, viewState } from './state.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { createRecordCommits, archiveClearedIn } from './record-commits.js';
import { recordCardId } from './record-components.js';
import { createRecordViewController } from './record-view.js';

// 永久清理走写入契约：确认即提交；提交实例按注入的 execute 惰性创建，同一 execute 的
// 重渲染复用同一实例（拦截重复提交的活跃表不随渲染丢弃），execute 变化即测试隔离边界。
let archiveCommits = null;
let archiveCommitsExecute = null;
let archiveSession = null;

const controller = createRecordViewController({ view: 'archive' });

function claimSession() {
  if (!archiveSession || archiveSession.done) {
    archiveSession = { ownsExit: false, commitSettled: false, exitSettled: false, done: false };
  }
  return archiveSession;
}

function archiveCardIds() {
  const buckets = boardState.store.buckets;
  return [...buckets.archiveRecords, ...buckets.archiveCompleted].map(recordCardId);
}

// 整箱清理的写入契约会话留在控制器，React 只投影状态并在卸载时收口未完成的退场。
function archiveViewProps({ execute } = {}) {
  const run = execute || nativeCommand;
  if (!archiveCommits || archiveCommitsExecute !== run) {
    archiveCommits = createRecordCommits({ execute: run });
    archiveCommitsExecute = run;
  }
  const settle = () => {
    const session = claimSession();
    if (!session.commitSettled || !session.exitSettled || session.done) return;
    session.done = true;
    viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
  };
  const giveUp = message => {
    const session = claimSession();
    if (session.done) return;
    session.done = true;
    session.ownsExit = false;
    viewState.confirmFeedbacks = Math.max(0, viewState.confirmFeedbacks - 1);
    ui.lastAction = `error:${message}`;
    reportNativeError(new Error(message));
  };
  return {
    sections: [
      { key: 'inactive', label: '已停用 / 已归档', records: boardState.store.buckets.archiveRecords },
      { key: 'history', label: '历史已完成', records: boardState.store.buckets.archiveCompleted }
    ],
    exitingIds: controller.exitingIds(),
    onAction: controller.action,
    onExitSettled: controller.onExitSettled,
    onFocusChange: controller.focus,
    onTeardown: controller.teardown,
    onConfirmPurge: () => {
      const session = claimSession();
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
    onFeedbackEndPurge: () => {
      const session = claimSession();
      if (!session.ownsExit || session.exitSettled) return;
      controller.exitAll(archiveCardIds(), () => {
        session.exitSettled = true;
        settle();
      });
    },
    onTeardownPurge: () => {
      const session = claimSession();
      if (session.ownsExit && !session.exitSettled && !session.done) {
        session.exitSettled = true;
        settle();
      }
    }
  };
}

export { archiveViewProps };
