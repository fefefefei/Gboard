import { getBuckets } from './calendar.js';
import { railPress, ui } from './state.js';
import { registerFocusLists, renderRecordContent, renderTieredRecordList } from './record-components.js';
import { perspectiveDock } from './perspective-dock.js';
import { setActiveCol } from './focus-card.js';

const OVERVIEW_COLUMNS = {
  pending: { label: '今日待办' },
  completed: { label: '今日已完成' }
};

const PENDING_TIERS = [
  { key: 'today', context: 'overview' },
  { key: 'anytime', context: 'overview' },
  { key: 'future', context: 'overview-future' }
];

function renderOverview(container) {
  const buckets = getBuckets();
  const showingPending = ui.activeCol === 'pending';
  const rail = showingPending ? buckets.completed : buckets.pending;
  const railKey = showingPending ? 'completed' : 'pending';
  const railLabel = OVERVIEW_COLUMNS[railKey].label;
  const tiers = showingPending
    ? PENDING_TIERS.map(tier => ({ records: buckets[tier.key], context: tier.context }))
    : [{ records: buckets.completed, context: 'overview' }];

  const previousRail = container.querySelector('[data-list="overview-rail"]');
  const previousKey = previousRail?.dataset.railKey;
  const previousCards = previousKey === railKey ? [...previousRail.children] : [];

  container.innerHTML = `
    <div class="board-two-cols" data-module="overview">
      <div class="col-pane compressed" data-module="tag-rail" role="button" tabindex="0" aria-label="${railLabel}" title="${railLabel}">
        <div class="ex-list-scroll" data-scroll="overview-rail">
          <div class="ex-list" data-list="overview-rail" data-rail-key="${railKey}" aria-hidden="true">
            ${rail.map(ev => `<div class="ex-card rail-card" data-card-id="${ev.id}"><div class="ex-head"><span class="tag-badge-slot" data-tag-slot data-tag-id="${ev.tagId ?? ''}" data-tag-cls="tag-badge"></span></div></div>`).join('')}
          </div>
        </div>
      </div>
      <div class="subview-card overview-detail">
        ${renderRecordContent(OVERVIEW_COLUMNS[ui.activeCol].label, 'overview-detail',
          renderTieredRecordList('overview-detail', tiers))}
      </div>
    </div>
  `;

  const nextRail = container.querySelector('[data-list="overview-rail"]');
  previousCards.forEach(card => {
    const replacement = [...nextRail.children].find(item => item.dataset.cardId === card.dataset.cardId);
    if (replacement) {
      delete card.dataset.railExit;
      card.innerHTML = replacement.innerHTML;
      replacement.replaceWith(card);
    } else {
      card.dataset.railExit = 'true';
      nextRail.appendChild(card);
    }
  });

  const pane = container.querySelector('.compressed');
  pane.addEventListener('pointerdown', e => { if (e.button === 0) railPress.retarget(0.97); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => pane.addEventListener(type, () => { railPress.retarget(1); }));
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
