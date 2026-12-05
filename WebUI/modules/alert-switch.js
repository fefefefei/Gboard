import { ICONS, SCHEDULE_FREQUENCIES } from './icons.js';
import { mountToggleSwitch, renderToggleSwitchHtml } from './segmented-control.js';
import { TOKENS, clamp, engine, f2, mk, tune } from './motion.js';
import { syncTransient, viewDisposers } from './view-effects.js';
import { formatYMD, weekdayNames } from './calendar.js';
import { simNow } from './preview-store.js';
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

function mountGooSplit(surface, anchor, pullBtn, initial, { fromSegmentRight = false } = {}) {
  const svg = surface.querySelector('.goo-fluid');
  const bridge = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.appendChild(bridge);
  const slot = pullBtn.parentElement;
  const icon = pullBtn.firstElementChild;
  const spring = mk(Number(initial), initial ? TOKENS.gooOut : TOKENS.gooIn);
  const offColor = anchor.classList.contains('bell-btn') ? 'var(--muted)' : 'var(--text-2)';
  const animTransition = 'transform 0.22s cubic-bezier(0.34, 1.56, 0.64, 1)';
  let settled = false;
  let detached = Boolean(initial);

  function clearSyncStyles() {
    if (!fromSegmentRight) {
      anchor.style.removeProperty('background');
      anchor.style.removeProperty('color');
      anchor.style.removeProperty('transition');
    }
    pullBtn.style.removeProperty('background');
    pullBtn.style.removeProperty('color');
    pullBtn.style.removeProperty('transition');
    bridge.style.removeProperty('fill');
  }

  function drawMetaball(ax, ay, cx, cy, frame, r) {
    const totalR = r * 2;
    const maxDist = totalR * 1.15;
    const dx = cx - ax;
    const dy = cy - ay;
    const d = Math.hypot(dx, dy);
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
    const c1 = { x: ax - frame.left, y: ay - frame.top };
    const c2 = { x: cx - frame.left, y: cy - frame.top };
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
      const fill = `color-mix(in srgb, var(--inverse) ${f2(mix)}%, var(--btn-solid))`;
      const ink = `color-mix(in srgb, var(--on-inverse) ${f2(mix)}%, ${offColor})`;
      anchor.style.transition = animTransition;
      pullBtn.style.transition = animTransition;
      anchor.style.background = fill;
      anchor.style.color = ink;
      pullBtn.style.background = fill;
      pullBtn.style.color = ink;
      bridge.style.fill = fill;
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

function renderTimePanelHtml(timeStr, allowClear) {
  const [curH, curM] = (timeStr || '').split(':');
  const hours = Array.from({ length: 24 }, (_, n) => {
    const val = String(n).padStart(2, '0');
    return `<button type="button" class="time-opt tabular ${curH === val ? 'on' : ''}" data-time-h="${val}" aria-pressed="${curH === val}">${val}</button>`;
  }).join('');
  const mins = Array.from({ length: 60 }, (_, n) => {
    const val = String(n).padStart(2, '0');
    return `<button type="button" class="time-opt tabular ${curM === val ? 'on' : ''}" data-time-m="${val}" aria-pressed="${curM === val}">${val}</button>`;
  }).join('');
  return `
    <div class="time-panel">
      <div class="time-head">
        <span class="time-readout tabular ${timeStr ? '' : 'empty'}">${timeStr || '--:--'}</span>
        ${allowClear ? `<button type="button" class="sym-btn sm" data-time-clear aria-label="清除时刻" title="清除时刻" ${timeStr ? '' : 'hidden'}>${ICONS.close}</button>` : ''}
      </div>
      <div class="time-cols">
        <div class="time-col" data-time-col="h" role="listbox" aria-label="小时">${hours}</div>
        <div class="time-col" data-time-col="m" role="listbox" aria-label="分钟">${mins}</div>
      </div>
    </div>
  `;
}

function mountScheduleFields(root, d, clearError) {
  const get = selector => root.querySelector(selector);
  const calendar = get('#scheduleCalendar');
  const bellOnce = get('#btnNotifyOnce');
  const bellRecurring = get('#btnNotifyRecurring');
  const frequency = get('.schedule-frequency');
  const pullButtons = [...root.querySelectorAll('.goo-pull-btn')];
  const pullByCard = Object.fromEntries(pullButtons.map(btn => [btn.dataset.scheduleCard, btn]));
  const cardLayer = get('#scheduleCardLayer');
  const card = get('#scheduleCard');
  const onceRow = get('[data-schedule-mode="once"]');
  const recRow = get('[data-schedule-mode="recurring"]');

  let onceReminderDate = d.remindAt.slice(0, 10);
  let onceReminderTime = d.remindAt.slice(11, 16);
  let openCardKey = null;
  let calMonth = null;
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

  function cardTimeConfig(key) {
    if (key === 'due') return {
      value: () => d.dueTime,
      set: v => { d.dueTime = v; },
      allowClear: true,
      defaultHour: '09'
    };
    if (key === 'reminder') return {
      value: () => onceReminderTime,
      set: v => { onceReminderTime = v; },
      allowClear: false,
      defaultHour: '12'
    };
    return {
      value: () => d.recurringRemindTime,
      set: v => { d.recurringRemindTime = v; },
      allowClear: false,
      defaultHour: '09'
    };
  }

  function scrollTimeSelection() {
    card.querySelectorAll('.time-col').forEach(col => {
      const active = col.querySelector('.time-opt.on');
      if (active) col.scrollTop = active.offsetTop - (col.clientHeight - active.offsetHeight) / 2;
    });
  }

  function renderCardContent(key, scrollIntoView = false) {
    if (!key) return;
    const todayYmd = formatYMD(simNow());
    if (key === 'weekdays') {
      card.innerHTML = `
        <div class="schedule-card-weekdays" role="group" aria-label="每周触发日">
          ${[1, 2, 3, 4, 5, 6, 0].map((day, i) => {
            const on = d.scheduleWeekdays.includes(day);
            return `<button type="button" class="weekday-pill ${on ? 'on' : ''}" data-sched-wd="${day}" aria-label="周${weekdayNames[day]}" aria-pressed="${on}">${i + 1}</button>`;
          }).join('')}
        </div>
      `;
      card.querySelectorAll('[data-sched-wd]').forEach(btn => btn.addEventListener('click', () => {
        const day = Number(btn.dataset.schedWd);
        d.scheduleWeekdays = d.scheduleWeekdays.includes(day)
          ? d.scheduleWeekdays.filter(v => v !== day)
          : [...d.scheduleWeekdays, day].sort((a, b) => (a + 6) % 7 - (b + 6) % 7);
        const on = d.scheduleWeekdays.includes(day);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
        sync();
        clearError();
      }));
      return;
    }
    if (key === 'recurringReminder') {
      const cfg = cardTimeConfig(key);
      card.innerHTML = renderTimePanelHtml(cfg.value(), false);
      bindTimePanel(cfg);
      if (scrollIntoView) requestAnimationFrame(scrollTimeSelection);
      return;
    }
    const isDue = key === 'due';
    const selectedDate = isDue ? d.dueDate : onceReminderDate;
    if (!calMonth) calMonth = parseYM(selectedDate);
    const cfg = cardTimeConfig(key);
    card.innerHTML = `
      <div class="schedule-card-split">
        ${renderCalendarPanelHtml(selectedDate, calMonth.year, calMonth.month, todayYmd)}
        ${renderTimePanelHtml(cfg.value(), cfg.allowClear)}
      </div>
    `;
    card.querySelectorAll('[data-cal-nav]').forEach(btn => btn.addEventListener('click', () => {
      const nav = btn.dataset.calNav;
      if (nav === 'today') calMonth = parseYM(todayYmd);
      else {
        const shifted = new Date(calMonth.year, calMonth.month + Number(nav), 1);
        calMonth = { year: shifted.getFullYear(), month: shifted.getMonth() };
      }
      const scrollH = card.querySelector('[data-time-col="h"]')?.scrollTop || 0;
      const scrollM = card.querySelector('[data-time-col="m"]')?.scrollTop || 0;
      renderCardContent(key, false);
      const hCol = card.querySelector('[data-time-col="h"]');
      const mCol = card.querySelector('[data-time-col="m"]');
      if (hCol) hCol.scrollTop = scrollH;
      if (mCol) mCol.scrollTop = scrollM;
    }));
    card.querySelectorAll('[data-cal-date]').forEach(btn => btn.addEventListener('click', () => {
      const picked = btn.dataset.calDate;
      if (isDue) d.dueDate = picked;
      else onceReminderDate = picked;
      calMonth = parseYM(picked);
      const scrollH = card.querySelector('[data-time-col="h"]')?.scrollTop || 0;
      const scrollM = card.querySelector('[data-time-col="m"]')?.scrollTop || 0;
      sync();
      clearError();
      renderCardContent(key, false);
      const hCol = card.querySelector('[data-time-col="h"]');
      const mCol = card.querySelector('[data-time-col="m"]');
      if (hCol) hCol.scrollTop = scrollH;
      if (mCol) mCol.scrollTop = scrollM;
    }));
    bindTimePanel(cfg);
    if (scrollIntoView) requestAnimationFrame(scrollTimeSelection);
  }

  function bindTimePanel(cfg) {
    const panel = card.querySelector('.time-panel');
    if (!panel) return;
    const readout = panel.querySelector('.time-readout');
    const clearBtn = panel.querySelector('[data-time-clear]');
    const refreshTimeUI = () => {
      const cur = cfg.value();
      const [ch, cm] = (cur || '').split(':');
      readout.textContent = cur || '--:--';
      readout.classList.toggle('empty', !cur);
      if (clearBtn) clearBtn.hidden = !cur;
      panel.querySelectorAll('[data-time-h]').forEach(b => {
        const on = b.dataset.timeH === ch;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      panel.querySelectorAll('[data-time-m]').forEach(b => {
        const on = b.dataset.timeM === cm;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
    };
    panel.querySelectorAll('[data-time-h]').forEach(btn => btn.addEventListener('click', () => {
      const [, curM] = (cfg.value() || '').split(':');
      cfg.set(`${btn.dataset.timeH}:${curM || '00'}`);
      sync();
      clearError();
      refreshTimeUI();
    }));
    panel.querySelectorAll('[data-time-m]').forEach(btn => btn.addEventListener('click', () => {
      const [curH] = (cfg.value() || '').split(':');
      cfg.set(`${curH || cfg.defaultHour}:${btn.dataset.timeM}`);
      sync();
      clearError();
      refreshTimeUI();
    }));
    clearBtn?.addEventListener('click', () => {
      cfg.set('');
      sync();
      clearError();
      refreshTimeUI();
    });
  }

  function openCard(key) {
    if (openCardKey === key) {
      closeCard();
      return;
    }
    const switching = Boolean(openCardKey);
    syncTransient(closeCard, true);
    openCardKey = key;
    calMonth = key === 'due' ? parseYM(d.dueDate) : key === 'reminder' ? parseYM(onceReminderDate) : null;
    const endAligned = key === 'reminder' || key === 'recurringReminder';
    cardLayer.classList.toggle('align-end', endAligned);
    card.style.transformOrigin = endAligned ? 'bottom right' : 'bottom left';
    renderCardContent(key, true);
    card.hidden = false;
    card.inert = false;
    tune(cardSpring, ...TOKENS.selectOpen);
    if (switching) cardSpring.x = Math.min(cardSpring.x, 0.35);
    cardSpring.t = 1;
    sync();
  }

  function closeCard(immediate = false) {
    if (!openCardKey && card.hidden) return;
    openCardKey = null;
    syncTransient(closeCard, false);
    if (immediate) {
      cardSpring.x = cardSpring.t = 0;
      cardSpring.v = 0;
      card.hidden = true;
      card.inert = true;
      card.style.clipPath = '';
    } else {
      tune(cardSpring, ...TOKENS.fade);
      cardSpring.t = 0;
      card.inert = true;
    }
    sync();
  }

  function drawCard() {
    if (!card.isConnected) return;
    if (cardSpring.t === 0 && cardSpring.x <= 0.01 && Math.abs(cardSpring.v) < 0.04) {
      if (!card.hidden) {
        card.hidden = true;
        card.style.clipPath = '';
      }
      return;
    }
    const p = clamp(cardSpring.x, 0, 1.04);
    const vis = clamp(cardSpring.x, 0, 1);
    card.style.opacity = f2(clamp(vis * 1.4, 0, 1));
    card.style.transform = `translate3d(0, ${f2((1 - p) * 14)}px, 0) scale(${f2(0.92 + 0.08 * p)})`;
    card.style.clipPath = vis >= 0.995 ? '' : `inset(${f2((1 - vis) * 28)}% 0 0 0 round var(--r-vessel))`;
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
      if (splitWeek.target() !== 1 && frequency._isElasticAt?.(1)) {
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
    engine.frameHooks.delete(drawCard);
    engine.frameHooks.delete(drawMode);
    engine.frameHooks.delete(stepWeekSequence);
    engine.springs.delete(cardSpring);
    engine.springs.delete(modeSpring);
    document.removeEventListener('click', onOutsideClick);
  });

  function sync(immediateSplits = false) {
    d.remindAt = onceReminderDate && onceReminderTime ? `${onceReminderDate}T${onceReminderTime}` : '';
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
    d.notifyOnce = !on;
    if (d.notifyOnce) {
      if (!onceReminderDate) onceReminderDate = d.dueDate || formatYMD(simNow());
      if (!onceReminderTime) onceReminderTime = '12:00';
    } else if (openCardKey === 'reminder') {
      closeCard();
    }
    sync();
    clearError();
  });
  const setBellRecurring = mountBellButton(bellRecurring, d.notifyRecurring, on => {
    d.notifyRecurring = !on;
    if (d.notifyRecurring && !d.recurringRemindTime) {
      d.recurringRemindTime = d.scheduleTime || '09:00';
    } else if (!d.notifyRecurring && openCardKey === 'recurringReminder') {
      closeCard();
    }
    sync();
    clearError();
  });

  calendar.addEventListener('click', () => {
    d.scheduled = !d.scheduled;
    if (d.scheduled) {
      if (!d.dueDate) d.dueDate = formatYMD(simNow());
    } else {
      d.notifyOnce = false;
      if (openCardKey === 'due' || openCardKey === 'reminder') closeCard();
    }
    sync();
    clearError();
  });

  pullButtons.forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    openCard(btn.dataset.scheduleCard);
  }));

  const frequencySwitch = mountToggleSwitch(frequency, SCHEDULE_FREQUENCIES, () => d.scheduleKind, next => {
    d.scheduleKind = next;
    if (next === 'weekly') {
      visualFreq = 'weekly';
      frequencySwitch?.syncElastic(false);
    } else {
      if (openCardKey === 'weekdays') closeCard();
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
      closeCard(false);
      modeSpring.t = d.type === 'once' ? 0 : 1;
      modeSettled = false;
      drawMode();
      visualFreq = d.scheduleKind;
      sync(true);
      frequencySwitch?.syncElastic(true);
    },
    validate() {
      if (d.type === 'once') {
        if (d.scheduled && !d.dueDate) {
          openCard('due');
          return [pullByCard.due, '请选择截止日期'];
        }
        if (d.scheduled && d.notifyOnce && (!onceReminderDate || !onceReminderTime)) {
          openCard('reminder');
          return [pullByCard.reminder, '请选择提醒时间'];
        }
        return null;
      }
      if (d.type === 'rule' && d.scheduleKind === 'weekly' && !d.scheduleWeekdays.length) {
        openCard('weekdays');
        return [pullByCard.weekdays, '请选择至少一天'];
      }
      if (d.notifyRecurring && !d.recurringRemindTime) {
        openCard('recurringReminder');
        return [pullByCard.recurringReminder, '请选择提醒时刻'];
      }
      return null;
    }
  };
}

export { renderScheduleFields, mountScheduleFields };
