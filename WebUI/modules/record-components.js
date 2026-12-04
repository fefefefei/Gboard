import { EVENT_TYPES, ICONS } from './icons.js';
import { renderHoldConfirmBtnHtml, renderHoldToArchiveBtnHtml } from './hold-confirm.js';
import { formatEventTime, isOverdue, weekdayNames } from './calendar.js';
import { getTag, renderTagBadgeHtml } from './tag.js';
import { escapeHtml, renderEventNote } from './event-note.js';
import { focusDeck } from './focus-card.js';

function renderFocusActionsHtml(record, isRule, context) {
  if (context === 'archive') return `
    <button type="button" class="sym-btn lg" data-restore-record aria-label="恢复">${ICONS.undo}</button>
    ${renderHoldConfirmBtnHtml({ variant: 'danger', label: '长按彻底删除', attrs: 'data-purge-record' })}
  `;
  if (record.status === 'completed') return `
    <button type="button" class="sym-btn lg" data-restore-record aria-label="撤销完成">${ICONS.undo}</button>
  `;
  return `
    ${context !== 'plans' ? renderHoldConfirmBtnHtml({ label: '完成打卡', attrs: 'data-hold-complete' }) : ''}
    ${renderHoldToArchiveBtnHtml({ attrs: 'data-hold-archive', label: isRule ? '停用循环计划' : record.ruleId ? '跳过这一次' : '归档' })}
    <button type="button" class="sym-btn lg" data-edit-event aria-label="编辑">${ICONS.edit}</button>
  `;
}

function renderEventStateIconsHtml(record) {
  const icons = [];
  if (record.schedule || record.kind === 'scheduled') {
    icons.push(`<span class="card-state-icon" aria-label="循环">${EVENT_TYPES.rule.icon}</span>`);
  } else if (record.dueAt || record.remindAt) {
    icons.push(`<span class="card-state-icon" aria-label="定时">${ICONS.alarm}</span>`);
  }
  if (record.reminderLevel === 'alert') {
    icons.push(`<span class="card-state-icon" aria-label="通知">${ICONS.bell}</span>`);
  }
  return icons.length ? `<span class="card-state-icons">${icons.join('')}</span>` : '';
}

function renderExpandableCardHtml(record, context = 'overview') {
  const isRule = Boolean(record.schedule);
  const time = isRule
    ? [record.schedule.kind === 'daily' ? '每日' : `周${record.schedule.weekdays.map(day => weekdayNames[day]).join('、')}`, record.schedule.time || (record.reminderLevel === 'alert' ? record.schedule.remindTime : '')].filter(Boolean).join(' ')
    : formatEventTime(record);
  const note = isRule ? record.defaultNote : record.note;
  return `
    <div class="ex-card ${record.completedAt ? 'completed-card' : ''} ${!isRule && isOverdue(record) ? 'overdue' : ''}"
         data-card-id="${isRule ? 'rule:' : ''}${record.id}" data-module="focus-card">
      <div class="ex-head">
        <div class="card-title-row">
          ${renderTagBadgeHtml(getTag(record.tagId), 'tag-badge card-lead-badge')}
          <span class="card-title">${escapeHtml(record.title)}</span>${renderEventStateIconsHtml(record)}
        </div>
        ${time ? `<div class="card-time tabular">${escapeHtml(time)}</div>` : ''}
        ${note ? `<div class="card-note-preview markdown-note">${renderEventNote(note)}</div>` : ''}
      </div>
      <div class="ex-more"><div class="ex-actions">${renderFocusActionsHtml(record, isRule, context)}</div></div>
    </div>
  `;
}

function registerFocusLists(container) {
  focusDeck.reset();
  container.querySelectorAll('[data-list]').forEach(list => focusDeck.registerContainer(list, list.dataset.list));
}

function renderRecordContent(title, scrollKey, content) {
  return `
    <div class="subview-head"><span class="subview-title">${title}</span></div>
    <div class="ex-list-scroll record-sections" data-scroll="${scrollKey}">${content}</div>
  `;
}

function renderRecordList(key, records, context) {
  return `<div class="ex-list" data-list="${key}">${records.map(record => renderExpandableCardHtml(record, context)).join('')}</div>`;
}

function renderRecordSection(key, label, records, context) {
  return `
    <section class="record-section">
      <h3>${label}</h3>
      ${renderRecordList(key, records, context)}
    </section>
  `;
}

export { renderExpandableCardHtml, registerFocusLists, renderRecordContent, renderRecordList, renderRecordSection };
