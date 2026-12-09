const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const formatYMD = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const localTimestamp = d => `${formatYMD(d)}T${d.toTimeString().slice(0, 8)}`;
const recurringReminder = (day, level, time) => level === 'alert' ? `${day}T${time}:00` : null;
const eventTime = ev => ev.scheduledAt || ev.dueAt || '';
const weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
const archiveEvent = (ev, now) => {
  ev.status = 'archived';
  ev.archivedAt = localTimestamp(now);
};

function isOverdue(ev, now = new Date()) {
  if (ev.status !== 'open') return false;
  if (ev.reopenedOn) return ev.reopenedOn < formatYMD(now);
  if (ev.scheduledAt) return ev.scheduledAt.slice(0, 10) < formatYMD(now);
  if (!ev.dueAt) return false;
  if (ev.dueAt.length === 10) return ev.dueAt < formatYMD(now);
  return new Date(ev.dueAt).getTime() < now.getTime();
}

function formatEventTime(ev, now = new Date()) {
  const raw = eventTime(ev);
  if (!raw) return '';
  const today = formatYMD(now);
  const [year, month, day] = raw.slice(0, 10).split('-').map(Number);
  const date = raw.slice(0, 10) === today ? '' : `${year === now.getFullYear() ? '' : year + '/'}${month}/${day}`;
  return [date, raw.length === 10 ? '全天' : raw.slice(11, 16)].filter(Boolean).join(' ');
}

function computeBuckets(store, now = new Date()) {
  const day = formatYMD(now);
  const byID = (a, b) => (a.id < b.id ? -1 : 1);
  const byTime = (a, b) => eventTime(a).localeCompare(eventTime(b)) || byID(a, b);
  const open = store.events.filter(ev => ev.status === 'open');
  const overdue = open.filter(ev => isOverdue(ev, now)).sort(byTime);
  const onTime = open.filter(ev => !isOverdue(ev, now));
  // 第一层必须带排期时间，无排期事件才不会同时落入第一、二层
  const today = onTime.filter(ev => eventTime(ev) && (ev.reopenedOn || eventTime(ev).slice(0, 10)) === day).sort(byTime);
  const anytime = onTime.filter(ev => !eventTime(ev)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || byID(a, b));
  const future = onTime.filter(ev => eventTime(ev).slice(0, 10) > day && ev.reopenedOn !== day).sort(byTime);
  const completed = store.events
    .filter(ev => ev.status === 'completed' && ev.completedAt?.slice(0, 10) === day)
    .sort((a, b) => a.completedAt.localeCompare(b.completedAt) || byID(a, b));
  const byDescending = key => (a, b) => (b[key] || '').localeCompare(a[key] || '') || byID(b, a);
  const archived = [...store.rules, ...store.events].filter(record => record.status === 'archived' && !record.completedAt).sort(byDescending('archivedAt'));
  const history = store.events.filter(event => event.status === 'archived' && event.completedAt).sort(byDescending('completedAt'));
  return { overviewPending: [...today, ...anytime, ...future], overviewCompleted: completed, overdue,
    plansRules: store.rules.filter(rule => rule.status === 'active').sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || byID(a, b)), plansEvents: future.filter(ev => ev.kind === 'adhoc'),
    archiveRecords: archived, archiveCompleted: history };

}

