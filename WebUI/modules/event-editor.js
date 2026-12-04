import { getTag } from './tag.js';
import { boardState, ui } from './state.js';
import { eventTime, formatYMD, isOverdue, localTimestamp, recurringReminder, syncCalendar } from './calendar.js';
import { isNative } from './environment.js';
import { simNow } from './preview-store.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { perspectiveDock } from './perspective-dock.js';
import { mountToggleSwitch, renderToggleSwitchHtml } from './segmented-control.js';
import { EVENT_TYPES, ICONS } from './icons.js';
import { escapeHtml, renderEventNote } from './event-note.js';
import { mountScheduleFields, renderScheduleFields } from './alert-switch.js';
import { renderTagPickerSection } from './tag-picker.js';

let onSwitchView;

function connectEventEditor({ switchWindowView }) {
  onSwitchView = switchWindowView;
}

function openUnifiedEditor({ ruleId, eventId } = {}) {
  if (ui.view !== 'editor' && ui.view !== 'settings') ui.prevView = ui.view;
  ui.focusedId = null;
  ui.tagBarMode = null;
  ui.newTagIcon = 'circle';
  ui.openTagPopover = null;
  const rule = boardState.store.rules.find(item => item.id === ruleId);
  const event = boardState.store.events.find(item => item.id === eventId);
  const instance = event?.kind === 'scheduled';
  const due = event?.dueAt || '';
  ui.editorDraft = {
    ruleId: rule?.id,
    eventId: event?.id,
    type: rule ? 'rule' : instance ? 'instance' : 'once',
    title: rule?.title || event?.title || '',
    note: rule?.defaultNote || event?.note || '',
    tagId: getTag(rule?.tagId || event?.tagId).id,
    scheduled: Boolean(due),
    dueDate: due.slice(0, 10),
    dueTime: due.slice(11, 16),
    remindAt: event?.remindAt?.slice(0, 16) || '',
    notifyOnce: Boolean(due && event.remindAt && event.reminderLevel === 'alert'),
    notifyRecurring: (rule || event)?.reminderLevel === 'alert',
    recurringRemindTime: rule?.schedule.remindTime || (instance ? event.remindAt?.slice(11, 16) : '') || (rule?.reminderLevel === 'alert' ? rule?.schedule.time || '' : ''),
    scheduleKind: rule?.schedule.kind || 'daily',
    scheduleTime: rule?.schedule.time || (instance && event.scheduledAt.length > 10 ? event.scheduledAt.slice(11, 16) : ''),
    scheduleWeekdays: [...(rule?.schedule.weekdays || [])]
  };
  onSwitchView('editor');
}

const newRecordId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

async function saveEditor(d) {
  if (d.saving) return;
  if (isNative) d.saving = true;
  const now = simNow();
  const stamp = localTimestamp(now);
  const title = d.title.trim();
  const note = d.note.trim();
  const tagId = getTag(d.tagId).id;
  let target = 'overview';
  if (d.type === 'rule') {
    const existingRule = boardState.store.rules.find(item => item.id === d.ruleId);
    const rule = existingRule ? { ...existingRule } : { id: newRecordId(), status: 'active', createdAt: stamp };
    const scheduleTime = d.scheduleTime || '';
    const schedule = d.scheduleKind === 'weekly'
      ? { kind: 'weekly', weekdays: [...d.scheduleWeekdays], time: scheduleTime }
      : { kind: 'daily', time: scheduleTime };
    if (d.notifyRecurring && d.recurringRemindTime) schedule.remindTime = d.recurringRemindTime;
    Object.assign(rule, { title, defaultNote: note, tagId, schedule, reminderLevel: d.notifyRecurring ? 'alert' : 'silent' });
    if (isNative) {
      try { await nativeCommand('saveRule', { rule }); } catch (error) { d.saving = false; reportNativeError(error); return; }
    } else {
    if (existingRule) Object.assign(existingRule, rule);
    else boardState.store.rules.push(rule);
    boardState.store.events.forEach(ev => {
      if (ev.ruleId !== rule.id || ev.status !== 'open' || ev.instanceEdited) return;
      Object.assign(ev, { title, note, tagId, reminderLevel: rule.reminderLevel });
      const day = ev.scheduledAt.slice(0, 10);
      ev.scheduledAt = schedule.time ? `${day}T${schedule.time}:00` : day;
      ev.remindAt = recurringReminder(day, rule.reminderLevel, schedule.remindTime || schedule.time);
    });
    syncCalendar(now);
    }
    target = 'plans';
  } else {
    const existingEvent = boardState.store.events.find(item => item.id === d.eventId);
    const ev = existingEvent ? { ...existingEvent } : { id: newRecordId(), kind: 'adhoc', status: 'open', createdAt: stamp };
    Object.assign(ev, { title, note, tagId });
    if (d.type === 'instance') {
      const day = ev.scheduledAt.slice(0, 10);
      ev.scheduledAt = d.scheduleTime ? `${day}T${d.scheduleTime}:00` : day;
      ev.reminderLevel = d.notifyRecurring ? 'alert' : 'silent';
      ev.remindAt = recurringReminder(day, ev.reminderLevel, d.recurringRemindTime || d.scheduleTime);
      ev.instanceEdited = true;
    } else {
      ev.dueAt = d.scheduled ? d.dueDate + (d.dueTime ? 'T' + d.dueTime + ':00' : '') : null;
      ev.reminderLevel = d.scheduled && d.notifyOnce ? 'alert' : 'silent';
      ev.remindAt = ev.reminderLevel === 'alert' ? d.remindAt + ':00' : null;
      if (existingEvent && ev.dueAt !== existingEvent.dueAt) delete ev.reopenedOn;
    }
    if (isNative) {
      try { await nativeCommand('saveEvent', { event: ev }); } catch (error) { d.saving = false; reportNativeError(error); return; }
    } else if (existingEvent) Object.assign(existingEvent, ev);
    else boardState.store.events.push(ev);
    if (isOverdue(ev, now)) target = 'overdue';
    else if (eventTime(ev).slice(0, 10) > formatYMD(now)) target = 'plans';
  }
  if (isNative && ui.editorDraft !== d) return;
  ui.activeCol = 'pending';
  ui.editorDraft = null;
  if (target === 'overdue') onSwitchView(target);
  else perspectiveDock.selectKey(target);
}

