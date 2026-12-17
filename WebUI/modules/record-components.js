import { EVENT_TYPES, ICONS } from './icons.js';
import { formatCountdown, formatEventTime, weekdayNames } from './calendar.js';
import { escapeHtml, renderEventNote } from './event-note.js';

function recordStateIcons(record) {
  const icons = [];
  if (record.schedule || record.kind === 'scheduled') {
    icons.push({ label: '循环', icon: EVENT_TYPES.rule.icon });
  } else if (record.dueAt || record.remindAt) {
    icons.push({ label: '定时', icon: ICONS.alarm });
  }
  if (record.reminderLevel === 'alert') {
    icons.push({ label: '通知', icon: ICONS.bell });
  }
  return icons;
}

// 单行省略容不下块级 Markdown，摘要只取首个块的内联内容并截到首个换行
function noteSummary(note) {
  const host = document.createElement('div');
  host.innerHTML = renderEventNote(note);
  for (let block of host.children) {
    if (/^(UL|OL|BLOCKQUOTE)$/.test(block.tagName)) block = block.firstElementChild ?? block;
    if (block.children.length === 1 && block.firstElementChild.tagName === 'P') block = block.firstElementChild;
    const html = /^(P|H[1-6]|LI)$/.test(block.tagName) ? block.innerHTML : escapeHtml(block.textContent);
    const summary = html.split('<br')[0].trim();
    if (summary) return summary;
  }
  return '';
}

function recordSecond(record, context = 'overview') {
  const isRule = Boolean(record.schedule);
  const time = isRule
    ? [record.schedule.kind === 'daily' ? '每日' : `周${record.schedule.weekdays.map(day => weekdayNames[day]).join('、')}`, record.schedule.time || (record.reminderLevel === 'alert' ? record.schedule.remindTime : '')].filter(Boolean).join(' ')
    : context === 'overview-future' ? formatCountdown(record) : formatEventTime(record);
  const note = isRule ? record.defaultNote : record.note;
  const summary = note ? noteSummary(note) : '';
  return `${escapeHtml(time)}${time && summary ? ' · ' : ''}${summary}`;
}

const recordCardId = record => `${record.schedule ? 'rule:' : ''}${record.id}`;

function recordActions(record, context = 'overview', confettiColor = null) {
  if (!record) return [];
  const isRule = Boolean(record.schedule);
  if (context === 'archive') {
    return [
      { kind: 'restore', label: '恢复', attr: 'data-restore-record', extraAttr: 'data-card-restore' },
      { kind: 'purge', label: '长按彻底删除', variant: 'danger', withConfetti: false, attr: 'data-purge-record' }
    ];
  }
  if (record.status === 'completed' || record.completedAt) {
    return [{ kind: 'restore', label: '撤销完成', attr: 'data-restore-record', extraAttr: 'data-card-restore' }];
  }
  return [
    ...(context !== 'plans'
      ? [{ kind: 'complete', label: '完成打卡', variant: 'complete', withConfetti: true, confettiColor, attr: 'data-hold-complete' }]
      : []),
    {
      kind: 'archive',
      label: isRule ? '停用循环计划' : record.ruleId ? '跳过这一次' : '归档',
      variant: 'archive',
      withConfetti: false,
      attr: 'data-hold-archive'
    },
    { kind: 'edit', label: '编辑', attr: 'data-edit-event', extraAttr: 'data-card-edit' }
  ];
}

export { recordStateIcons, recordSecond, recordCardId, recordActions };
