import { mountGenie } from './schedule-genie.js';
import { ICONS, SCHEDULE_FREQUENCIES } from './icons.js';
import { mountToggleSwitch, renderToggleSwitchHtml } from './segmented-control.js';
import { TOKENS, clamp, engine, f2, mk, tune } from './motion.js';
import { syncTransient, viewDisposers } from './view-effects.js';
import { createAnalogClock, renderAnalogClock, mountAnalogClock } from './analog-clock.js';
import { formatYMD, weekdayNames } from './calendar.js';
import { simNow } from './environment.js';
import { mountBellButton } from './bell-button.js';

function renderScheduleFields(d) {
  const pull = (card, label) => `
    <span class="schedule-slot">
      <button type="button" class="sym-btn md goo-pull-btn" data-schedule-card="${card}" aria-label="${label}" title="${label}"
        aria-controls="scheduleCard" aria-expanded="false">${ICONS.chevronU}</button>
    </span>`;
  return `
    <div class="subview-foot editor-foot" data-module="alert-switch">
      <div class="schedule-card-layer" id="scheduleCardLayer">
        <div class="schedule-card" id="scheduleCard" role="dialog" aria-label="排期设置" hidden></div>
      </div>
      <div class="schedule-modes">
        <div class="schedule-row" data-schedule-mode="once">
          <svg class="goo-fluid" aria-hidden="true"></svg>
          <div class="schedule-side">
            <button type="button" class="sym-btn md schedule-anchor" id="scheduleCalendar" aria-label="排期" title="排期" aria-pressed="false">
              <svg viewBox="0 0 32 32" aria-hidden="true">
                <g transform="translate(4 4)">
                  <path data-calendar-line d="M3 10h18"/><path d="M8 2v4m8-4v4"/>
                  <g transform="translate(12 13)">
                    <path data-calendar-outline/>
                    <path data-calendar-edge pathLength="100" d="M9 5.25V7C9 8.104 8.104 9 7 9H-7C-8.104 9-9 8.104-9 7V5.25"/>
                  </g>
                </g>
              </svg>
            </button>
            ${pull('due', '设置日期与时刻')}
          </div>
          <div class="schedule-side end">
            ${pull('reminder', '设置提醒时间')}
            <button type="button" class="sym-btn md bell-btn schedule-anchor" id="btnNotifyOnce" aria-label="提醒" title="提醒" aria-pressed="false"></button>
          </div>
        </div>
        <div class="schedule-row" data-schedule-mode="recurring">
          <svg class="goo-fluid" aria-hidden="true"></svg>
          <div class="schedule-side schedule-primary">
            ${d.type !== 'instance' ? `
              ${renderToggleSwitchHtml(SCHEDULE_FREQUENCIES, { cls: 'schedule-frequency schedule-anchor', label: '每周循环' })}
              ${pull('weekdays', '设置每周触发日')}
            ` : ''}
          </div>
          <div class="schedule-side end">
            ${pull('recurringReminder', '设置提醒时刻')}
            <button type="button" class="sym-btn md bell-btn schedule-anchor" id="btnNotifyRecurring" aria-label="提醒" title="提醒" aria-pressed="false"></button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function mountScheduleCalendar(button, initial) {
  const line = button.querySelector('[data-calendar-line]');
  const outline = button.querySelector('[data-calendar-outline]');
  const edge = button.querySelector('[data-calendar-edge]');
  let target = Number(initial);
  let frame = target;
  let rendered = -1;

  function draw(dt = 0) {
    frame = engine.reduceMotion ? target : frame + Math.sign(target - frame) * Math.min(Math.abs(target - frame), dt / (8 / 30));
    if (frame === rendered) return;
    rendered = frame;
    let lo = 0, hi = 1;
    for (let i = 0; i < 10; i++) {
      const t = (hi + lo) / 2;
      const x = 0.9 * t * (1 - t) + t ** 3;
      if (x < frame) lo = t;
      else hi = t;
    }
    const t = (hi + lo) / 2;
    const p = frame === 0 || frame === 1 ? frame : t * t * (3 - 2 * t);
    const side = 9 + 1.719 * p;
    const floor = 9 - 3.75 * p;
    const step = floor - 2;
    const inner = side - 2;
    line.setAttribute('transform', `translate(0 ${-1.75 * p})`);
    outline.setAttribute('d', `M-7 -9H7C8.104 -9 9 -8.104 9 -7L${side} ${step}C${side} ${step + 1.104} ${inner + 1.104} ${floor} ${inner} ${floor}H${-inner}C${-inner - 1.104} ${floor} ${-side} ${step + 1.104} ${-side} ${step}L-9 -7C-9 -8.104 -8.104 -9 -7 -9Z`);
    edge.setAttribute('stroke-dasharray', `${70 + 30 * p} 100`);
    edge.setAttribute('stroke-dashoffset', String(-15 * (1 - p)));
    edge.setAttribute('opacity', String(clamp(frame * 8, 0, 1)));
  }

  draw();
  engine.frameHooks.add(draw);
  viewDisposers.push(() => engine.frameHooks.delete(draw));
  return on => { target = Number(on); };
}

let gooMaskId = 0;
function mountGooSplit(surface, anchor, pullBtn, initial, { fromSegmentRight = false } = {}) {
  const svg = surface.querySelector('.goo-fluid');
  const bridge = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const mask = document.createElementNS('http://www.w3.org/2000/svg', 'mask');
  const maskBackground = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  const anchorCutout = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  const pullCutout = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  mask.id = `goo-mask-${++gooMaskId}`;
  maskBackground.setAttribute('x', '-100%');
  maskBackground.setAttribute('y', '-100%');
  maskBackground.setAttribute('width', '300%');
  maskBackground.setAttribute('height', '300%');
  maskBackground.setAttribute('fill', 'white');
  let composite;
  if (fromSegmentRight) {
    for (const cutout of [anchorCutout, pullCutout]) cutout.setAttribute('fill', 'black');
    mask.append(maskBackground, anchorCutout, pullCutout);
    svg.append(mask, bridge);
    bridge.setAttribute('mask', `url(#${mask.id})`);
  } else {
    // Paint the union once: translucent disks drawn separately darken where they overlap.
    for (const disk of [anchorCutout, pullCutout]) disk.setAttribute('fill', 'white');
    bridge.style.fill = 'white';
    mask.append(anchorCutout, pullCutout, bridge);
    composite = maskBackground;
    composite.setAttribute('mask', `url(#${mask.id})`);
    svg.append(mask, composite);
  }
  const slot = pullBtn.parentElement;
  const icon = pullBtn.firstElementChild;
  const spring = mk(Number(initial), initial ? TOKENS.gooOut : TOKENS.gooIn);
  const offColor = anchor.classList.contains('bell-btn') ? 'var(--muted)' : 'var(--text-2)';
  let settled = false;
  let detached = Boolean(initial);

  function clearSyncStyles() {
    if (!fromSegmentRight) {
      anchor.classList.remove('goo-compositing');
      anchor.style.removeProperty('--button-fill');
      anchor.style.removeProperty('color');
      anchor.style.removeProperty('transition');
    }
    pullBtn.classList.remove('goo-compositing');
    pullBtn.style.removeProperty('--button-fill');
    pullBtn.style.removeProperty('color');
    pullBtn.style.removeProperty('transition');
    if (composite) {
      composite.style.display = 'none';
      composite.style.removeProperty('fill');
    }
  }

  function drawMetaball(ax, ay, cx, cy, frame, r) {
    const totalR = r * 2;
    const maxDist = totalR * 1.15;
    const dx = cx - ax;
    const dy = cy - ay;
    const d = Math.hypot(dx, dy);
    const c1 = { x: ax - frame.left, y: ay - frame.top };
    const c2 = { x: cx - frame.left, y: cy - frame.top };
    for (const [cutout, point] of [[anchorCutout, c1], [pullCutout, c2]]) {
      cutout.setAttribute('cx', point.x);
      cutout.setAttribute('cy', point.y);
      cutout.setAttribute('r', r);
    }
    if (spring.t === 1 && detached) {
      bridge.removeAttribute('d');
      return;
    }
    if (d >= maxDist) {
      if (spring.t === 1) detached = true;
      bridge.removeAttribute('d');
      return;
    }
    if (d <= 0.5) {
      bridge.removeAttribute('d');
      return;
    }
    const u = d < totalR ? Math.acos(clamp(d / totalR, -1, 1)) : 0;
    const angle = Math.atan2(dy, dx);
    const spread = Math.PI / 2;
    const snap = clamp((d - totalR) / (maxDist - totalR), 0, 1);
    const v = 0.5 * (1 - 0.68 * Math.pow(snap, 1.25));
    const a1 = angle + u + (spread - u) * v;
    const a2 = angle - u - (spread - u) * v;
    const a3 = angle + Math.PI - u - (Math.PI - u - spread) * v;
    const a4 = angle - Math.PI + u + (Math.PI - u - spread) * v;
    const vec = (a, len) => ({ x: Math.cos(a) * len, y: Math.sin(a) * len });
    const add = (p, q) => ({ x: p.x + q.x, y: p.y + q.y });
    const p1 = add(c1, vec(a1, r));
    const p2 = add(c1, vec(a2, r));
    const p3 = add(c2, vec(a3, r));
    const p4 = add(c2, vec(a4, r));
    const d2 = Math.min(v * 2.4, Math.hypot(p1.x - p3.x, p1.y - p3.y) / totalR) * Math.min(1, d / r);
    const h = r * d2;
    const p1h = add(p1, vec(a1 - Math.PI / 2, h));
    const p3h = add(p3, vec(a3 + Math.PI / 2, h));
    const p4h = add(p4, vec(a4 - Math.PI / 2, h));
    const p2h = add(p2, vec(a2 + Math.PI / 2, h));
    const pt = p => `${f2(p.x)} ${f2(p.y)}`;
    bridge.setAttribute('d', `M${pt(p1)} C${pt(p1h)}, ${pt(p3h)}, ${pt(p3)} L${pt(p4)} C${pt(p4h)}, ${pt(p2h)}, ${pt(p2)}Z`);
  }

  function draw() {
    if (!surface.isConnected || !anchor.getClientRects().length || !slot.getClientRects().length) {
      bridge.removeAttribute('d');
      settled = false;
      return;
    }
    if (settled) return;
    const t = Math.max(0, spring.x);
    if (spring.t === 0 && t <= 0.01) {
      pullBtn.style.visibility = 'hidden';
      pullBtn.style.opacity = '0';
      pullBtn.style.translate = '';
      pullBtn.inert = true;
      bridge.removeAttribute('d');
      clearSyncStyles();
      settled = true;
      return;
    }
    if (spring.t === 1 && Math.abs(t - 1) < 0.004 && Math.abs(spring.v) < 0.02) {
      pullBtn.style.visibility = 'visible';
      pullBtn.style.opacity = '1';
      pullBtn.style.translate = '';
      pullBtn.inert = false;
      if (icon) icon.style.opacity = '1';
      bridge.removeAttribute('d');
      clearSyncStyles();
      settled = true;
      return;
    }
    const frame = surface.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    const slotRect = slot.getBoundingClientRect();
    const r = slotRect.height / 2;
    const ax = fromSegmentRight ? anchorRect.right - (anchorRect.height - slotRect.height) / 2 - r : anchorRect.left + anchorRect.width / 2;
    const ay = anchorRect.top + anchorRect.height / 2;
    const bx = slotRect.left + slotRect.width / 2;
    const by = slotRect.top + slotRect.height / 2;
    const cx = ax + (bx - ax) * t;
    const cy = ay + (by - ay) * t;
    pullBtn.style.visibility = 'visible';
    pullBtn.style.opacity = '1';
    pullBtn.style.translate = `${f2(cx - bx)}px ${f2(cy - by)}px`;
    pullBtn.inert = !(spring.t === 1 && t > 0.85);
    if (icon) icon.style.opacity = f2(clamp((t - 0.35) / 0.45, 0, 1));
    if (!fromSegmentRight) {
      const mix = clamp(t / 0.9, 0, 1) * 100;
      const fill = `color-mix(in srgb, var(--inverse) ${f2(mix)}%, var(--glass-fill))`;
      const ink = `color-mix(in srgb, var(--on-inverse) ${f2(mix)}%, ${offColor})`;
      anchor.classList.add('goo-compositing');
      pullBtn.classList.add('goo-compositing');
      anchor.style.setProperty('--button-fill', 'transparent');
      anchor.style.color = ink;
      pullBtn.style.setProperty('--button-fill', 'transparent');
      pullBtn.style.color = ink;
      composite.style.display = '';
      composite.style.fill = fill;
    }
    drawMetaball(ax, ay, cx, cy, frame, r);
  }

  if (!initial) {
    pullBtn.style.visibility = 'hidden';
    pullBtn.style.opacity = '0';
    pullBtn.inert = true;
  }
  draw();
  engine.frameHooks.add(draw);
  viewDisposers.push(() => {
    engine.frameHooks.delete(draw);
    engine.springs.delete(spring);
  });
  const setOpen = (on, immediate = false, boost = 0) => {
    const next = Number(on);
    if (immediate) {
      spring.x = spring.t = next;
      spring.v = 0;
      detached = Boolean(on);
      settled = false;
      draw();
      return;
    }
    if (spring.t === next) return;
    detached = false;
    tune(spring, ...(on ? TOKENS.gooOut : TOKENS.gooIn));
    spring.t = next;
    if (on && boost && !engine.reduceMotion && spring.x < 0.25) spring.v = Math.max(spring.v, boost);
    settled = false;
    draw();
  };
  setOpen.progress = () => Math.max(0, spring.x);
  setOpen.target = () => spring.t;
  return setOpen;
}

