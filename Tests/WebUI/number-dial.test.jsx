import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { NumberDial } from '../../WebUI/src/components/NumberDial.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是组件公开 props（label/option/onStep/onOpen）与生产 createNumberDial 写入的
// 触发按钮 aria-expanded、film（[data-module="number-dial"]）数字文本；经调试时钟推进观察。

const FRAME = 1 / 60;
const advance = seconds => act(() => { engine.advance(seconds); });

let page = null;
let state = null;
const mount = initialProps => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = props => act(() => { root.render(<NumberDial {...props} />); });
  render(initialProps);
  page = {
    container,
    render,
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const film = () => document.body.querySelector('[data-module="number-dial"]');
const digits = () => [...film().querySelectorAll('[data-dial-option]')];
const trigger = () => page.container.querySelector('[data-exp-dial]');
const click = () => trigger().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
const key = name => trigger().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
const wheel = (deltaY, timeStamp) => {
  const event = new WheelEvent('wheel', { deltaY, deltaX: 0, deltaMode: 0, cancelable: true });
  Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  trigger().dispatchEvent(event);
};
const point = clientY => document.dispatchEvent(new PointerEvent('pointermove', {
  pointerType: 'mouse', buttons: 0, clientX: 0, clientY, bubbles: true, cancelable: true
}));

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Number Dial 展开', () => {
  test('点击展开：aria-expanded 与 film 可见，数字呈现偏移行', () => {
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    click();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(film().hidden).toBe(false);
    expect(digits().map(digit => digit.textContent)).toEqual(['07', '08', '10', '11']);

    advance(2);
    expect(film().hidden).toBe(false);
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
  });

  test('再次点击收起：aria-expanded 回 false，收敛后 film 隐藏', () => {
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    advance(2);
    click();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    advance(2);
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(film().hidden).toBe(true);
  });

  test('收起途中重开同一拨盘：从当前展开度反向，不回到初值', () => {
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    advance(0.12);
    click();
    advance(0.07);
    expect(film().hidden).toBe(false);
    click();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(film().hidden).toBe(false);
    advance(2);
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(film().hidden).toBe(false);
  });
});

describe('Number Dial 步进', () => {
  test('滚轮步进：业务值立即更新，数字跟随；反向滚轮立即接管', () => {
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    wheel(-120, 1000);
    expect(state.value).toBe(8);
    expect(digits()[0].textContent).toBe('06');

    wheel(120, 1100);
    expect(state.value).toBe(9);
    wheel(-120, 1200);
    expect(state.value).toBe(8);
  });

  test('快速滚轮连续输入：各步进一次且不丢步', () => {
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    for (let index = 0; index < 4; index += 1) wheel(120, 1000 + index * 100);
    expect(state.value).toBe(13);
  });

  test('方向键步进：ArrowDown +1、ArrowUp -1、PageDown +5', () => {
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    key('ArrowDown');
    expect(state.value).toBe(10);
    key('ArrowUp');
    expect(state.value).toBe(9);
    key('PageDown');
    expect(state.value).toBe(14);
    expect(digits()[1].textContent).toBe('13');
  });

  test('边界行为：业务钳制后继续步进停住在边界', () => {
    state = { value: 23 };
    mount({
      label: '小时',
      option: row => String(Math.min(23, Math.max(0, state.value + row))).padStart(2, '0'),
      onStep: steps => { state.value = Math.min(23, Math.max(0, state.value + steps)); }
    });
    click();
    key('ArrowDown');
    expect(state.value).toBe(23);
    key('ArrowDown');
    expect(state.value).toBe(23);
    expect(digits()[3].textContent).toBe('23');
    key('ArrowUp');
    expect(state.value).toBe(22);
    key('ArrowDown');
    expect(state.value).toBe(23);
  });

  test('纵向移动步进：每 16px 一步', () => {
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    point(0);
    point(17);
    expect(state.value).toBe(10);
    point(34);
    expect(state.value).toBe(11);
  });

  test('减弱动态效果：展开落位可见，步进立即生效', () => {
    act(() => { engine.setReduceMotion(true); });
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    advance(1);
    expect(film().hidden).toBe(false);
    wheel(-120, 1000);
    expect(state.value).toBe(8);
    expect(digits()[1].textContent).toBe('07');
    act(() => { engine.setReduceMotion(false); });
  });
});

describe('Number Dial 生命周期', () => {
  test('卸载后句柄回到挂载前基线，film 移除，输入不再生效', () => {
    const baseline = engineCounts(engine);
    state = { value: 9 };
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; }
    });
    click();
    wheel(-120, 1000);
    expect(state.value).toBe(8);
    const detached = trigger();
    page.unmount();
    advance(1);
    expect(engineCounts(engine)).toEqual(baseline);
    expect(film()).toBeNull();
    const postWheel = new WheelEvent('wheel', { deltaY: 120, deltaX: 0, deltaMode: 0, cancelable: true });
    Object.defineProperty(postWheel, 'timeStamp', { value: 2000 });
    detached.dispatchEvent(postWheel);
    detached.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(state.value).toBe(8);
  });

  test('onOpen 回调在展开时送达', () => {
    state = { value: 9 };
    const opened = [];
    mount({
      label: '小时',
      option: row => String((state.value + row + 2400) % 24).padStart(2, '0'),
      onStep: steps => { state.value = (state.value + steps + 24) % 24; },
      onOpen: () => opened.push(state.value)
    });
    click();
    expect(opened).toEqual([9]);
    click();
    expect(opened).toEqual([9]);
  });
});
