import { formatYMD, weekdayNames } from './calendar.js';
import { clamp } from './motion.js';
import { syncTransient } from './view-effects.js';

const firstYear = 1000;
const lastYear = 9999;

function mountCalendarWheel(surface, step, { pixelsPerStep = 12, maxSteps = 1, interval = 0 } = {}) {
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
    const steps = clamp(Math.trunc(travel / pixelsPerStep), -maxSteps, maxSteps);
    if (!steps || event.timeStamp - lastStepAt < interval) return;
    travel = 0;
    lastStepAt = event.timeStamp;
    step(steps);
  }, { passive: false });
}

function mountScheduleCalendarPanel(heading, panel, initialDate, todayYmd, onSelect) {
  const initial = new Date(`${initialDate || todayYmd}T00:00:00`);
  let year = initial.getFullYear();
  let month = initial.getMonth();
  let selected = initialDate;
  let picker = null;
  const pickerBounds = { year: [firstYear, lastYear], month: [1, 12] };
  const labels = { year: '年', month: '月' };
  const headings = Object.keys(labels);
  heading.innerHTML = `
    <div class="cal-title">
      ${headings.map(part => `<button type="button" class="tabular" data-cal-part="${part}" aria-expanded="false" aria-controls="scheduleDateWheel"></button>`).join('')}
    </div>`;
  panel.innerHTML = `
    <div class="cal-body">
      <div class="cal-grid" role="group"></div>
      <div class="cal-wheel tabular" id="scheduleDateWheel" role="spinbutton" tabindex="0" hidden></div>
    </div>`;
  const grid = panel.querySelector('.cal-grid');
  const wheel = panel.querySelector('.cal-wheel');
  const buttons = Object.fromEntries(headings.map(part => [part, heading.querySelector(`[data-cal-part="${part}"]`)]));
  const value = part => part === 'year' ? year : month + 1;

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
    for (const part of headings) buttons[part].setAttribute('aria-expanded', String(picker === part));
    wheel.hidden = !picker;
    grid.inert = Boolean(picker);
    if (!picker) return;
    const center = value(picker);
    const [min, max] = pickerBounds[picker];
    wheel.setAttribute('aria-label', labels[picker]);
    wheel.setAttribute('aria-valuemin', min);
    wheel.setAttribute('aria-valuemax', max);
    wheel.setAttribute('aria-valuenow', center);
    wheel.innerHTML = Array.from({ length: 5 }, (_, i) => {
      const option = center + i - 2;
      if (option < min || option > max) return '<span></span>';
      return `<button type="button" tabindex="-1" class="cal-wheel-item ${option === center ? 'on' : ''}" data-cal-value="${option}">${option}${labels[picker]}</button>`;
    }).join('');
  }

  function dismiss(focus = true) {
    if (!picker) return;
    const button = buttons[picker];
    picker = null;
    syncTransient(dismiss, false);
    render();
    if (focus) button.focus({ preventScroll: true });
  }
  for (const part of headings) {
    buttons[part].addEventListener('click', () => {
      if (picker === part) dismiss();
      else {
        picker = part;
        syncTransient(dismiss, true);
        render();
        wheel.focus({ preventScroll: true });
      }
    });
  }

  function browseMonths(steps) {
    const next = clamp((year - firstYear) * 12 + month + steps, 0, (lastYear - firstYear + 1) * 12 - 1);
    year = firstYear + Math.floor(next / 12);
    month = next % 12;
    render();
  }

  function browsePart(next) {
    if (!picker) return;
    const [min, max] = pickerBounds[picker];
    if (picker === 'year') year = clamp(next, min, max);
    else month = clamp(next, min, max) - 1;
    render();
  }

  for (const surface of [heading, panel]) mountCalendarWheel(surface, browseMonths, { interval: 110 });
  mountCalendarWheel(wheel, steps => browsePart(value(picker) + steps), { pixelsPerStep: 24, maxSteps: 10 });
  wheel.addEventListener('keydown', event => {
    const direction = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5 }[event.key];
    if (direction) {
      event.preventDefault();
      browsePart(value(picker) + direction);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      dismiss();
    }
  });
  wheel.addEventListener('click', event => {
    const button = event.target.closest('[data-cal-value]');
    if (!button) return;
    browsePart(Number(button.dataset.calValue));
    dismiss();
  });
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
  return () => dismiss(false);
}

export { mountScheduleCalendarPanel };
