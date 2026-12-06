import { boardState } from './state.js';
import { simNow } from './preview-store.js';
import { isNative } from './environment.js';

const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const formatYMD = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const localTimestamp = d => `${formatYMD(d)}T${d.toTimeString().slice(0, 8)}`;
const recurringReminder = (day, level, time) => level === 'alert' ? `${day}T${time}:00` : null;
const eventTime = ev => ev.scheduledAt || ev.dueAt || ev.remindAt || '';
const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
const archiveEvent = (ev, now) => {
  ev.status = 'archived';
  ev.archivedAt = localTimestamp(now);
};

function isOverdue(ev, now = simNow()) {
  if (ev.status !== 'open') return false;
  if (ev.reopenedOn) return ev.reopenedOn < formatYMD(now);
  if (ev.scheduledAt) return ev.scheduledAt.slice(0, 10) < formatYMD(now);
  if (!ev.dueAt) return false;
  if (ev.dueAt.length === 10) return ev.dueAt < formatYMD(now);
  return new Date(ev.dueAt).getTime() < now.getTime();
}

function formatEventTime(ev, now = simNow()) {
  const raw = eventTime(ev);
  if (!raw) return '';
  const today = formatYMD(now);
  const [year, month, day] = raw.slice(0, 10).split('-').map(Number);
  const date = raw.slice(0, 10) === today ? '' : `${year === now.getFullYear() ? '' : year + '/'}${month}/${day}`;
  return [date, raw.length === 10 ? '全天' : raw.slice(11, 16)].filter(Boolean).join(' ');
}

function getBuckets(now = simNow()) {
  const day = formatYMD(now);
  const byID = (a, b) => (a.id < b.id ? -1 : 1);
  const byTime = (a, b) => eventTime(a).localeCompare(eventTime(b)) || byID(a, b);
  const open = boardState.store.events.filter(ev => ev.status === 'open');
  const overdue = open.filter(ev => isOverdue(ev, now)).sort(byTime);
  const onTime = open.filter(ev => !isOverdue(ev, now));
  // 第一层必须带排期时间，无排期事件才不会同时落入第一、二层
  const today = onTime.filter(ev => eventTime(ev) && (ev.reopenedOn || eventTime(ev).slice(0, 10)) === day).sort(byTime);
  const anytime = onTime.filter(ev => !eventTime(ev)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || byID(a, b));
  const future = onTime.filter(ev => ev.kind === 'adhoc' && eventTime(ev).slice(0, 10) > day && ev.reopenedOn !== day).sort(byTime);
  const completed = boardState.store.events
    .filter(ev => ev.status === 'completed' && ev.completedAt?.slice(0, 10) === day)
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt) || byID(b, a));
  return { overdue, today, anytime, pending: [...today, ...anytime, ...future], completed, future };
}

function formatCountdown(ev, now = simNow()) {
  const today = formatYMD(now);
  if (ev.status !== 'open' || isOverdue(ev, now) || ev.kind !== 'adhoc' || ev.reopenedOn === today) return '';
  const due = (ev.dueAt ?? '').slice(0, 10);
  if (!due || due <= today) return '';
  const [year, month, day] = due.split('-').map(Number);
  // UTC 日差按本地日历日期计数，不受夏令时的非整天偏移影响
  const days = (Date.UTC(year, month - 1, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000;
  return `${days} 天后`;
}

function doesScheduleMatchDate(schedule, date) {
  return schedule.kind === 'daily' || schedule.weekdays.includes(date.getDay());
}

function syncCalendar(now = simNow(), from = now) {
  if (isNative) return false;
  const today = formatYMD(now);
  const stamp = localTimestamp(now);
  const oldEvents = boardState.store.events.length;
  const oldRules = boardState.store.rules.length;
  let changed = false;

  boardState.store.events.forEach(ev => {
    if (ev.status === 'completed' && ev.completedAt?.slice(0, 10) < today) {
      archiveEvent(ev, now);
      changed = true;
    }
  });

  const usedDays = new Set(boardState.store.events.filter(ev => ev.ruleId && ev.scheduledAt)
    .map(ev => `${ev.ruleId}:${ev.scheduledAt.slice(0, 10)}`));
  for (const date = new Date(startOfDay(from)); date <= now; date.setDate(date.getDate() + 1)) {
    const day = formatYMD(date);
    boardState.store.rules.forEach(rule => {
      const key = `${rule.id}:${day}`;
      if (rule.status !== 'active' || day < rule.createdAt.slice(0, 10) ||
          usedDays.has(key) || rule.skippedDays?.includes(day) || !doesScheduleMatchDate(rule.schedule, date)) return;
      boardState.store.events.push({
        id: `event-${key}`, kind: 'scheduled', ruleId: rule.id, title: rule.title, tagId: rule.tagId,
        note: rule.defaultNote, scheduledAt: rule.schedule.time ? `${day}T${rule.schedule.time}:00` : day,
        remindAt: recurringReminder(day, rule.reminderLevel, rule.schedule.remindTime || rule.schedule.time),
        reminderLevel: rule.reminderLevel, status: 'open', createdAt: stamp
      });
      changed = true;
    });
  }

  if (boardState.store.prefs.archivePurgeDays > 0) {
    const cutoff = new Date(now);
    cutoff.setDate(cutoff.getDate() - boardState.store.prefs.archivePurgeDays);
    const expires = record => record.status === 'archived' && record.archivedAt && new Date(record.archivedAt) <= cutoff;
    boardState.store.events = boardState.store.events.filter(ev => ev.completedAt || !expires(ev));
    const expiredRules = new Set(boardState.store.rules.filter(expires).map(rule => rule.id));
    boardState.store.rules = boardState.store.rules.filter(rule => !expiredRules.has(rule.id));
    boardState.store.events.forEach(ev => { if (expiredRules.has(ev.ruleId)) ev.ruleId = null; });
  }
  return changed || oldEvents !== boardState.store.events.length || oldRules !== boardState.store.rules.length;
}

export { formatYMD, localTimestamp, recurringReminder, eventTime, weekdayNames, archiveEvent, isOverdue, formatEventTime, formatCountdown, getBuckets, syncCalendar };
