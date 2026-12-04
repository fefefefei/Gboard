import { getBuckets } from './calendar.js';
import { registerFocusLists, renderExpandableCardHtml } from './record-components.js';

function renderOverdueBoard(container) {
  const { overdue } = getBuckets();
  container.innerHTML = `
    <div class="subview-card" data-module="overdue-board">
      <div class="subview-head"><span class="subview-title overdue-title">逾期事件</span></div>
      <div class="ex-list-scroll" data-scroll="overdue">
        <div class="ex-list" data-list="overdue">${overdue.map(ev => renderExpandableCardHtml(ev, 'overdue')).join('')}</div>
      </div>
    </div>
  `;
  registerFocusLists(container);
}

export { renderOverdueBoard };
