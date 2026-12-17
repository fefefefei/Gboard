import { boardState, ui, viewState } from './state.js';
import { registerFocusLists } from './record-components.js';
import { focusDeck } from './focus-card.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { createRecordCommits, archiveClearedIn } from './record-commits.js';
import { viewDisposers } from './view-effects.js';
import { mountArchiveViewSlot } from '../src/components/ArchiveBox.jsx';

// 永久清理走写入契约：确认即提交；提交实例按注入的 execute 惰性创建，同一 execute 的
// 重渲染复用同一实例（拦截重复提交的活跃表不随渲染丢弃），execute 变化即测试隔离边界。
let archiveCommits = null;
let archiveCommitsExecute = null;

// 迁移期挂载桥（#119 收口）：Archive Box 视角由 React 身份渲染，分区与卡片 DOM 经
// RecordCard 切片复用 record-components 唯一来源；整箱清理的写入契约会话留在本模块，
// 挂载即绑定手势，卸载先销毁挂载再收口会话，与旧 teardownPurgeHold 时序一致。
let archiveViewSlot = null;

function renderArchiveView(container, { execute } = {}) {
  archiveViewSlot?.dispose();
  archiveViewSlot = null;
  const run = execute || nativeCommand;
  if (!archiveCommits || archiveCommitsExecute !== run) {
    archiveCommits = createRecordCommits({ execute: run });
    archiveCommitsExecute = run;
  }
  if (!container || container.nodeType !== 1) return;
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
  archiveViewSlot = mountArchiveViewSlot(container, {
    sections: [
      { key: 'inactive', label: '已停用 / 已归档', records: boardState.store.buckets.archiveRecords },
      { key: 'history', label: '历史已完成', records: boardState.store.buckets.archiveCompleted }
    ],
    onConfirmPurge: () => {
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
      if (!session.ownsExit || session.exitSettled) return;
      focusDeck.exitCards(container.querySelectorAll('.ex-card'), () => { session.exitSettled = true; settle(); });
    },
    onTeardownPurge: () => {
      if (session.ownsExit && !session.exitSettled && !session.done) {
        session.exitSettled = true;
        settle();
      }
    }
  });
  viewDisposers.push(() => {
    archiveViewSlot?.dispose();
    archiveViewSlot = null;
  });
  registerFocusLists(container);
}

export { renderArchiveView };
