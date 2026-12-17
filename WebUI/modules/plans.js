import { boardState } from './state.js';
import { getBuckets } from './calendar.js';
import { createRecordViewController } from './record-view.js';

const controller = createRecordViewController({ view: 'plans' });

function plansViewProps() {
  return {
    sections: [
      { key: 'rules', label: '循环计划', records: boardState.store.buckets.plansRules },
      { key: 'future', label: '未来事项', records: getBuckets().plansEvents }
    ],
    exitingIds: controller.exitingIds(),
    onAction: controller.action,
    onExitSettled: controller.onExitSettled,
    onFocusChange: controller.focus,
    onTeardown: controller.teardown
  };
}

export { plansViewProps };
