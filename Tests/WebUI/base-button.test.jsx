import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { BaseButton } from '../../WebUI/src/components/BaseButton.jsx';

// Base Button 行为测试：Seam 为组件公开 props（label/disabled/onActivate）与生产 mountButton
// 写入的 --button-scale。通过共享 engine 的 setDebugClock 手动逐帧推进，观察最终目标、激活
// 回调与卸载释放；不断言像素、帧数或弹簧耗时。

const FRAME = 1 / 60;

const engineCounts = () => ({
  handles: engine.handles.size,
  springs: engine.springs.size,
  timers: engine.timers.length,
  frameHooks: engine.frameHooks.size
});
const advance = seconds => act(() => { engine.advance(seconds); });

const press = el => el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true, cancelable: true }));
const moveOut = el => {
  // React 的 onPointerLeave 由 pointerout/over 合成，原生 mountButton 直接监听 pointerleave；两者同时派发。
  el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true, relatedTarget: document.body }));
  el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, cancelable: true }));
};
const release = () => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));
const key = (el, type, value) => el.dispatchEvent(new KeyboardEvent(type, { key: value, bubbles: true, cancelable: true }));
const scaleOf = el => Number.parseFloat(el.style.getPropertyValue('--button-scale'));

let page = null;
const mount = initialProps => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = props => act(() => {
    root.render(<BaseButton label={props.label} disabled={props.disabled} onActivate={props.onActivate} />);
  });
  render(initialProps);
  page = {
    container,
    render,
    el: () => container.querySelector('[data-exp-button]'),
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Base Button', () => {
  test('按下后移出取消：缩放回落至基线且不触发激活', () => {
    let activated = 0;
    mount({ label: '保存', onActivate: () => { activated += 1; } });
    const el = page.el();

    press(el);
    advance(FRAME * 4);
    expect(scaleOf(el)).toBeLessThan(1);
    expect(el.getAttribute('aria-label')).toBe('保存');

    moveOut(el);
    advance(3);
    release();
    advance(1);
    expect(scaleOf(el)).toBe(1);
    expect(activated).toBe(0);
  });

  test('disabled 同步：禁用期按下与键盘都不激活、缩放恒基线，恢复后激活生效', () => {
    let activated = 0;
    const onActivate = () => { activated += 1; };
    mount({ label: '保存', disabled: true, onActivate });
    const el = page.el();
    expect(el.disabled).toBe(true);

    press(el);
    advance(FRAME * 10);
    release();
    advance(FRAME * 10);
    key(el, 'keydown', ' ');
    advance(FRAME * 10);
    key(el, 'keyup', ' ');
    advance(3);
    expect(activated).toBe(0);
    expect(scaleOf(el)).toBe(1);

    page.render({ label: '保存', disabled: false, onActivate });
    const enabled = page.el();
    expect(enabled.disabled).toBe(false);
    key(enabled, 'keydown', ' ');
    advance(FRAME * 2);
    key(enabled, 'keyup', ' ');
    advance(3);
    expect(activated).toBe(1);
    expect(scaleOf(enabled)).toBe(1);
  });

  test('取最新的 onActivate：重渲染后旧回调不触发', () => {
    const calls = [];
    mount({ label: '保存', onActivate: () => { calls.push('first'); } });
    page.render({ label: '保存', onActivate: () => { calls.push('latest'); } });

    press(page.el());
    release();
    advance(3);
    expect(calls).toEqual(['latest']);
    expect(scaleOf(page.el())).toBe(1);
  });

  test('卸载后句柄回到基线', () => {
    const baseline = engineCounts();
    mount({ label: '保存' });
    press(page.el());
    advance(FRAME * 2);
    page.unmount();
    advance(0.2);
    expect(engineCounts()).toEqual(baseline);
  });
});
