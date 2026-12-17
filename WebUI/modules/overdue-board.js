import { getBuckets } from './calendar.js';
import { createRecordViewController } from './record-view.js';

const controller = createRecordViewController({ view: 'overdue' });

function overdueViewProps() {
  return {
    records: getBuckets().overdue,
    exitingIds: controller.exitingIds(),
    onAction: controller.action,
    onExitSettled: controller.onExitSettled,
    onFocusChange: controller.focus,
    onTeardown: controller.teardown
  };
}

export { overdueViewProps };
