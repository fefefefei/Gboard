import { formatYMD, weekdayNames } from './calendar.js';
import { clamp } from './motion.js';

const firstYear = 1000;
const lastYear = 9999;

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
    if (Math.abs(travel) < 12 || event.timeStamp - lastStepAt < 110) return;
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
  const pickerBounds = { year: [firstYear, lastYear], month: [1, 12] };
  const labels = { year: '年', month: '月' };
  const headings = Object.keys(labels);
  heading.innerHTML = `
    <div class="cal-title">
      ${headings.map(part => `<button type="button" class="tabular" data-cal-part="${part}"></button>`).join('')}
    </div>`;
  panel.innerHTML = '<div class="cal-grid" role="group"></div>';
  const grid = panel.querySelector('.cal-grid');
  const buttons = Object.fromEntries(headings.map(part => [part, heading.querySelector(`[data-cal-part="${part}"]`)]));
  const monthAt = offset => ((month + offset) % 12 + 12) % 12 + 1;

  function render() {
    buttons.year.textContent = `${year}年`;
    buttons.month.textContent = `${month + 1}月`;
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    grid.setAttribute('aria-label', `${year}年 ${month + 1}月`);
    grid.innerHTML = [1, 2, 3, 4, 5, 6, 0].map(day => `<span class="cal-dow" aria-hidden="true">${weekdayNames[day]}</span>`).join('') +
      Array.from({ length: 42 }, (_, index) => {
        const date = new Date(year, month, 1 + index - offset);
        const dateYear = date.getFullYear();
        if (dateYear < firstYear || dateYear > lastYear) return '<span></span>';
        const ymd = formatYMD(date);
        const outside = date.getMonth() !== month;
        const isSelected = ymd === selected;
        return `<button type="button" class="cal-day tabular ${outside ? 'outside' : ''} ${ymd === todayYmd ? 'today' : ''} ${isSelected ? 'on' : ''}" data-cal-date="${ymd}" aria-label="${ymd}" aria-pressed="${isSelected}">${date.getDate()}</button>`;
      }).join('');
  }

  for (const part of headings) {
    const [min, max] = pickerBounds[part];
    dial.bind(buttons[part], {
      option(offset) {
        const next = part === 'year' ? year + offset : monthAt(offset);
        return next < min || next > max ? '' : `${next}${labels[part]}`;
      },
      step(steps) {
        if (part === 'year') year = clamp(year + steps, min, max);
        else month = monthAt(steps) - 1;
        render();
      }
    });
  }

  function browseMonths(steps) {
    const next = clamp((year - firstYear) * 12 + month + steps, 0, (lastYear - firstYear + 1) * 12 - 1);
    year = firstYear + Math.floor(next / 12);
    month = next % 12;
    render();
  }

  for (const surface of [heading, panel]) mountCalendarWheel(surface, browseMonths);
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