function renderCalendarPanelHtml(selectedYmd, viewYear, viewMonth, todayYmd) {
  const firstDay = new Date(viewYear, viewMonth, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const gridStart = new Date(viewYear, viewMonth, 1 - startOffset);
  const cells = Array.from({ length: 42 }, (_, idx) => {
    const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + idx);
    const ymd = formatYMD(date);
    const outside = date.getMonth() !== viewMonth;
    const isToday = ymd === todayYmd;
    const isSelected = ymd === selectedYmd;
    return `<button type="button" class="cal-day tabular ${outside ? 'outside' : ''} ${isToday ? 'today' : ''} ${isSelected ? 'on' : ''}" data-cal-date="${ymd}" aria-label="${ymd}" aria-pressed="${isSelected}">${date.getDate()}</button>`;
  }).join('');
  return `
    <div class="cal-panel">
      <div class="cal-head">
        <button type="button" class="cal-title tabular" data-cal-nav="today" aria-label="回到本月">${viewYear}年 ${viewMonth + 1}月</button>
        <div class="cal-nav">
          <button type="button" class="sym-btn sm" data-cal-nav="-1" aria-label="上个月">${ICONS.chevronL}</button>
          <button type="button" class="sym-btn sm" data-cal-nav="1" aria-label="下个月">${ICONS.chevronR}</button>
        </div>
      </div>
      <div class="cal-grid" role="grid" aria-label="${viewYear}年 ${viewMonth + 1}月">
        ${['一', '二', '三', '四', '五', '六', '日'].map(w => `<span class="cal-dow" aria-hidden="true">${w}</span>`).join('')}
        ${cells}
      </div>
    </div>
  `;
}

