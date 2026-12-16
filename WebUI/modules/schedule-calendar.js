import { formatYMD, weekdayNames } from './calendar.js';
import { TOKENS, clamp, engine, f2 } from './motion.js';

const firstYear = 1000;
const lastYear = 9999;
const lastMonth = (lastYear - firstYear + 1) * 12 - 1;
const monthWheelInterval = 110;

function mountCalendarWheel(surface, step) {
  function onWheel(event) {
    if (event.defaultPrevented || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
    const delta = event.deltaY * scale;
    if (event.timeStamp - previousAt > 150 || Math.sign(delta) !== Math.sign(travel)) travel = 0;
    previousAt = event.timeStamp;
    travel += delta;
    const direction = Math.sign(travel);
    if (Math.abs(travel) < 12 || (direction === lastDirection && event.timeStamp - lastStepAt < monthWheelInterval)) return;
    travel = 0;
    lastDirection = direction;
    lastStepAt = event.timeStamp;
    step(direction);
  }
  let travel = 0;
  let previousAt = -Infinity;
  let lastStepAt = -Infinity;
  let lastDirection = 0;
  surface.addEventListener('wheel', onWheel, { passive: false });
  return () => surface.removeEventListener('wheel', onWheel);
}

function mountScheduleCalendarPanel(heading, panel, initialDate, todayYmd, onSelect, dial, { engine: motion = engine } = {}) {
  const initial = new Date(`${initialDate || todayYmd}T00:00:00`);
  let year = initial.getFullYear();
  let month = initial.getMonth();
  let selected = initialDate;
  const labels = { year: '年', month: '月' };
  const headings = Object.keys(labels);
  heading.innerHTML = `
    <div class="cal-title">
      ${headings.map(part => `<button type="button" class="tabular" data-cal-part="${part}"></button>`).join('')}
    </div>`;
  panel.innerHTML = `
    <div class="cal-grid" aria-hidden="true">
      ${[1, 2, 3, 4, 5, 6, 0].map(day => `<span class="cal-dow">${weekdayNames[day]}</span>`).join('')}
    </div>
    <div class="cal-month-viewport"></div>`;
  const viewport = panel.querySelector('.cal-month-viewport');
  const grids = new Map();
  const buttons = Object.fromEntries(headings.map(part => [part, heading.querySelector(`[data-cal-part="${part}"]`)]));
  const currentMonth = () => (year - firstYear) * 12 + month;
  // 运动状态由公共动效机制独占：月份滚动句柄取「视图位置 − 逻辑月」的滞后量（静止 0，飞行 ±1 量级），
  // 让公共机制的相对收敛容差（0.1% × max(1,|目标|)）与旧实现的绝对判据 |x−t|<0.001 等值。
  // 换月只移动逻辑基点：settle(lag−steps) 对冲基点位移保持 C⁰，retarget(0,{velocity}) 保持 C¹。
  const scroll = motion.acquire({ value: 0, params: TOKENS.push });

  function setMonth(index) {
    year = firstYear + Math.floor(index / 12);
    month = index % 12;
  }

  function renderHeading() {
    buttons.year.textContent = `${year}年`;
    buttons.month.textContent = `${month + 1}月`;
  }

  function gridFor(index) {
    if (grids.has(index)) return grids.get(index);
    const grid = document.createElement('div');
    grid.className = 'cal-grid';
    grid.setAttribute('role', 'group');
    const gridYear = firstYear + Math.floor(index / 12);
    const gridMonth = index % 12;
    const first = new Date(gridYear, gridMonth, 1);
    const offset = (first.getDay() + 6) % 7;
    grid.setAttribute('aria-label', `${gridYear}年 ${gridMonth + 1}月`);
    grid.innerHTML = Array.from({ length: 42 }, (_, index) => {
      const date = new Date(gridYear, gridMonth, 1 + index - offset);
      const dateYear = date.getFullYear();
      if (dateYear < firstYear || dateYear > lastYear) return '<span></span>';
      const ymd = formatYMD(date);
      const outside = date.getMonth() !== gridMonth;
      const isSelected = ymd === selected;
      return `<button type="button" class="cal-day tabular ${outside ? 'outside' : ''} ${ymd === todayYmd ? 'today' : ''} ${isSelected ? 'on' : ''}" data-cal-date="${ymd}" aria-label="${ymd}" aria-pressed="${isSelected}">${date.getDate()}</button>`;
    }).join('');
    grids.set(index, grid);
    viewport.append(grid);
    return grid;
  }

  let previousOffset;
  let previousTarget;
  function paint() {
    if (motion.reduceMotion && scroll.active) scroll.settle();
    const target = currentMonth();
    const position = target + scroll.value;
    if (position === previousOffset && target === previousTarget) return;
    previousOffset = position;
    previousTarget = target;
    const visible = new Set([Math.floor(position), Math.ceil(position), target]);
    for (const [index, grid] of grids) {
      if (visible.has(index)) continue;
      grid.remove();
      grids.delete(index);
    }
    for (const index of visible) {
      const grid = gridFor(index);
      const outgoing = index !== target;
      if (grid.inert !== outgoing) {
        grid.classList.toggle('cal-month-outgoing', outgoing);
        grid.inert = outgoing;
        if (outgoing) grid.setAttribute('aria-hidden', 'true');
        else grid.removeAttribute('aria-hidden');
      }
      grid.style.translate = `0 ${f2((index - position) * 100)}%`;
    }
  }

  function render() {
    for (const grid of grids.values()) grid.remove();
    grids.clear();
    renderHeading();
    scroll.settle(0);
    previousOffset = undefined;
    paint();
  }

  dial.bind(buttons.year, {
    option(offset) {
      const next = year + offset;
      return next < firstYear || next > lastYear ? '' : `${next}年`;
    },
    step(steps) {
      year = clamp(year + steps, firstYear, lastYear);
      render();
    }
  });
  dial.bind(buttons.month, {
    option(offset) {
      const next = currentMonth() + offset;
      return next < 0 || next > lastMonth ? '' : `${next % 12 + 1}月`;
    },
    step(steps) {
      setMonth(clamp(currentMonth() + steps, 0, lastMonth));
      render();
    }
  });

  function browseMonths(steps) {
    const current = currentMonth();
    const next = clamp(current + steps, 0, lastMonth);
    if (next === current) return;
    const lag = scroll.value;
    const lagVelocity = scroll.velocity;
    setMonth(next);
    renderHeading();
    scroll.settle(lag - steps);
    scroll.retarget(0, { velocity: lagVelocity });
    paint();
  }

  const removeWheel = mountCalendarWheel(panel.parentElement, browseMonths);
  viewport.addEventListener('click', event => {
    const button = event.target.closest('[data-cal-date]');
    if (!button) return;
    selected = button.dataset.calDate;
    const picked = new Date(`${selected}T00:00:00`);
    year = picked.getFullYear();
    month = picked.getMonth();
    onSelect(selected);
    render();
    viewport.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  });
  render();
  const offFrame = motion.onFrame(paint);
  return () => {
    removeWheel();
    offFrame();
    scroll.release();
  };
}

export { mountScheduleCalendarPanel };