function renderEditorView(container) {
  const d = ui.editorDraft;
  if (!d) return;
  const isNew = !d.eventId && !d.ruleId;

  container.innerHTML = `
    <div class="subview-card" data-module="event-editor">
      <div class="subview-head">
        ${isNew ? renderToggleSwitchHtml(EVENT_TYPES, { label: '循环计划' }) : `
          <span class="subview-title">${d.ruleId ? '编辑循环计划' : d.type === 'instance' ? '编辑当日事件' : '编辑事件'}</span>
        `}
        <button type="submit" form="eventForm" class="sym-btn md primary" id="btnEditorSave" aria-label="保存">${ICONS.check}</button>
      </div>
      <form class="editor-stack" id="eventForm" novalidate>
        <div class="editor-block">
          <div>
            <label class="field-label" for="edTitle">标题</label>
            <input class="field-input" id="edTitle" value="${escapeHtml(d.title)}" required />
          </div>
          <div>
            <label class="field-label" for="edNote">备注</label>
            <textarea class="field-textarea" id="edNote" ${d.note ? 'hidden' : ''}>${escapeHtml(d.note)}</textarea>
            <div class="field-textarea markdown-note" id="edNotePreview" role="button" tabindex="0" aria-label="编辑备注" ${d.note ? '' : 'hidden'}>${renderEventNote(d.note)}</div>
          </div>
          <div data-module="tag-picker" id="tagPickerRoot"></div>
          <p id="editorError" class="field-error" role="alert" hidden></p>
        </div>
      </form>
      ${renderScheduleFields(d)}
    </div>
  `;

  const titleEl = container.querySelector('#edTitle');
  const noteEl = container.querySelector('#edNote');
  const notePreview = container.querySelector('#edNotePreview');
  const error = container.querySelector('#editorError');
  const scheduleControls = mountScheduleFields(container.querySelector('.editor-foot'), d, () => clearError());

  function clearError() {
    error.hidden = true;
    container.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
  }

  function editNote() {
    notePreview.hidden = true;
    noteEl.hidden = false;
    noteEl.focus();
  }
  notePreview.addEventListener('click', e => { if (!e.target.closest('a')) editNote(); });
  notePreview.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      editNote();
    }
  });
  noteEl.addEventListener('blur', () => {
    if (!noteEl.value.trim()) return;
    notePreview.innerHTML = renderEventNote(noteEl.value);
    notePreview.hidden = false;
    noteEl.hidden = true;
  });

  [[titleEl, 'title'], [noteEl, 'note']].forEach(([input, key]) => input.addEventListener('input', () => {
    d[key] = input.value;
    clearError();
  }));

  mountToggleSwitch(container.querySelector('.subview-head .editor-intent'), EVENT_TYPES, () => d.type, next => {
    d.type = next;
    scheduleControls.syncMode();
    clearError();
  });

  container.querySelector('#eventForm').addEventListener('submit', e => {
    e.preventDefault();
    const invalid = !d.title.trim() ? [titleEl, '请输入标题'] : scheduleControls.validate();
    if (invalid) {
      const [field, message] = invalid;
      error.textContent = message;
      error.hidden = false;
      field.setAttribute('aria-invalid', 'true');
      field.focus();
      return;
    }
    saveEditor(d);
  });

  renderTagPickerSection(d);
}

export { connectEventEditor, openUnifiedEditor, renderEditorView };
