import { formatYMD, weekdayNames } from './calendar.js';
import { TOKENS, clamp, engine, f2, mk } from './motion.js';

const firstYear = 1000;
const lastYear = 9999;
const lastMonth = (lastYear - firstYear + 1) * 12 - 1;
const monthWheelInterval = 110;

function mountCalendarWheel(surface, step) {
  let travel = 0;
  let previousAt = -Infinity;
  let lastStepAt = -Infinity;
  let lastDirection = 0;
  surface.addEventListener('wheel', event => {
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
  }, { passive: false });
}

function mountScheduleCalendarPanel(heading, panel, initialDate, todayYmd, onSelect, dial) {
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
  const scroll = mk(currentMonth(), TOKENS.push);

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
    if (engine.reduceMotion || (Math.abs(scroll.x - scroll.t) < 0.001 && Math.abs(scroll.v) < 0.02)) {
      scroll.x = scroll.t;
      scroll.v = 0;
    }
    const position = clamp(scroll.x, 0, lastMonth);
    if (position === previousOffset && scroll.t === previousTarget) return;
    previousOffset = position;
    previousTarget = scroll.t;
    const visible = new Set([Math.floor(position), Math.ceil(position), scroll.t]);
    for (const [index, grid] of grids) {
      if (visible.has(index)) continue;
      grid.remove();
      grids.delete(index);
    }
    for (const index of visible) {
      const grid = gridFor(index);
      const outgoing = index !== scroll.t;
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
    scroll.x = scroll.t = currentMonth();
    scroll.v = 0;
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
    setMonth(next);
    renderHeading();
    scroll.t = next;
    paint();
  }

  mountCalendarWheel(panel.parentElement, browseMonths);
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
  engine.frameHooks.add(paint);
  return () => {
    engine.frameHooks.delete(paint);
    engine.springs.delete(scroll);
  };
}

export { mountScheduleCalendarPanel };