function mountSchedulePages(pages, initialPanel, onChange) {
  const isPaged = () => getComputedStyle(pages).getPropertyValue('--schedule-paged').trim() === '1';
  const setPanel = direction => {
    pages.dataset.panel = direction > 0 ? 'time' : 'date';
    onChange(pages.dataset.panel);
  };
  pages.dataset.panel = initialPanel;
  let wheelAt = -Infinity;
  let wheelTravel = 0;
  let wheelHandled = false;
  pages.addEventListener('wheel', e => {
    if (!isPaged()) return;
    const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (!horizontal && e.target.closest('.analog-face, [data-clock-part]')) return;
    const delta = horizontal ? e.deltaX : e.deltaY;
    if (!delta) return;
    e.preventDefault();
    if (e.timeStamp - wheelAt > 180) {
      wheelTravel = 0;
      wheelHandled = false;
    }
    wheelAt = e.timeStamp;
    if (wheelHandled) return;
    wheelTravel += delta * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pages.clientHeight : 1);
    if (Math.abs(wheelTravel) < 12) return;
    setPanel(wheelTravel);
    wheelHandled = true;
  }, { passive: false });
  let drag = null;
  let suppressClick = false;
  pages.addEventListener('pointerdown', e => {
    suppressClick = false;
    if (!e.isPrimary || e.button !== 0 || !isPaged() || e.target.closest('.analog-face, [data-clock-part]')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  pages.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId || suppressClick) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) < 28 || Math.abs(dx) < Math.abs(dy)) return;
    pages.setPointerCapture(e.pointerId);
    suppressClick = true;
    setPanel(-dx);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
    pages.addEventListener(type, e => {
      if (drag?.id === e.pointerId) drag = null;
    });
  }
  pages.addEventListener('click', e => {
    if (suppressClick && e.detail) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  pages.addEventListener('keydown', e => {
    if (!isPaged() || (e.key !== 'PageDown' && e.key !== 'PageUp')) return;
    e.preventDefault();
    setPanel(e.key === 'PageDown' ? 1 : -1);
    pages.focus({ preventScroll: true });
  });
}

function mountScheduleFields(root, draft, clearError, { setPresentation }) {
  let d = draft.snapshot();
  const change = (field, value) => { draft.change({ field, value }); d = draft.snapshot(); };
  const get = selector => root.querySelector(selector);
  const calendar = get('#scheduleCalendar');
  const bellOnce = get('#btnNotifyOnce');
  const bellRecurring = get('#btnNotifyRecurring');
  const frequency = get('.schedule-frequency');
  const pullButtons = [...root.querySelectorAll('.goo-pull-btn')];
  const pullByCard = Object.fromEntries(pullButtons.map(btn => [btn.dataset.scheduleCard, btn]));
  const cardLayer = get('#scheduleCardLayer');
  const card = get('#scheduleCard');
  const genie = mountGenie(root, card);
  let flightReady = false;
  let phase = 0;
  let flightKey = null;
  let settleClock = null;
  const captureCard = key => {
    try {
      settleClock?.();
      return Boolean(genie?.capture(pullByCard[key], returnTargets[key]));
    } catch { return false; }
  };
  const returnTargets = {
    due: [calendar], reminder: [bellOnce, calendar], recurringReminder: [bellRecurring], weekdays: [frequency]
  };
  const onceRow = get('[data-schedule-mode="once"]');
  const recRow = get('[data-schedule-mode="recurring"]');

  let openCardKey = null;
  let calMonth = null;
  const activePanels = { due: 'date', reminder: 'date' };
  const setTime = (field, value) => {
    change(field, value);
    sync();
    clearError();
  };
  const dueClock = createAnalogClock(d.dueTime, value => setTime('dueTime', value));
  let modeSettled = false;
  let visualFreq = d.scheduleKind;

  const cardSpring = mk(0, TOKENS.selectOpen);
  const modeSpring = mk(d.type === 'once' ? 0 : 1, TOKENS.soft);
  const setCalendar = mountScheduleCalendar(calendar, d.scheduled);
  const splitDue = mountGooSplit(onceRow, calendar, pullByCard.due, d.scheduled);
  const splitReminder = mountGooSplit(onceRow, bellOnce, pullByCard.reminder, d.scheduled && d.notifyOnce);
  const splitRecurring = mountGooSplit(recRow, bellRecurring, pullByCard.recurringReminder, d.notifyRecurring);
  const splitWeek = frequency ? mountGooSplit(recRow, frequency, pullByCard.weekdays, d.scheduleKind === 'weekly', { fromSegmentRight: true }) : null;

  function parseYM(ymd) {
    const ref = ymd ? new Date(`${ymd}T00:00:00`) : simNow();
    return { year: ref.getFullYear(), month: ref.getMonth() };
  }

  function renderCardContent(key) {
    settleClock = null;
    if (key === 'weekdays') {
      card.innerHTML = `
        <div class="schedule-card-weekdays" role="group" aria-label="每周触发日">
          ${[1, 2, 3, 4, 5, 6, 0].map(day => {
            const on = d.scheduleWeekdays.includes(day);
            return `<button type="button" class="weekday-pill ${on ? 'on' : ''}" data-sched-wd="${day}" aria-label="周${weekdayNames[day]}" aria-pressed="${on}">${weekdayNames[day]}</button>`;
          }).join('')}
        </div>
      `;
      card.querySelectorAll('[data-sched-wd]').forEach(btn => btn.addEventListener('click', () => {
        const day = Number(btn.dataset.schedWd);
        change('weekday', day);
        const on = d.scheduleWeekdays.includes(day);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
        sync();
        clearError();
      }));
      return;
    }
    const dateField = key === 'due' ? 'dueDate' : 'reminderDate';
    const timeField = { due: 'dueTime', reminder: 'reminderTime', recurringReminder: 'recurringRemindTime' }[key];
    const allowAllDay = key === 'due';
    const clockHtml = renderAnalogClock(allowAllDay);
    if (key === 'recurringReminder') {
      card.innerHTML = clockHtml;
    } else {
      const todayYmd = formatYMD(simNow());
      card.innerHTML = `
        <div class="schedule-pages" role="group" aria-label="日期与时刻" tabindex="0">
          <div class="schedule-date-page"></div>
          ${clockHtml}
        </div>`;
      const pages = card.querySelector('.schedule-pages');
      mountSchedulePages(pages, activePanels[key], panel => { activePanels[key] = panel; });
      const datePage = pages.querySelector('.schedule-date-page');
      const renderDate = () => {
        datePage.innerHTML = renderCalendarPanelHtml(d[dateField], calMonth.year, calMonth.month, todayYmd);
        datePage.querySelectorAll('[data-cal-nav]').forEach(btn => btn.addEventListener('click', () => {
          const nav = btn.dataset.calNav;
          if (nav === 'today') calMonth = parseYM(todayYmd);
          else {
            const shifted = new Date(calMonth.year, calMonth.month + Number(nav), 1);
            calMonth = { year: shifted.getFullYear(), month: shifted.getMonth() };
          }
          renderDate();
        }));
        datePage.querySelectorAll('[data-cal-date]').forEach(btn => btn.addEventListener('click', () => {
          change(dateField, btn.dataset.calDate);
          calMonth = parseYM(d[dateField]);
          sync();
          clearError();
          renderDate();
        }));
      };
      renderDate();
    }
    const clock = allowAllDay ? dueClock : createAnalogClock(d[timeField], value => setTime(timeField, value),
      { allowAllDay: false, minuteStep: 1 });
    settleClock = mountAnalogClock(card.querySelector('.analog-clock'), clock);
  }

  function openCard(key) {
    if (openCardKey === key) {
      closeCard();
      return;
    }
    const reversing = !openCardKey && flightKey === key && !card.hidden;
    syncTransient(closeCard, true);
    openCardKey = key;
    if (!reversing) {
      phase = cardSpring.x = 0;
      cardSpring.v = 0;
      calMonth = key === 'due' ? parseYM(d.dueDate) : key === 'reminder' ? parseYM(d.reminderDate) : null;
      const endAligned = key === 'reminder' || key === 'recurringReminder';
      cardLayer.classList.toggle('align-end', endAligned);
      card.style.transformOrigin = endAligned ? 'bottom right' : 'bottom left';
      renderCardContent(key);
      card.hidden = false;
      card.style.visibility = 'visible';
      card.style.transform = '';
      card.style.opacity = '';
      flightReady = !engine.reduceMotion && captureCard(key);
      flightKey = key;
    }
    setPresentation(1, true);
    cardSpring.t = 1;
    drawCard(0);
    sync();
  }

  function hideCard() {
    card.hidden = true;
    card.inert = true;
    genie?.hide();
    card.style.visibility = '';
    setPresentation(1, false);
    flightKey = null;
    flightReady = false;
  }

  function closeCard(immediate = false, returnTarget = null) {
    if (!openCardKey && card.hidden) return;
    if (flightReady && phase === 1 && openCardKey) flightReady = captureCard(openCardKey);
    if (flightReady && returnTarget) genie.retarget(returnTarget, genieProgress());
    openCardKey = null;
    syncTransient(closeCard, false);
    cardSpring.t = 0;
    card.inert = true;
    if (immediate) {
      phase = cardSpring.x = cardSpring.v = 0;
      hideCard();
    } else {
      drawCard(0);
    }
    sync();
  }

  const genieProgress = () => (1 + Math.cos(Math.PI * phase)) / 2;

  function drawCard(dt) {
    if (card.hidden) return;
    const target = Number(Boolean(openCardKey));
    const dim = flightKey === 'weekdays' ? 0.75 : 1;
    if (flightReady && !engine.reduceMotion) {
      phase = clamp(phase + Math.sign(target - phase) * dt / TOKENS.genieDuration, Math.min(phase, target), Math.max(phase, target));
      const progress = 1 - genieProgress();
      cardSpring.x = progress;
      cardSpring.v = 0;
      card.style.transform = '';
      card.style.opacity = '';
      if (target === 0 && progress <= 0.002) {
        hideCard();
        return;
      }
      setPresentation(f2(1 - progress * dim), true);
      const settledOpen = target === 1 && progress >= 0.998;
      if (settledOpen) {
        phase = 1;
        genie.hide();
      } else {
        genie.draw(1 - progress);
      }
      card.style.visibility = settledOpen ? 'visible' : 'hidden';
      card.inert = !settledOpen;
      return;
    }
    const progress = clamp(cardSpring.x, 0, 1);
    if (target === 0 && progress <= 0.01 && Math.abs(cardSpring.v) < 0.04) {
      hideCard();
      return;
    }
    if (flightReady) phase = Math.acos(1 - 2 * progress) / Math.PI;
    genie?.hide();
    setPresentation(f2(1 - progress * dim), true);
    card.style.visibility = 'visible';
    card.style.opacity = f2(progress);
    card.style.transform = `translate3d(0, ${f2((1 - progress) * 8)}px, 0) scale(${f2(0.96 + 0.04 * progress)})`;
    card.inert = !target;
  }
  engine.frameHooks.add(drawCard);

  function drawMode() {
    if (!root.isConnected || modeSettled) return;
    const p = clamp(modeSpring.x, 0, 1);
    const atRest = ((modeSpring.t === 0 && p <= 0.005) || (modeSpring.t === 1 && p >= 0.995)) && Math.abs(modeSpring.v) < 0.02;
    const applyRow = (row, k, dir) => {
      if (k <= 0.01) {
        row.style.visibility = 'hidden';
        row.style.opacity = '0';
        row.style.transform = '';
        row.style.filter = '';
        row.style.pointerEvents = 'none';
        row.inert = true;
      } else if (atRest && k >= 0.99) {
        row.style.visibility = 'visible';
        row.style.opacity = '1';
        row.style.transform = '';
        row.style.filter = '';
        row.style.pointerEvents = '';
        row.inert = false;
      } else {
        row.style.visibility = 'visible';
        row.style.opacity = f2(clamp(k * 1.6 - 0.3, 0, 1));
        row.style.transform = `translate3d(0, ${f2((1 - k) * dir * 6)}px, 0) scale(${f2(0.92 + 0.08 * k)})`;
        row.style.filter = `blur(${f2((1 - k) * 4)}px)`;
        row.style.pointerEvents = k > 0.7 ? '' : 'none';
        row.inert = k <= 0.7;
      }
    };
    applyRow(onceRow, 1 - p, -1);
    applyRow(recRow, p, 1);
    if (atRest) modeSettled = true;
  }
  drawMode();
  engine.frameHooks.add(drawMode);

  const WEEK_MERGE_HANDOFF = 0.08;
  function stepWeekSequence() {
    if (!frequency || !splitWeek || !root.isConnected) return;
    if (d.scheduleKind === 'weekly') {
      if (visualFreq !== 'weekly') {
        visualFreq = 'weekly';
        frequencySwitch?.syncElastic(false);
      }
      if (splitWeek.target() !== 1 && frequencySwitch?.isAt(1)) {
        splitWeek(true, false, 2.5);
      }
    } else {
      if (splitWeek.target() !== 0) splitWeek(false);
      if (visualFreq !== 'daily' && splitWeek.progress() <= WEEK_MERGE_HANDOFF) {
        visualFreq = 'daily';
        frequencySwitch?.syncElastic(false);
      }
    }
  }
  engine.frameHooks.add(stepWeekSequence);

  const onOutsideClick = e => {
    if (!openCardKey) return;
    if (e.target.closest('#scheduleCard') || e.target.closest('.goo-pull-btn')) return;
    closeCard();
  };
  document.addEventListener('click', onOutsideClick);
  card.addEventListener('click', e => e.stopPropagation());
  viewDisposers.push(() => {
    genie?.dispose();
    engine.frameHooks.delete(drawCard);
    engine.frameHooks.delete(drawMode);
    engine.frameHooks.delete(stepWeekSequence);
    engine.springs.delete(cardSpring);
    engine.springs.delete(modeSpring);
    document.removeEventListener('click', onOutsideClick);
  });

  function sync(immediateSplits = false) {
    calendar.classList.toggle('on', d.scheduled);
    calendar.setAttribute('aria-pressed', String(d.scheduled));
    setCalendar(d.scheduled);
    splitDue(d.scheduled, immediateSplits);
    bellOnce.disabled = !d.scheduled;
    bellOnce.setAttribute('aria-pressed', String(d.notifyOnce));
    bellRecurring.setAttribute('aria-pressed', String(d.notifyRecurring));
    setBellOnce(d.notifyOnce);
    setBellRecurring(d.notifyRecurring);
    splitReminder(d.scheduled && d.notifyOnce, immediateSplits);
    splitRecurring(d.notifyRecurring, immediateSplits);
    if (immediateSplits) splitWeek?.(d.scheduleKind === 'weekly', true);
    pullButtons.forEach(btn => {
      const isOpen = openCardKey === btn.dataset.scheduleCard;
      btn.classList.toggle('open', isOpen);
      btn.setAttribute('aria-expanded', String(isOpen));
    });
  }

  const setBellOnce = mountBellButton(bellOnce, d.notifyOnce, on => {
    change('notifyOnce', !on);
    if (!d.notifyOnce && openCardKey === 'reminder') {
      closeCard(false, bellOnce);
    }
    sync();
    clearError();
  });
  const setBellRecurring = mountBellButton(bellRecurring, d.notifyRecurring, on => {
    change('notifyRecurring', !on);
    if (!d.notifyRecurring && openCardKey === 'recurringReminder') {
      closeCard(false, bellRecurring);
    }
    sync();
    clearError();
  });

  calendar.addEventListener('click', () => {
    change('scheduled', !d.scheduled);
    if (!d.scheduled) {
      if (openCardKey === 'due' || openCardKey === 'reminder') closeCard(false, calendar);
    }
    sync();
    clearError();
  });

  pullButtons.forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    openCard(btn.dataset.scheduleCard);
  }));

  const frequencySwitch = mountToggleSwitch(frequency, SCHEDULE_FREQUENCIES, () => d.scheduleKind, next => {
    change('scheduleKind', next);
    if (next === 'weekly') {
      visualFreq = 'weekly';
      frequencySwitch?.syncElastic(false);
    } else {
      if (openCardKey === 'weekdays') closeCard(false, frequency);
      splitWeek?.(false);
      if (!splitWeek || splitWeek.progress() <= WEEK_MERGE_HANDOFF) {
        visualFreq = 'daily';
        frequencySwitch?.syncElastic(false);
      }
    }
    sync();
    clearError();
  }, { getVisual: () => visualFreq, autoElastic: false });

  sync(true);
  return {
    syncMode() {
      d = draft.snapshot();
      closeCard(false);
      modeSpring.t = d.type === 'once' ? 0 : 1;
      modeSettled = false;
      drawMode();
      visualFreq = d.scheduleKind;
      sync(true);
      frequencySwitch?.syncElastic(true);
    },
    reveal(field) {
      openCard(field);
      return pullByCard[field];
    }
  };
}

export { renderScheduleFields, mountScheduleFields };
