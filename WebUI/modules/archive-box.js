import { boardState } from './state.js';
import { registerFocusLists, renderRecordContent, renderRecordSection } from './record-components.js';

function renderArchiveView(container) {
  const inactive = boardState.store.buckets.archiveRecords;
  const history = boardState.store.buckets.archiveCompleted;
  container.innerHTML = `
    <div class="subview-card" data-module="archive-box">
      ${renderRecordContent('归档', 'archive',
        renderRecordSection('inactive', '已停用 / 已归档', inactive, 'archive') +
        renderRecordSection('history', '历史已完成', history, 'archive'))}
    </div>
  `;
  registerFocusLists(container);
}

export { renderArchiveView };
