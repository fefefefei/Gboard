import { mountGenie } from './schedule-genie.js';
import { ICONS, SCHEDULE_FREQUENCIES } from './icons.js';
import { mountToggleSwitch, renderToggleSwitchHtml } from './segmented-control.js';
import { TOKENS, clamp, engine, f2 } from './motion.js';
import { syncTransient, viewDisposers } from './view-effects.js';
import { createAnalogClock, renderAnalogClock, mountAnalogClock } from './analog-clock.js';
import { mountScheduleCalendarPanel } from './schedule-calendar.js';
import { createNumberDial } from './number-dial.js';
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

// 日历图标折叠绘制：运动由公共机制独占（替换原自建 dt/(8/30) 帧插值），绘制只读句柄值。
function mountScheduleCalendar(button, initial, motion) {
  const line = button.querySelector('[data-calendar-line]');
  const outline = button.querySelector('[data-calendar-outline]');
  const edge = button.querySelector('[data-calendar-edge]');
  const handle = motion.acquire({ value: Number(initial), params: TOKENS.soft });
  let rendered = -1;

  function draw() {
    const frame = handle.value;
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
  const offFrame = motion.onFrame(draw);
  viewDisposers.push(() => {
    offFrame();
    handle.release();
  });
  return on => { handle.retarget(Number(on)); };
}

let gooMaskId = 0;
function mountGooSplit(surface, anchor, pullBtn, initial, { fromSegmentRight = false } = {}, motion) {
  const svg = surface.querySelector('.goo-fluid');
  const ns = 'http://www.w3.org/2000/svg';
  const shape = document.createElementNS(ns, 'path');
  const cutouts = [];
  if (fromSegmentRight) {
    const mask = document.createElementNS(ns, 'mask');
    const background = document.createElementNS(ns, 'rect');
    mask.id = `goo-mask-${++gooMaskId}`;
    background.setAttribute('x', '-100%');
    background.setAttribute('y', '-100%');
    background.setAttribute('width', '300%');
    background.setAttribute('height', '300%');
    background.setAttribute('fill', 'white');
    for (let i = 0; i < 2; i++) {
      const cutout = document.createElementNS(ns, 'circle');
      cutout.setAttribute('fill', 'black');
      cutouts.push(cutout);
    }
    mask.append(background, ...cutouts);
    svg.append(mask);
    shape.setAttribute('mask', `url(#${mask.id})`);
  } else {
    shape.classList.add('goo-button-surface');
    anchor.classList.add('goo-surface-button');
    pullBtn.classList.add('goo-surface-button');
  }
  svg.append(shape);
  const slot = pullBtn.parentElement;
  const icon = pullBtn.firstElementChild;
  const handle = motion.acquire({ value: Number(initial), params: initial ? TOKENS.gooOut : TOKENS.gooIn });
  const offColor = anchor.classList.contains('bell-btn') ? 'var(--muted)' : 'var(--text-2)';
  let settled = false;
  let detached = Boolean(initial);

  function bridgePath(c1, c2, r) {
    const totalR = r * 2;
    const maxDist = totalR * 1.15;
    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const d = Math.hypot(dx, dy);
    if (handle.target === 1 && detached) return '';
    if (d >= maxDist) {
      if (handle.target === 1) detached = true;
      return '';
    }
    if (d <= 0.5) return '';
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
    return `M${pt(p1)} C${pt(p1h)}, ${pt(p3h)}, ${pt(p3)} L${pt(p4)} C${pt(p4h)}, ${pt(p2h)}, ${pt(p2)}Z`;
  }

  function diskPath({ x, y }, r) {
    return `M${f2(x - r)},${f2(y)} a${f2(r)},${f2(r)} 0 1,0 ${f2(2 * r)},0 a${f2(r)},${f2(r)} 0 1,0 ${f2(-2 * r)},0Z`;
  }

  function draw() {
    if (settled || !surface.isConnected) return;
    const frame = svg.getBoundingClientRect();
    const scale = frame.width / svg.clientWidth;
    const anchorRect = anchor.getBoundingClientRect();
    const slotRect = slot.getBoundingClientRect();
    if (!(scale > 0) || !slotRect.height) return;

    const closed = handle.target === 0 && handle.value <= 0.01;
    const opened = handle.target === 1 && !handle.active;
    const t = closed ? 0 : opened ? 1 : Math.max(0, handle.value);
    settled = closed || opened;
    const r = slotRect.height / (2 * scale);
    const ax = fromSegmentRight ? anchorRect.right - (anchorRect.height - slotRect.height) / 2 - r * scale : anchorRect.left + anchorRect.width / 2;
    const anchorCenter = { x: (ax - frame.left) / scale, y: (anchorRect.top + anchorRect.height / 2 - frame.top) / scale };
    const slotCenter = {
      x: (slotRect.left + slotRect.width / 2 - frame.left) / scale,
      y: (slotRect.top + slotRect.height / 2 - frame.top) / scale
    };
    const dx = (anchorCenter.x - slotCenter.x) * (1 - t);
    const dy = (anchorCenter.y - slotCenter.y) * (1 - t);
    const pullCenter = { x: slotCenter.x + dx, y: slotCenter.y + dy };
    pullBtn.style.visibility = closed ? 'hidden' : 'visible';
    pullBtn.style.opacity = closed ? '0' : '1';
    pullBtn.style.translate = settled ? '' : `${f2(dx)}px ${f2(dy)}px`;
    pullBtn.inert = !(handle.target === 1 && t > 0.85);
    if (icon) icon.style.opacity = f2(clamp((t - 0.35) / 0.45, 0, 1));
    const bridge = settled ? '' : bridgePath(anchorCenter, pullCenter, r);
    if (fromSegmentRight) {
      for (const [i, point] of [anchorCenter, pullCenter].entries()) {
        cutouts[i].setAttribute('cx', point.x);
        cutouts[i].setAttribute('cy', point.y);
        cutouts[i].setAttribute('r', r);
      }
      shape.setAttribute('d', bridge);
      return;
    }
    // A single fill preserves opacity where the moving disks and bridge overlap.
    shape.setAttribute('d', diskPath(anchorCenter, r) + (closed ? '' : diskPath(pullCenter, r) + bridge));
    const mix = f2(clamp(t / 0.9, 0, 1) * 100);
    const baseFill = !anchor.disabled && anchor.matches(':hover') ? 'var(--fill-2)' : 'var(--glass-fill)';
    shape.style.fill = `color-mix(in srgb, var(--inverse) ${mix}%, ${baseFill})`;
    shape.style.opacity = closed && anchor.disabled ? '0.35' : '1';
    anchor.style.color = `color-mix(in srgb, var(--on-inverse) ${mix}%, ${offColor})`;
  }

  function repaint() {
    settled = false;
    draw();
  }

  const sizeObserver = new ResizeObserver(repaint);
  sizeObserver.observe(surface);
  sizeObserver.observe(slot);
  if (!fromSegmentRight) {
    anchor.addEventListener('pointerenter', repaint);
    anchor.addEventListener('pointerleave', repaint);
  }
  draw();
  const offFrame = motion.onFrame(draw);
  viewDisposers.push(() => {
    sizeObserver.disconnect();
    offFrame();
    handle.release();
  });
  const setOpen = (on, immediate = false, boost = 0) => {
    const next = Number(on);
    if (immediate) {
      handle.settle(next);
      detached = Boolean(on);
      settled = false;
      draw();
      return;
    }
    if (handle.target === next) {
      if (!fromSegmentRight && settled) repaint();
      return;
    }
    detached = false;
    const params = on ? TOKENS.gooOut : TOKENS.gooIn;
    if (on && boost && !motion.reduceMotion && handle.value < 0.25) {
      handle.retarget(next, { params, velocity: Math.max(handle.velocity, boost) });
    } else {
      handle.retarget(next, { params });
    }
    settled = false;
    draw();
  };
  setOpen.progress = () => Math.max(0, handle.value);
  setOpen.target = () => handle.target;
  return setOpen;
}

const SCHEDULE_PAGES = { date: { label: '日期' }, time: { label: '时刻' } };

function mountSchedulePages(pages, currentPanel, setPanel, dial, motion) {
  const date = pages.querySelector('.schedule-date-page');
  const time = pages.querySelector('.analog-clock');
  const switchButton = pages.querySelector('.schedule-page-switch');
  const handle = motion.acquire({ value: Number(currentPanel() === 'time'), params: TOKENS.soft });
  let previousProgress;
  let previousTarget;
  let previousShift;
  let sideBySide = false;
  function paint() {
    if (sideBySide) return;
    const progress = clamp(handle.value, 0, 1);
    const shift = motion.reduceMotion ? 0 : 24;
    if (previousProgress === f2(progress) && previousTarget === handle.target && previousShift === shift) return;
    previousProgress = f2(progress);
    previousTarget = handle.target;
    previousShift = shift;
    date.style.opacity = f2(1 - progress);
    time.style.opacity = f2(progress);
    date.style.translate = `${f2(-progress * shift)}%`;
    time.style.translate = `${f2((1 - progress) * shift)}%`;
    date.style.visibility = progress >= 0.995 && handle.target === 1 ? 'hidden' : '';
    time.style.visibility = progress <= 0.005 && handle.target === 0 ? 'hidden' : '';
    date.inert = handle.target === 1;
    time.inert = handle.target === 0;
  }
  const toggle = mountToggleSwitch(switchButton, SCHEDULE_PAGES, currentPanel, panel => {
    dial.close();
    setPanel(panel);
    handle.retarget(Number(panel === 'time'));
    paint();
  }, { autoDispose: false, engine: motion });
  function syncLayout() {
    const nextSideBySide = getComputedStyle(switchButton).display === 'none';
    if (nextSideBySide === sideBySide) return;
    sideBySide = nextSideBySide;
    dial.close(true);
    if (sideBySide) {
      for (const panel of [date, time]) {
        panel.style.opacity = '';
        panel.style.translate = '';
        panel.style.visibility = '';
        panel.inert = false;
      }
    } else {
      const focused = document.activeElement;
      if (time.contains(focused)) setPanel('time');
      if (date.contains(focused)) setPanel('date');
      handle.settle(Number(currentPanel() === 'time'));
      previousProgress = undefined;
      toggle.syncElastic(true);
      paint();
    }
  }

  const sizeObserver = new ResizeObserver(syncLayout);
  sizeObserver.observe(pages);
  const offFrame = motion.onFrame(paint);
  paint();
  return {
    sync() {
      syncLayout();
      toggle.syncElastic(true);
    },
    dispose() {
      sizeObserver.disconnect();
      toggle.dispose();
      offFrame();
      handle.release();
    }
  };
}

function mountScheduleFields(root, draft, clearError, { setPresentation, engine: motion = engine } = {}) {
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
  let clockControls = null;
  let disposeCalendar = null;
  let pageControls = null;
  let dial = null;
  const returnTargets = {
    due: [calendar], reminder: [bellOnce, calendar], recurringReminder: [bellRecurring], weekdays: [frequency]
  };
  const onceRow = get('[data-schedule-mode="once"]');
  const recRow = get('[data-schedule-mode="recurring"]');

  // 卡面飞行：一张卡片是同一个视觉对象，开合与换卡共用一条连续运动（C⁰/C¹）。
  // 运动状态由公共机制独占；内容与 genie 锚点跟随最新逻辑目标，旧目标只退出输入与焦点。
  let currentKey = null;
  let flight = null;
  const activePanels = { due: 'date', reminder: 'date' };
  const setTime = (field, value) => {
    change(field, value);
    sync();
    clearError();
  };
  const dueClock = createAnalogClock(d.dueTime, value => setTime('dueTime', value));
  let modeSettled = false;
  let visualFreq = d.scheduleKind;

  const modeHandle = motion.acquire({ value: d.type === 'once' ? 0 : 1, params: TOKENS.soft });
  const setCalendar = mountScheduleCalendar(calendar, d.scheduled, motion);
  const splitDue = mountGooSplit(onceRow, calendar, pullByCard.due, d.scheduled, {}, motion);
  const splitReminder = mountGooSplit(onceRow, bellOnce, pullByCard.reminder, d.scheduled && d.notifyOnce, {}, motion);
  const splitRecurring = mountGooSplit(recRow, bellRecurring, pullByCard.recurringReminder, d.notifyRecurring, {}, motion);
  const splitWeek = frequency ? mountGooSplit(recRow, frequency, pullByCard.weekdays, d.scheduleKind === 'weekly', { fromSegmentRight: true }, motion) : null;

  function disposeCardContent() {
    pageControls?.dispose();
    disposeCalendar?.();
    clockControls?.dispose();
    dial?.dispose();
    pageControls = clockControls = disposeCalendar = dial = null;
  }

  function renderCardContent(key) {
    disposeCardContent();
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
    dial = createNumberDial(card);
    if (key === 'recurringReminder') {
      card.innerHTML = clockHtml;
    } else {
      card.innerHTML = `
        <div class="schedule-pages">
          ${renderToggleSwitchHtml(SCHEDULE_PAGES, { cls: 'schedule-page-switch', label: '显示时刻视图' })}
          <div class="schedule-viewport">
            <div class="schedule-date-page">
              <div class="schedule-date-heading"></div>
              <div class="schedule-date-grid"></div>
            </div>
            ${clockHtml}
          </div>
        </div>`;
      const pages = card.querySelector('.schedule-pages');
      const heading = pages.querySelector('.schedule-date-heading');
      const dateGrid = pages.querySelector('.schedule-date-grid');
      disposeCalendar = mountScheduleCalendarPanel(heading, dateGrid, d[dateField], formatYMD(simNow()), value => {
        change(dateField, value);
        sync();
        clearError();
      }, dial);
      pageControls = mountSchedulePages(pages, () => activePanels[key], panel => {
        activePanels[key] = panel;
      }, dial, motion);
    }
    const clock = allowAllDay ? dueClock : createAnalogClock(d[timeField], value => setTime(timeField, value),
      { allowAllDay: false, minuteStep: 1 });
    clockControls = mountAnalogClock(card.querySelector('.analog-clock'), clock, dial, { engine: motion });
  }

  const captureCard = key => {
    try {
      clockControls?.settle();
      return Boolean(genie?.capture(pullByCard[key], returnTargets[key]));
    } catch { return false; }
  };

  function openCard(key) {
    if (currentKey === key) {
      closeCard();
      return;
    }
    syncTransient(closeCard, true);
    const fresh = !flight;
    if (fresh) {
      flight = {
        key, dim: 1, ready: false,
        handle: motion.acquire({ value: 0, params: TOKENS.selectOpen, range: [0, 1] })
      };
    }
    const reversing = !fresh && flight.key === key && !card.hidden;
    currentKey = key;
    if (!reversing) {
      // 换卡或从收起状态展开：内容与锚点跟随最新目标，飞行运动状态延续、不清零不复位
      flight.key = key;
      flight.dim = key === 'weekdays' ? 0.75 : 1;
      if (!fresh) dial?.close(true);
      const endAligned = key === 'reminder' || key === 'recurringReminder';
      cardLayer.classList.toggle('align-end', endAligned);
      card.style.transformOrigin = endAligned ? 'bottom right' : 'bottom left';
      renderCardContent(key);
      card.hidden = false;
      card.style.visibility = 'visible';
      card.style.transform = '';
      card.style.opacity = '';
      pageControls?.sync();
      flight.ready = !motion.reduceMotion && captureCard(key);
    } else if (flight.ready) {
      // 收起途中重开同一卡片：从当前运动状态反向，genie 口回收向拉出按钮
      genie?.retarget(pullByCard[key], 1 - flight.handle.value);
    }
    flight.handle.retarget(1);
    setPresentation(1, true);
    drawFlights();
    sync();
  }

  function releaseCardDom(restore) {
    card.hidden = true;
    card.inert = true;
    if (restore) setPresentation(1, false);
    disposeCardContent();
  }

  function hideCard() {
    if (flight) {
      genie?.hide();
      flight.handle.release();
      flight = null;
    }
    releaseCardDom(true);
  }

  function closeCard(immediate = false, returnTarget = null) {
    if (!currentKey && !flight) return;
    dial?.close(true);
    if (flight && flight.ready && !card.hidden) flight.ready = captureCard(flight.key);
    currentKey = null;
    syncTransient(closeCard, false);
    card.inert = true;
    if (immediate) {
      hideCard();
      sync();
      return;
    }
    if (flight) {
      flight.handle.retarget(0);
      if (flight.ready && returnTarget) genie?.retarget(returnTarget, 1 - flight.handle.value);
    }
    drawFlights();
    sync();
  }

  function drawFlights() {
    if (!flight || card.hidden) return;
    const target = Number(Boolean(currentKey));
    if (flight.handle.target !== target) flight.handle.retarget(target);
    const settledOpen = target === 1 && !flight.handle.active;
    const progress = clamp(flight.handle.value, 0, 1);
    if (flight.ready && !motion.reduceMotion) {
      if (settledOpen) genie?.hide();
      else genie?.draw(1 - progress);
      card.style.visibility = settledOpen ? 'visible' : 'hidden';
      card.inert = !settledOpen;
    } else {
      genie?.hide();
      card.style.visibility = 'visible';
      card.style.opacity = f2(progress);
      card.style.transform = `translate3d(0, ${f2((1 - progress) * 8)}px, 0) scale(${f2(0.96 + 0.04 * progress)})`;
      card.inert = !target;
    }
    setPresentation(f2(1 - progress * flight.dim), true);
    // 退场转换 completed 才收尾：旧目标的收尾不能落到新目标的面板上
    if (target === 0 && !flight.handle.active && flight.handle.value <= 0.01) {
      hideCard();
    }
  }
  const offFlights = motion.onFrame(drawFlights);

  function drawMode() {
    if (!root.isConnected || modeSettled) return;
    const p = clamp(modeHandle.value, 0, 1);
    const atRest = !modeHandle.active;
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
  const offMode = motion.onFrame(drawMode);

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
  const offWeek = motion.onFrame(stepWeekSequence);

  const onOutsideClick = e => {
    if (!currentKey) return;
    if (e.target.closest('#scheduleCard') || e.target.closest('.goo-pull-btn')) return;
    closeCard();
  };
  document.addEventListener('click', onOutsideClick);
  card.addEventListener('click', e => e.stopPropagation());
  viewDisposers.push(() => {
    if (flight) {
      flight.handle.release();
      flight = null;
    }
    modeHandle.release();
    genie?.dispose();
    offFlights();
    offMode();
    offWeek();
    releaseCardDom();
    disposeCardContent();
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
      const isOpen = currentKey === btn.dataset.scheduleCard;
      btn.classList.toggle('open', isOpen);
      btn.setAttribute('aria-expanded', String(isOpen));
    });
  }

  const setBellOnce = mountBellButton(bellOnce, d.notifyOnce, on => {
    change('notifyOnce', !on);
    if (!d.notifyOnce && currentKey === 'reminder') {
      closeCard(false, bellOnce);
    }
    sync();
    clearError();
  });
  const setBellRecurring = mountBellButton(bellRecurring, d.notifyRecurring, on => {
    change('notifyRecurring', !on);
    if (!d.notifyRecurring && currentKey === 'recurringReminder') {
      closeCard(false, bellRecurring);
    }
    sync();
    clearError();
  });

  calendar.addEventListener('click', () => {
    change('scheduled', !d.scheduled);
    if (!d.scheduled) {
      if (currentKey === 'due' || currentKey === 'reminder') closeCard(false, calendar);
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
      if (currentKey === 'weekdays') closeCard(false, frequency);
      splitWeek?.(false);
      if (!splitWeek || splitWeek.progress() <= WEEK_MERGE_HANDOFF) {
        visualFreq = 'daily';
        frequencySwitch?.syncElastic(false);
      }
    }
    sync();
    clearError();
  }, { getVisual: () => visualFreq, autoElastic: false, engine: motion });

  sync(true);
  return {
    syncMode() {
      d = draft.snapshot();
      closeCard(false);
      const want = d.type === 'once' ? 0 : 1;
      if (modeHandle.target !== want) {
        modeHandle.retarget(want);
        modeSettled = false;
        drawMode();
      }
      visualFreq = d.scheduleKind;
      sync(true);
      frequencySwitch?.syncElastic(true);
    },
    reveal(field) {
      openCard(field);
      return pullByCard[field];
    },
    motion: () => ({ card: flight?.handle || null, mode: modeHandle })
  };
}

export { renderScheduleFields, mountScheduleFields };
