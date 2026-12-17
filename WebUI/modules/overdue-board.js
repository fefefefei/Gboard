import { getBuckets } from './calendar.js';

function overdueViewProps() {
  return { records: getBuckets().overdue };
}

export { overdueViewProps };
