import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createAnalogClock } from '../../WebUI/modules/analog-clock.js';
import { engine } from '../../WebUI/modules/motion.js';
import { AnalogClock } from '../../WebUI/src/components/AnalogClock.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是表盘公开交互面：表盘按钮 aria-pressed、读数按钮 aria-label（小时/分钟 + 数值）
// 与 clock.onChange 回写的业务真源。运动经调试时钟接管观察；期望值取 GLOSSARY 词条
// （截止时刻五分钟步进、提醒分钟精确到一分钟、分钟跨过整点同步小时）。

const FRAME = 1 / 60;
const advance = seconds => act(() => { engine.advance(seconds); });

let page = null;
let changes = null;
const mount = ({ value = '09:00', allowAllDay = true, minuteStep = 5 } = {}) => {
  changes = [];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const clock = createAnalogClock(value, next => { changes.push(next); }, { minuteStep });
  act(() => { root.render(<AnalogClock clock={clock} allowAllDay={allowAllDay} />); });
  page = {
    container,
    clock,
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const face = () => page.container.querySelector('.analog-face');
const part = name => page.container.querySelector(`[data-clock-part="${name}"]`);
const labels = () => [part('hour').getAttribute('aria-label'), part('minute').getAttribute('aria-label')];
const clickFace = () => face().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const keyOn = (el, key) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const wheelOn = (el, deltaY, timeStamp) => {
  const event = new WheelEvent('wheel', { deltaY, deltaX: 0, deltaMode: 0, cancelable: true });
  Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  el.dispatchEvent(event);
};

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
  act(() => { engine.setReduceMotion(false); });
});

describe('Analog Clock 全天与时刻', () => {
  test('表盘点击在全天与时刻间切换，时刻值保留', () => {
    mount({ value: '09:00' });
    expect(face().getAttribute('aria-pressed')).toBe('true');
    expect(labels()).toEqual(['小时 09', '分钟 00']);

    clickFace();
    for (let i = 0; i < 120; i += 1) advance(FRAME);
    expect(face().getAttribute('aria-pressed')).toBe('false');
    expect(labels()).toEqual(['小时 --', '分钟 --']);
    expect(changes.at(-1)).toBe('');

    wheelOn(face(), -120, 1000);
    advance(2);
    expect(face().getAttribute('aria-pressed')).toBe('true');
    expect(labels()).toEqual(['小时 09', '分钟 05']);
    expect(changes.at(-1)).toBe('09:05');
  });

  test('滑动途中快速往返不丢值：最终状态与点击次数一致', () => {
    mount({ value: '23:30' });
    clickFace();
    advance(FRAME * 3);
    clickFace();
    advance(FRAME * 2);
    clickFace();
    advance(FRAME * 2);
    clickFace();
    advance(3);
    expect(face().getAttribute('aria-pressed')).toBe('true');
    expect(labels()).toEqual(['小时 23', '分钟 30']);
    expect(changes.at(-1)).toBe('23:30');
    expect(changes.filter(value => value === '').length).toBe(2);
    expect(changes.filter(value => value === '23:30').length).toBe(2);
  });

  test('时刻专用表盘没有全天切换面', () => {
    mount({ value: '12:59', allowAllDay: false });
    expect(face().getAttribute('aria-label')).toBe('调整时刻');
    expect(face().hasAttribute('aria-pressed')).toBe(false);
  });
});

describe('Analog Clock 步进', () => {
  test('截止表盘按五分钟步进并跨整点进退', () => {
    mount({ value: '23:55' });
    wheelOn(face(), -120, 1000);
    expect(changes.at(-1)).toBe('00:00');
    expect(labels()).toEqual(['小时 00', '分钟 00']);

    wheelOn(face(), 120, 1300);
    expect(changes.at(-1)).toBe('23:55');
    expect(labels()).toEqual(['小时 23', '分钟 55']);
  });

  test('小时与分钟拨盘联动：分钟跨过整点同步小时，小时跨午夜回绕', () => {
    mount({ value: '23:55' });
    part('hour').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    keyOn(part('hour'), 'ArrowDown');
    expect(changes.at(-1)).toBe('00:55');

    part('minute').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    keyOn(part('minute'), 'ArrowDown');
    expect(changes.at(-1)).toBe('01:00');
    expect(labels()).toEqual(['小时 01', '分钟 00']);

    // 重新打开小时拨盘再回拨：跨午夜回绕由小时拨盘自身承担
    part('hour').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    keyOn(part('hour'), 'ArrowUp');
    expect(changes.at(-1)).toBe('00:00');
    expect(labels()).toEqual(['小时 00', '分钟 00']);
  });

  test('提醒表盘分钟精确到一分钟并跨整点', () => {
    mount({ value: '12:59', allowAllDay: false, minuteStep: 1 });
    part('minute').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    keyOn(part('minute'), 'ArrowDown');
    expect(changes.at(-1)).toBe('13:00');
    expect(labels()).toEqual(['小时 13', '分钟 00']);

    keyOn(part('minute'), 'ArrowUp');
    expect(changes.at(-1)).toBe('12:59');
    expect(labels()).toEqual(['小时 12', '分钟 59']);
  });
});

describe('Analog Clock 减弱动态效果与生命周期', () => {
  test('减弱动态效果：切换立即落位，无滑行中间态', () => {
    mount({ value: '09:00' });
    act(() => { engine.setReduceMotion(true); });
    clickFace();
    expect(face().getAttribute('aria-pressed')).toBe('false');
    expect(labels()).toEqual(['小时 --', '分钟 --']);
    wheelOn(face(), -120, 1000);
    expect(face().getAttribute('aria-pressed')).toBe('true');
    expect(changes.at(-1)).toBe('09:05');
  });

  test('卸载后句柄与拨盘 film 回到基线', () => {
    const baseline = engineCounts(engine);
    mount({ value: '09:00' });
    clickFace();
    advance(FRAME * 2);
    expect(document.querySelector('[data-module="number-dial"]')).not.toBeNull();
    page.unmount();
    advance(0.2);
    expect(engineCounts(engine)).toEqual(baseline);
    expect(document.querySelector('[data-module="number-dial"]')).toBeNull();
  });
});
