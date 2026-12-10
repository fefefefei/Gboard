import { newRecordId } from './record-id.js';
import { archiveEvent, computeBuckets, formatYMD, isOverdue, localTimestamp, recurringReminder, syncPreviewCalendar } from './board-calendar.js';

function createPreviewBoardAdapter({ store, clock }) {
  let state = structuredClone(store);
  let seen = clock();
  const snapshot = () => structuredClone({ ...state, buckets: computeBuckets(state, clock()) });
  const fail = message => { throw new Error(message); };
  const record = (items, id) => items.find(item => item.id === id) || fail('Record not found');
  const title = value => typeof value === 'string' && value.trim() ? value.trim() : fail('A title is required');
  const validateTag = id => { record(state.tags, id); return id; };
  const reminder = level => ['silent', 'alert'].includes(level || 'silent') ? level || 'silent' : fail('Invalid reminder level');
  const dateValue = (value, allowDay) => {
    if (!value) return null;
    const pattern = allowDay ? /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/ : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
    if (typeof value !== 'string' || !pattern.test(value) || !Number.isFinite(new Date(value.length === 10 ? value + 'T00:00:00' : value).getTime())) fail('Invalid local date or time');
    const normalized = value.length === 16 ? value + ':00' : value;
    const parsed = new Date(value.length === 10 ? value + 'T00:00:00' : normalized);
    if ((value.length === 10 ? formatYMD(parsed) : localTimestamp(parsed)) !== normalized) fail('Invalid local date or time');
    return normalized;
  };
  const applyRule = (event, rule) => {
    const day = event.scheduledAt.slice(0, 10);
    Object.assign(event, { title: rule.title, note: rule.defaultNote, tagId: rule.tagId,
      scheduledAt: rule.schedule.time ? `${day}T${rule.schedule.time}:00` : day,
      reminderLevel: rule.reminderLevel, remindAt: recurringReminder(day, rule.reminderLevel, rule.schedule.remindTime || rule.schedule.time) });
  };
  function synchronize(now) {
    syncPreviewCalendar(state, now, seen);
    seen = new Date(now);
  }
  function perform(command, payload, now) {
    const stamp = localTimestamp(now);
    if (command === 'bootstrap' || command === 'syncCalendar') { synchronize(now); return; }
    if (command === 'saveRule') {
      const input = payload.rule || payload;
      const id = input.id ?? newRecordId();
      if (!id) fail('A Rule ID is required');
      const old = state.rules.find(item => item.id === id);
      const rule = { ...(old || { id, status: 'active', createdAt: stamp, skippedDays: [] }) };
      rule.title = title(input.title ?? rule.title);
      rule.defaultNote = input.defaultNote ?? input.note ?? rule.defaultNote ?? '';
      rule.tagId = validateTag(input.tagId ?? rule.tagId ?? 'default');
      rule.reminderLevel = reminder(input.reminderLevel ?? rule.reminderLevel);
      rule.schedule = structuredClone(input.schedule || rule.schedule || { kind: 'daily' });
      const schedule = rule.schedule;
      if (!['daily', 'weekly'].includes(schedule.kind)) fail('Invalid Rule frequency');
      if (schedule.kind === 'weekly' && (!Array.isArray(schedule.weekdays) || !schedule.weekdays.length || schedule.weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6))) fail('A weekly Rule requires at least one valid weekday');
      schedule.weekdays = schedule.kind === 'weekly' ? [...new Set(schedule.weekdays)].sort() : [];
      for (const key of ['time', 'remindTime']) if (schedule[key] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule[key])) fail('Invalid Rule time');
      if (rule.reminderLevel === 'alert' && !schedule.remindTime && !schedule.time) fail('An alert Rule requires a reminder time');
      if (old) Object.assign(old, rule); else state.rules.push(rule);
      state.events = state.events.filter(event => {
        if (event.ruleId !== id || event.status !== 'open' || event.instanceEdited || event.scheduledAt.slice(0, 10) <= formatYMD(now)) return true;
        const date = new Date(`${event.scheduledAt.slice(0, 10)}T00:00:00`);
        return schedule.kind !== 'weekly' || schedule.weekdays.includes(date.getDay());
      });
      state.events.filter(event => event.ruleId === id && event.status === 'open' && !event.instanceEdited).forEach(event => applyRule(event, rule));
      synchronize(now);
      return;
    }
    if (command === 'saveEvent') {
      const input = payload.event || payload;
      const id = input.id ?? newRecordId();
      if (!id) fail('An Event ID is required');
      const old = state.events.find(item => item.id === id);
      const event = { ...(old || { id, kind: 'adhoc', status: 'open', createdAt: stamp, instanceEdited: false }) };
      if (input.kind && input.kind !== event.kind) fail('An Event kind cannot be changed');
      if (input.ruleId && input.ruleId !== event.ruleId) fail('An Event Rule cannot be changed');
      Object.assign(event, { title: title(input.title ?? event.title), note: input.note ?? event.note ?? '', tagId: validateTag(input.tagId ?? event.tagId ?? 'default'), reminderLevel: reminder(input.reminderLevel ?? event.reminderLevel) });
      if (event.kind === 'scheduled') {
        if ('scheduledAt' in input) {
          const scheduled = dateValue(input.scheduledAt, true);
          if (scheduled?.slice(0, 10) !== event.scheduledAt.slice(0, 10)) fail('A Scheduled Event must retain its original day');
          event.scheduledAt = scheduled;
        }
        event.instanceEdited = true;
      } else if ('dueAt' in input) {
        const due = dateValue(input.dueAt, true);
        if (due !== event.dueAt) delete event.reopenedOn;
        event.dueAt = due;
      }
      if ('remindAt' in input) event.remindAt = dateValue(input.remindAt, false);
      if (event.reminderLevel === 'alert') {
        if (!event.dueAt && !event.scheduledAt) fail('An alert Event requires a schedule');
        if (!event.remindAt) fail('An alert Event requires a reminder time');
      } else event.remindAt = null;
      if (old) Object.assign(old, event); else state.events.push(event);
      return;
    }
    if (command === 'upsertTag') {
      const input = payload.tag || payload;
      const id = input.id ?? newRecordId();
      if (!id) fail('A Tag ID is required');
      const old = state.tags.find(item => item.id === id);
      const color = input.color ?? old?.color;
      if (!/^#[0-9a-f]{6}$/i.test(color)) fail('A six-digit Hex color is required');
      const icon = id === 'default' ? 'circle' : input.icon ?? old?.icon ?? 'circle';
      if (!icon) fail('A Tag icon is required');
      if (old) Object.assign(old, { color: color.toUpperCase(), icon });
      else state.tags.push({ id, color: color.toUpperCase(), icon });
      return;
    }
    if (command === 'deleteTag') {
      if (payload.id === 'default') fail('The default Tag is protected');
      record(state.tags, payload.id);
      state.tags = state.tags.filter(tag => tag.id !== payload.id);
      [...state.rules, ...state.events].forEach(item => { if (item.tagId === payload.id) item.tagId = 'default'; });
      return;
    }
    if (command === 'updatePref') {
      const { key, value } = payload;
      const valid = { theme: ['system', 'dark', 'light'].includes(value), displayAnchor: ['常驻显示器', '当前光标屏'].includes(value), archivePurgeDays: [0, 14, 30].includes(value), launchAtLogin: typeof value === 'boolean' };
      if (!valid[key]) fail('Invalid preference');
      state.prefs[key] = value;
      if (key === 'archivePurgeDays') synchronize(now);
      return;
    }
    if (command === 'demoOverdue') {
      const overdue = computeBuckets(state, now).overdue;
      if (overdue.length) overdue.forEach(event => { archiveEvent(event, now); event.completedAt = stamp; });
      else state.events.filter(event => ['e2', 'e5'].includes(event.id)).forEach(event => { event.status = 'open'; delete event.completedAt; delete event.archivedAt; });
      return;
    }
    if (command === 'capturePreviewHotkey') { state.prefs.hotkey = title(payload.hotkey); return; }
    if (command === 'completeEvent') {
      const event = record(state.events, payload.id);
      if (event.status !== 'open') fail('Only an open Event can be completed');
      const overdue = isOverdue(event, now);
      event.status = 'completed'; event.completedAt = stamp;
      if (overdue) archiveEvent(event, now);
      return;
    }
    if (command === 'purgeArchive') {
      synchronize(now);
      state.events.filter(event => event.status === 'archived').forEach(event => {
        const rule = state.rules.find(rule => rule.id === event.ruleId);
        if (rule && event.scheduledAt) rule.skippedDays = [...new Set([...(rule.skippedDays || []), event.scheduledAt.slice(0, 10)])];
      });
      state.events = state.events.filter(event => event.status !== 'archived');
      const purgedRules = new Set(state.rules.filter(rule => rule.status === 'archived').map(rule => rule.id));
      state.rules = state.rules.filter(rule => rule.status !== 'archived');
      state.events.forEach(event => { if (purgedRules.has(event.ruleId)) event.ruleId = null; });
      return;
    }
    if (['archiveRecord', 'restoreRecord', 'purgeRecord'].includes(command)) {
      synchronize(now);
      const kind = payload.kind || payload.type || 'event';
      if (!['rule', 'event', 'scheduled', 'adhoc'].includes(kind)) fail('Invalid record kind');
      const isRule = kind === 'rule';
      const item = record(isRule ? state.rules : state.events, payload.id);
      if (command === 'archiveRecord') {
        if (item.status !== (isRule ? 'active' : 'open')) fail('Only an active Rule or open Event can be archived');
        archiveEvent(item, now);
        if (isRule) state.events.filter(event => event.ruleId === item.id && event.status === 'open').forEach(event => archiveEvent(event, now));
      } else if (command === 'restoreRecord') {
        if (item.status !== 'archived' && (isRule || item.status !== 'completed')) fail('Only an archived or completed record can be restored');
        item.status = isRule ? 'active' : 'open'; delete item.archivedAt;
        if (isRule) {
          state.events.filter(event => event.ruleId === item.id && event.status === 'archived' && !event.completedAt && event.scheduledAt.slice(0, 10) === formatYMD(now)).forEach(event => { event.status = 'open'; delete event.archivedAt; });
          synchronize(now);
        } else {
          delete item.completedAt; delete item.reopenedOn;
          if (isOverdue(item, now)) item.reopenedOn = formatYMD(now);
        }
      } else {
        if (item.status !== 'archived') fail('Only an archived record can be purged');
        if (isRule) {
          state.rules = state.rules.filter(rule => rule.id !== item.id);
          state.events.forEach(event => { if (event.ruleId === item.id) event.ruleId = null; });
        } else {
          const rule = state.rules.find(rule => rule.id === item.ruleId);
          if (rule && item.scheduledAt) rule.skippedDays = [...new Set([...(rule.skippedDays || []), item.scheduledAt.slice(0, 10)])];
          state.events = state.events.filter(event => event.id !== item.id);
        }
      }
      return;
    }
    if (['startHotkeyCapture', 'cancelHotkeyCapture', 'beginTagGesture', 'endTagGesture', 'requestNotificationPermission', 'openNotificationSettings', 'revealDataDirectory', 'resetBoardFrame', 'quitApp', 'webReady', 'reportRuntimeError', 'hapticFeedback'].includes(command)) return;
    fail(`Unknown command: ${command}`);
  }
  return {
    snapshot,
    async execute(command, payload = {}) {
      const before = structuredClone(state), beforeSeen = seen;
      try { perform(command, payload, clock()); return snapshot(); }
      catch (error) { state = before; seen = beforeSeen; throw error; }
    },
    reset(store) { state = structuredClone(store); seen = clock(); synchronize(seen); return snapshot(); }
  };
}

export { createPreviewBoardAdapter };
