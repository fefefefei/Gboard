import { EVENT_TYPES, ICONS } from './icons.js';
import { formatCountdown, formatEventTime, isOverdue, weekdayNames } from './calendar.js';
import { escapeHtml, renderEventNote } from './event-note.js';
import { focusDeck } from './focus-card.js';
import { bindScrollEdgeFade, viewDisposers } from './view-effects.js';
import { mountTagSlot } from '../src/components/Tag.jsx';

// 迁移期挂载桥（#119 收口）：卡片徽章由 React Tag 渲染进槽位。每次重渲染先释放旧根
// 再扫描新槽位；dispose 同时入 viewDisposers，视角卸载时先行清理，避免孤儿根跨渲染滞留。
let tagBadgeDisposers = [];
function trackTagBadge(bridge) {
  let released = false;
  const dispose = () => {
    if (released) return;
    released = true;
    bridge.dispose();
  };
  tagBadgeDisposers.push(dispose);
  viewDisposers.push(dispose);
}
function mountTagBadges(container) {
  tagBadgeDisposers.forEach(dispose => dispose());
  tagBadgeDisposers = [];
  container.querySelectorAll('[data-tag-slot]').forEach(slot => {
    trackTagBadge(mountTagSlot(slot, { tagId: slot.dataset.tagId, className: slot.dataset.tagCls || 'tag-badge' }));
  });
}

// 长按按钮由 Hold Confirmation 切片渲染进槽位，槽位 data 属性携带变体、尺寸与操作名；
// focus-card 的确认会话仍绑定生产 bindHoldConfirmBtn，写入契约不经过 React。
function renderHoldSlotHtml({ attr, variant, label, size = 'lg' }) {
  return `<span class="hold-confirm-slot" ${attr} data-hold-variant="${variant}" data-hold-size="${size}" data-hold-label="${escapeHtml(label)}"></span>`;
}

function renderFocusActionsHtml(record, isRule, context) {
  if (context === 'archive') return `
    <button type="button" class="sym-btn lg" data-restore-record aria-label="恢复">${ICONS.undo}</button>
    ${renderHoldSlotHtml({ attr: 'data-purge-record', variant: 'danger', label: '长按彻底删除' })}
  `;
  if (record.status === 'completed') return `
    <button type="button" class="sym-btn lg" data-restore-record aria-label="撤销完成">${ICONS.undo}</button>
  `;
  return `
    ${context !== 'plans' ? renderHoldSlotHtml({ attr: 'data-hold-complete', variant: 'complete', label: '完成打卡' }) : ''}
    ${renderHoldSlotHtml({ attr: 'data-hold-archive', variant: 'archive', label: isRule ? '停用循环计划' : record.ruleId ? '跳过这一次' : '归档' })}
    <button type="button" class="sym-btn lg" data-edit-event aria-label="编辑">${ICONS.edit}</button>
  `;
}

// 状态图标集合（循环/定时/通知）：legacy 模板与 React 卡片切片共用同一来源。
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

function renderEventStateIconsHtml(record) {
  const icons = recordStateIcons(record);
  return icons.length ? `<span class="card-state-icons">${icons.map(icon => `<span class="card-state-icon" aria-label="${icon.label}">${icon.icon}</span>`).join('')}</span>` : '';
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

// 卡片时刻行内容（转义时刻 + 摘要内联片段）与状态图标串：legacy 模板与 React 卡片切片
// 共用同一来源，两套渲染不得各自演化。
function renderRecordSecondHtml(record, context = 'overview') {
  const isRule = Boolean(record.schedule);
  const time = isRule
    ? [record.schedule.kind === 'daily' ? '每日' : `周${record.schedule.weekdays.map(day => weekdayNames[day]).join('、')}`, record.schedule.time || (record.reminderLevel === 'alert' ? record.schedule.remindTime : '')].filter(Boolean).join(' ')
    : context === 'overview-future' ? formatCountdown(record) : formatEventTime(record);
  const note = isRule ? record.defaultNote : record.note;
  const summary = note ? noteSummary(note) : '';
  return `${escapeHtml(time)}${time && summary ? ' · ' : ''}${summary}`;
}

function renderExpandableCardHtml(record, context = 'overview') {
  const isRule = Boolean(record.schedule);
  const second = renderRecordSecondHtml(record, context);
  return `
    <div class="ex-card ${record.completedAt ? 'completed-card' : ''} ${!isRule && isOverdue(record) ? 'overdue' : ''}"
         data-card-id="${isRule ? 'rule:' : ''}${record.id}" data-module="focus-card">
      <div class="ex-head">
        <div class="card-title-row">
          <span class="tag-badge-slot" data-tag-slot data-tag-id="${record.tagId ?? ''}" data-tag-cls="tag-badge card-lead-badge"></span>
          <span class="card-title">${escapeHtml(record.title)}</span>${renderEventStateIconsHtml(record)}
        </div>
        ${second ? `<div class="card-time tabular">${second}</div>` : ''}
      </div>
      <div class="ex-more"><div class="ex-actions">${renderFocusActionsHtml(record, isRule, context)}</div></div>
    </div>
  `;
}

function registerFocusLists(container) {
  mountTagBadges(container);
  focusDeck.reset();
  container.querySelectorAll('[data-list]').forEach(list => focusDeck.registerContainer(list, list.dataset.list));
  container.querySelectorAll('.ex-list-scroll:not([data-scroll="overview-rail"])').forEach(scroller => bindScrollEdgeFade(scroller));
}

function renderRecordContent(title, scrollKey, content, actionsHtml = '') {
  return `
    <div class="subview-head"><span class="subview-title">${title}</span>${actionsHtml}</div>
    <div class="ex-list-scroll record-sections" data-scroll="${scrollKey}">${content}</div>
  `;
}

function renderRecordList(key, records, context) {
  return `<div class="ex-list" data-list="${key}">${records.map(record => renderExpandableCardHtml(record, context)).join('')}</div>`;
}

function renderTieredRecordList(key, tiers) {
  const html = [];
  tiers.forEach(tier => {
    if (!tier.records.length) return;
    if (html.length) html.push('<div class="tier-divider" role="separator"></div>');
    html.push(...tier.records.map(record => renderExpandableCardHtml(record, tier.context)));
  });
  return `<div class="ex-list" data-list="${key}">${html.join('')}</div>`;
}

function renderRecordSection(key, label, records, context) {
  if (!records.length) return '';
  return `
    <section class="record-section">
      <h3>${label}</h3>
      ${renderRecordList(key, records, context)}
    </section>
  `;
}

export { recordStateIcons, renderEventStateIconsHtml, renderExpandableCardHtml, renderFocusActionsHtml, renderRecordSecondHtml, registerFocusLists, renderRecordContent, renderRecordList, renderRecordSection, renderTieredRecordList };
