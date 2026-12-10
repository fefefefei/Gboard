import { formatYMD, weekdayNames } from './calendar.js';
import { clamp, engine } from './motion.js';

const firstYear = 1000;
const lastYear = 9999;
const lastMonth = (lastYear - firstYear + 1) * 12 - 1;
const monthSlideDuration = 110;

function mountCalendarWheel(surface, step) {
  let travel = 0;
  let previousAt = -Infinity;
  let lastStepAt = -Infinity;
  surface.addEventListener('wheel', event => {
    if (event.defaultPrevented || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
    const delta = event.deltaY * scale;
    if (event.timeStamp - previousAt > 150 || Math.sign(delta) !== Math.sign(travel)) travel = 0;
    previousAt = event.timeStamp;
    travel += delta;
    if (Math.abs(travel) < 12 || event.timeStamp - lastStepAt < monthSlideDuration) return;
    const direction = Math.sign(travel);
    travel = 0;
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
    <div class="cal-month-viewport"><div class="cal-grid" role="group"></div></div>`;
  const viewport = panel.querySelector('.cal-month-viewport');
  const grid = viewport.firstElementChild;
  let outgoing;
  let slide;
  const buttons = Object.fromEntries(headings.map(part => [part, heading.querySelector(`[data-cal-part="${part}"]`)]));
  const currentMonth = () => (year - firstYear) * 12 + month;

  function setMonth(index) {
    year = firstYear + Math.floor(index / 12);
    month = index % 12;
  }

  function render() {
    outgoing?.remove();
    outgoing = null;
    slide?.cancel();
    slide = null;
    buttons.year.textContent = `${year}年`;
    buttons.month.textContent = `${month + 1}月`;
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    grid.setAttribute('aria-label', `${year}年 ${month + 1}月`);
    grid.innerHTML = Array.from({ length: 42 }, (_, index) => {
      const date = new Date(year, month, 1 + index - offset);
      const dateYear = date.getFullYear();
      if (dateYear < firstYear || dateYear > lastYear) return '<span></span>';
      const ymd = formatYMD(date);
      const outside = date.getMonth() !== month;
      const isSelected = ymd === selected;
      return `<button type="button" class="cal-day tabular ${outside ? 'outside' : ''} ${ymd === todayYmd ? 'today' : ''} ${isSelected ? 'on' : ''}" data-cal-date="${ymd}" aria-label="${ymd}" aria-pressed="${isSelected}">${date.getDate()}</button>`;
    }).join('');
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
    const previous = engine.reduceMotion ? null : grid.cloneNode(true);
    setMonth(next);
    render();
    if (!previous) return;

    outgoing = previous;
    previous.classList.add('cal-month-outgoing');
    previous.inert = true;
    previous.setAttribute('aria-hidden', 'true');
    viewport.append(previous);
    const offset = Math.sign(steps) * 100;
    const options = { duration: monthSlideDuration, easing: 'ease-out' };
    previous.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${-offset}%)` }], { ...options, fill: 'forwards' })
      .onfinish = () => {
        previous.remove();
        if (outgoing === previous) outgoing = null;
      };
    slide = grid.animate([{ transform: `translateY(${offset}%)` }, { transform: 'translateY(0)' }], options);
  }

  mountCalendarWheel(panel.parentElement, browseMonths);
  grid.addEventListener('click', event => {
    const button = event.target.closest('[data-cal-date]');
    if (!button) return;
    selected = button.dataset.calDate;
    const picked = new Date(`${selected}T00:00:00`);
    year = picked.getFullYear();
    month = picked.getMonth();
    onSelect(selected);
    render();
    grid.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  });
  render();
}

export { mountScheduleCalendarPanel };
