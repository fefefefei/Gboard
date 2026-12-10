import { boardState } from './state.js';
import { registerFocusLists, renderRecordContent, renderRecordSection } from './record-components.js';
import { renderHoldConfirmBtnHtml, bindHoldConfirmBtn } from './hold-confirm.js';
import { focusDeck } from './focus-card.js';
import { nativeCommand, reportNativeError } from './native-state.js';

function renderArchiveView(container) {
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
  bindHoldConfirmBtn(container.querySelector('[data-purge-archive]'), {
    hasPendingExits: focusDeck.hasPendingExits,
    withConfetti: false,
    onConfirm: () => focusDeck.exitCards(container.querySelectorAll('.ex-card'), () => {
      nativeCommand('purgeArchive').catch(reportNativeError);
    })
  });
  registerFocusLists(container);
}

export { renderArchiveView };
