import { EVENT_TYPES, ICONS } from './icons.js';
import { formatCountdown, formatEventTime, weekdayNames } from './calendar.js';
import { escapeHtml, renderEventNote } from './event-note.js';
import { focusDeck } from './focus-card.js';
import { bindScrollEdgeFade } from './view-effects.js';

// 状态图标集合（循环/定时/通知）。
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

// 卡片时刻行内容：时刻由领域字段派生，备注摘要只取首块的内联片段。
function recordSecond(record, context = 'overview') {
  const isRule = Boolean(record.schedule);
  const time = isRule
    ? [record.schedule.kind === 'daily' ? '每日' : `周${record.schedule.weekdays.map(day => weekdayNames[day]).join('、')}`, record.schedule.time || (record.reminderLevel === 'alert' ? record.schedule.remindTime : '')].filter(Boolean).join(' ')
    : context === 'overview-future' ? formatCountdown(record) : formatEventTime(record);
  const note = isRule ? record.defaultNote : record.note;
  const summary = note ? noteSummary(note) : '';
  return `${escapeHtml(time)}${time && summary ? ' · ' : ''}${summary}`;
}

function registerFocusLists(container) {
  focusDeck.reset();
  container.querySelectorAll('[data-list]').forEach(list => focusDeck.registerContainer(list, list.dataset.list));
  container.querySelectorAll('.ex-list-scroll:not([data-scroll="overview-rail"])').forEach(scroller => bindScrollEdgeFade(scroller));
  return () => focusDeck.reset();
}

export { recordStateIcons, recordSecond, registerFocusLists };
