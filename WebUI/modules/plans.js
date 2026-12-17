import { boardState } from './state.js';
import { getBuckets } from './calendar.js';

function plansViewProps() {
  return {
    sections: [
      { key: 'rules', label: '循环计划', records: boardState.store.buckets.plansRules },
      { key: 'future', label: '未来事项', records: getBuckets().plansEvents }
    ]
  };
}

export { plansViewProps };
