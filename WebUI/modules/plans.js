import { boardState } from './state.js';
import { getBuckets } from './calendar.js';
import { registerFocusLists, renderRecordContent, renderRecordSection } from './record-components.js';

function renderPlans(container) {
  const rules = boardState.store.rules.filter(rule => rule.status === 'active').sort((a, b) => (a.schedule.time || a.schedule.remindTime || '').localeCompare(b.schedule.time || b.schedule.remindTime || ''));
  const { future } = getBuckets();
  container.innerHTML = `
    <div class="subview-card" data-module="plans">
      ${renderRecordContent('计划', 'plans',
        renderRecordSection('rules', '循环计划', rules, 'plans') +
        renderRecordSection('future', '未来事项', future, 'plans'))}
    </div>
  `;
  registerFocusLists(container);
}

export { renderPlans };
