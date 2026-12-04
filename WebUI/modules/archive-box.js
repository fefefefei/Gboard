import { boardState } from './state.js';
import { registerFocusLists, renderRecordContent, renderRecordSection } from './record-components.js';

function renderArchiveView(container) {
  const inactive = [...boardState.store.rules, ...boardState.store.events]
    .filter(record => record.status === 'archived' && !record.completedAt)
    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
  const history = boardState.store.events.filter(ev => ev.status === 'archived' && ev.completedAt)
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt));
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
