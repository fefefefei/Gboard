import { getBuckets, getTag } from './calendar.js';
import { railPress, ui } from './state.js';
import { renderTagBadgeHtml } from './tag.js';
import { registerFocusLists, renderRecordContent, renderRecordList } from './record-components.js';
import { perspectiveDock } from './perspective-dock.js';
import { setActiveCol } from './focus-card.js';

const OVERVIEW_COLUMNS = {
  pending: { label: '今日待办' },
  completed: { label: '今日已完成' }
};

function renderOverview(container) {
  const { pending, completed } = getBuckets();
  const showingPending = ui.activeCol === 'pending';
  const detail = showingPending ? pending : completed;
  const rail = showingPending ? completed : pending;
  const railKey = showingPending ? 'completed' : 'pending';
  const railLabel = OVERVIEW_COLUMNS[railKey].label;

  container.innerHTML = `
    <div class="board-two-cols" data-module="overview">
      <div class="col-pane compressed" role="button" tabindex="0" aria-label="${railLabel}" title="${railLabel}">
        <div class="ex-list-scroll" data-scroll="overview-rail">
          <div class="ex-list" data-list="overview-rail" aria-hidden="true">
            ${rail.map(ev => `<div class="ex-card rail-card" data-card-id="${ev.id}"><div class="ex-head">${renderTagBadgeHtml(getTag(ev.tagId))}</div></div>`).join('')}
          </div>
        </div>
      </div>
      <div class="subview-card overview-detail">
        ${renderRecordContent(OVERVIEW_COLUMNS[ui.activeCol].label, 'overview-detail',
          renderRecordList('overview-detail', detail, 'overview'))}
      </div>
    </div>
  `;

  const pane = container.querySelector('.compressed');
  pane.addEventListener('pointerdown', e => { if (e.button === 0) railPress.t = 0.97; });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => pane.addEventListener(type, () => { railPress.t = 1; }));
  function toggleRail(keepFocus) {
    if (perspectiveDock.isExpanded()) perspectiveDock.setExpanded(false);
    setActiveCol(railKey, keepFocus);
  }
  pane.addEventListener('click', e => {
    e.stopPropagation();
    toggleRail(false);
  });
  pane.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleRail(true);
    }
  });
  registerFocusLists(container);
}

export { renderOverview };