function formatCountdown(ev, now = new Date()) {
  const today = formatYMD(now);
  if (ev.status !== 'open' || isOverdue(ev, now) || ev.reopenedOn === today) return '';
  const due = eventTime(ev).slice(0, 10);
  if (!due || due <= today) return '';
  const [year, month, day] = due.split('-').map(Number);
  // UTC 日差按本地日历日期计数，不受夏令时的非整天偏移影响
  const days = (Date.UTC(year, month - 1, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000;
  return days <= 7 ? `${days} 天后` : `${year === now.getFullYear() ? '' : year + '年'}${month}月${day}日`;
}

function doesScheduleMatchDate(schedule, date) {
  return schedule.kind === 'daily' || schedule.weekdays.includes(date.getDay());
}

function syncPreviewCalendar(store, now = new Date(), from = now) {
  const today = formatYMD(now);
  const stamp = localTimestamp(now);
  const oldEvents = store.events.length;
  const oldRules = store.rules.length;
  let changed = false;

  store.events.forEach(ev => {
    if (ev.status === 'completed' && ev.completedAt?.slice(0, 10) < today) {
      archiveEvent(ev, now);
      changed = true;
    }
  });

  const usedDays = new Set(store.events.filter(ev => ev.ruleId && ev.scheduledAt)
    .map(ev => `${ev.ruleId}:${ev.scheduledAt.slice(0, 10)}`));
  for (const date = new Date(startOfDay(from)); date <= now; date.setDate(date.getDate() + 1)) {
    const day = formatYMD(date);
    store.rules.forEach(rule => {
      const key = `${rule.id}:${day}`;
      if (rule.status !== 'active' || day < rule.createdAt.slice(0, 10) ||
          usedDays.has(key) || rule.skippedDays?.includes(day) || !doesScheduleMatchDate(rule.schedule, date)) return;
      store.events.push({
        id: `event-${key}`, kind: 'scheduled', ruleId: rule.id, title: rule.title, tagId: rule.tagId,
        note: rule.defaultNote, scheduledAt: rule.schedule.time ? `${day}T${rule.schedule.time}:00` : day,
        remindAt: recurringReminder(day, rule.reminderLevel, rule.schedule.remindTime || rule.schedule.time),
        reminderLevel: rule.reminderLevel, status: 'open', createdAt: stamp
      });
      changed = true;
    });
  }

  for (const rule of store.rules.filter(rule => rule.status === 'active' && rule.schedule.kind === 'weekly')) {
    const instances = store.events.filter(ev => ev.ruleId === rule.id && ev.scheduledAt);
    if (instances.some(ev => ev.scheduledAt.slice(0, 10) === today) ||
        instances.some(ev => ev.status === 'open' && ev.scheduledAt.slice(0, 10) > today)) continue;
    for (let offset = 1; offset <= 7; offset++) {
      const date = new Date(startOfDay(now));
      date.setDate(date.getDate() + offset);
      const day = formatYMD(date), key = `${rule.id}:${day}`;
      if (usedDays.has(key) || rule.skippedDays?.includes(day) || !doesScheduleMatchDate(rule.schedule, date)) continue;
      store.events.push({ id: `event-${key}`, kind: 'scheduled', ruleId: rule.id, title: rule.title, tagId: rule.tagId,
        note: rule.defaultNote, scheduledAt: rule.schedule.time ? `${day}T${rule.schedule.time}:00` : day,
        remindAt: recurringReminder(day, rule.reminderLevel, rule.schedule.remindTime || rule.schedule.time),
        reminderLevel: rule.reminderLevel, status: 'open', instanceEdited: false, createdAt: stamp });
      changed = true;
      break;
    }
  }

  if (store.prefs.archivePurgeDays > 0) {
    const cutoff = new Date(now);
    cutoff.setDate(cutoff.getDate() - store.prefs.archivePurgeDays);
    const expires = record => record.status === 'archived' && record.archivedAt && new Date(record.archivedAt) <= cutoff;
    store.events = store.events.filter(ev => ev.completedAt || !expires(ev));
    const expiredRules = new Set(store.rules.filter(expires).map(rule => rule.id));
    store.rules = store.rules.filter(rule => !expiredRules.has(rule.id));
    store.events.forEach(ev => { if (expiredRules.has(ev.ruleId)) ev.ruleId = null; });
  }
  return changed || oldEvents !== store.events.length || oldRules !== store.rules.length;
}

export { formatYMD, localTimestamp, recurringReminder, eventTime, weekdayNames, archiveEvent, isOverdue, formatEventTime, formatCountdown, computeBuckets, syncPreviewCalendar };
