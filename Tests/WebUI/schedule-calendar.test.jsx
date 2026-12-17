import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { createNumberDial } from '../../WebUI/modules/number-dial.js';
import { mountScheduleCalendarPanel } from '../../WebUI/modules/schedule-calendar.js';

let host = null;
let disposePanel = null;
let dial = null;

beforeEach(() => {
  engine.setDebugClock({ paused: true, timeScale: 1 });
  host = document.createElement('div');
  const heading = document.createElement('div');
  const panel = document.createElement('div');
  host.append(heading, panel);
  document.body.appendChild(host);
  dial = createNumberDial(host, { engine });
  disposePanel = mountScheduleCalendarPanel(heading, panel, '9999-12-15', '9999-12-15', () => {}, dial, { engine });
});

afterEach(() => {
  disposePanel?.();
  dial?.dispose();
  host?.remove();
  host = null;
  disposePanel = null;
  dial = null;
});

describe('Schedule Calendar 边界钳制', () => {
  test('9999-12 向前滚动与年份拨盘钳制在 9999-12，不越界到 10000 年或 NaN', () => {
    const yearBtn = () => host.querySelector('[data-cal-part="year"]');
    const monthBtn = () => host.querySelector('[data-cal-part="month"]');
    expect(yearBtn().textContent).toBe('9999年');
    expect(monthBtn().textContent).toBe('12月');

    host.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
    expect(yearBtn().textContent).toBe('9999年');
    expect(monthBtn().textContent).toBe('12月');
    expect(host.querySelector('[data-cal-date="9999-12-31"]')).toBeTruthy();

    host.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
    expect(yearBtn().textContent).toBe('9999年');
    expect(monthBtn().textContent).toBe('11月');

    yearBtn().dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
    yearBtn().dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
    yearBtn().dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true, cancelable: true }));
    expect(yearBtn().textContent).toBe('9999年');
  });
});
