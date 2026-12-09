import { boardState } from './state.js';
import { simNow } from './environment.js';
import { eventTime, formatYMD, localTimestamp, recurringReminder, weekdayNames, isOverdue as overdue, formatEventTime as eventLabel, formatCountdown as countdown } from './board-calendar.js';

const isOverdue = (event, now = simNow()) => overdue(event, now);
const formatEventTime = (event, now = simNow()) => eventLabel(event, now);
const formatCountdown = (event, now = simNow()) => countdown(event, now);
function getBuckets() {
  const buckets = boardState.store.buckets;
  const day = formatYMD(simNow());
  const isFuture = event => eventTime(event).slice(0, 10) > day && event.reopenedOn !== day;
  return { ...buckets, pending: buckets.overviewPending, completed: buckets.overviewCompleted, future: buckets.overviewPending.filter(isFuture),
    today: buckets.overviewPending.filter(event => eventTime(event) && !isFuture(event)),
    anytime: buckets.overviewPending.filter(event => !eventTime(event)) };
}

export { formatYMD, localTimestamp, recurringReminder, eventTime, weekdayNames, isOverdue, formatEventTime, formatCountdown, getBuckets };
