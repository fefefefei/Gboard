import { newRecordId } from './record-id.js';
import { eventTime, formatYMD, isOverdue, recurringReminder } from './board-calendar.js';

function createEventDraft({ rule, event, tagId = rule?.tagId || event?.tagId || 'default', now = () => new Date(), id = newRecordId } = {}) {
  const original = event ? structuredClone(event) : null;
  const locked = Boolean(rule || event);
  const due = event?.dueAt || '';
  const state = {
    ruleId: rule?.id, eventId: event?.id,
    type: rule ? 'rule' : event?.kind === 'scheduled' ? 'instance' : 'once',
    title: rule?.title || event?.title || '', note: rule?.defaultNote || event?.note || '', tagId,
    scheduled: Boolean(due), dueDate: due.slice(0, 10), dueTime: due.slice(11, 16),
    reminderDate: event?.remindAt?.slice(0, 10) || '', reminderTime: event?.remindAt?.slice(11, 16) || '',
    notifyOnce: Boolean(due && event?.remindAt && event?.reminderLevel === 'alert'),
    notifyRecurring: (rule || event)?.reminderLevel === 'alert',
    recurringRemindTime: rule?.schedule.remindTime || (event?.kind === 'scheduled' ? event.remindAt?.slice(11, 16) : '') || (rule?.reminderLevel === 'alert' ? rule.schedule.time || '' : ''),
    scheduleKind: rule?.schedule.kind || 'daily',
    scheduleTime: rule?.schedule.time || (event?.kind === 'scheduled' ? event.scheduledAt.slice(11, 16) : '') || '',
    scheduleWeekdays: [...(rule?.schedule.weekdays || [])]
  };
  const snapshot = () => structuredClone(state);
  function change({ field, value }) {
    if (field === 'weekday') {
      if (!Number.isInteger(value) || value < 0 || value > 6) return;
      state.scheduleWeekdays = state.scheduleWeekdays.includes(value) ? state.scheduleWeekdays.filter(day => day !== value) : [...state.scheduleWeekdays, value].sort((a, b) => (a + 6) % 7 - (b + 6) % 7);
      return;
    }
    if (field === 'type') {
      if (!locked && ['once', 'rule'].includes(value)) state.type = value;
      return;
    }
    if (['title', 'note', 'tagId', 'dueDate', 'dueTime', 'reminderDate', 'reminderTime', 'recurringRemindTime', 'scheduleTime'].includes(field)) {
      if (typeof value === 'string') state[field] = value;
    } else if (field === 'scheduleKind') {
      if (['daily', 'weekly'].includes(value)) state.scheduleKind = value;
    } else if (['scheduled', 'notifyOnce', 'notifyRecurring'].includes(field)) state[field] = Boolean(value);
    if (state.scheduled && !state.dueDate) state.dueDate = formatYMD(now());
    if (!state.scheduled) state.notifyOnce = false;
    if (state.notifyOnce) {
      if (!state.reminderDate) state.reminderDate = state.dueDate;
      if (!state.reminderTime) state.reminderTime = '12:00';
    }
    if (state.notifyRecurring && !state.recurringRemindTime) state.recurringRemindTime = state.scheduleTime || '09:00';
  }
  const error = (field, message) => ({ error: { field, message } });
  // 重试沿用首次生成的记录 id，保证同一意图的可去重重试（ADR-0006）
  const operationIds = {};
  const operationId = slot => operationIds[slot] ||= id();
  const validTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(new Date(value + 'T00:00:00').getTime()) && formatYMD(new Date(value + 'T00:00:00')) === value;
  function prepareSave() {
    const d = state;
    if (!d.title.trim()) return error('title', '请输入标题');
    if (d.type === 'once') {
      if (d.scheduled && (!validDay(d.dueDate) || (d.dueTime && !validTime(d.dueTime)))) return error('due', '请选择截止日期与时刻');
      if (d.scheduled && d.notifyOnce && (!validDay(d.reminderDate) || !validTime(d.reminderTime))) return error('reminder', '请选择提醒时间');
    } else {
      if (d.type === 'rule' && d.scheduleKind === 'weekly' && !d.scheduleWeekdays.length) return error('weekdays', '请选择至少一天');
      if (d.scheduleTime && !validTime(d.scheduleTime)) return error('recurringReminder', '请选择有效时刻');
      if (d.notifyRecurring && !validTime(d.recurringRemindTime)) return error('recurringReminder', '请选择提醒时刻');
    }
    const common = { title: d.title.trim(), note: d.note.trim(), tagId: d.tagId };
    if (d.type === 'rule') {
      const schedule = { kind: d.scheduleKind, weekdays: d.scheduleKind === 'weekly' ? [...d.scheduleWeekdays] : [], time: d.scheduleTime };
      if (d.notifyRecurring) schedule.remindTime = d.recurringRemindTime;
      return { command: 'saveRule', payload: { rule: { id: d.ruleId || operationId('rule'), title: common.title, defaultNote: common.note, tagId: common.tagId, schedule, reminderLevel: d.notifyRecurring ? 'alert' : 'silent' } }, target: 'plans' };
    }
    const output = { ...common, id: d.eventId || operationId('event') };
    if (d.type === 'instance') {
      const day = original.scheduledAt.slice(0, 10);
      output.scheduledAt = d.scheduleTime ? `${day}T${d.scheduleTime}:00` : day;
      output.reminderLevel = d.notifyRecurring ? 'alert' : 'silent';
      output.remindAt = recurringReminder(day, output.reminderLevel, d.recurringRemindTime || d.scheduleTime);
    } else {
      output.dueAt = d.scheduled ? d.dueDate + (d.dueTime ? `T${d.dueTime}:00` : '') : null;
      output.reminderLevel = d.scheduled && d.notifyOnce ? 'alert' : 'silent';
      output.remindAt = output.reminderLevel === 'alert' ? `${d.reminderDate}T${d.reminderTime}:00` : null;
    }
    const saved = { ...original, ...output, kind: original?.kind || 'adhoc', status: original?.status || 'open' };
    if (original?.dueAt !== output.dueAt && d.type === 'once') delete saved.reopenedOn;
    const target = isOverdue(saved, now()) ? 'overdue' : eventTime(saved).slice(0, 10) > formatYMD(now()) ? 'plans' : 'overview';
    return { command: 'saveEvent', payload: { event: output }, target };
  }
  return { snapshot, change, prepareSave };
}

export { createEventDraft };
