import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { BaseButton, mountBaseButtonSlot } from '../../WebUI/src/components/BaseButton.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { buttonScale, dispatchKey, dispatchPointer, leavePointer, releasePointer } from '../../WebUI/src/dev-preview/sliceStages.jsx';

// Seam 是组件公开 props 与生产 mountButton 写入的 --button-scale；经调试时钟逐帧推进观察。

const FRAME = 1 / 60;
const advance = seconds => act(() => { engine.advance(seconds); });
const press = el => dispatchPointer(el, 'pointerdown');
const moveOut = el => leavePointer(el);
const release = () => releasePointer();
const key = (el, type, value) => dispatchKey(el, type, value);
const scaleOf = el => buttonScale(el);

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
    const baseline = engineCounts(engine);
    mount({ label: '保存' });
    press(page.el());
    advance(FRAME * 2);
    page.unmount();
    advance(0.2);
    expect(engineCounts(engine)).toEqual(baseline);
  });

  test('悬停放大到 1.06，移出后回到基线', () => {
    mount({ label: '保存' });
    const el = page.el();
    expect(el.getAttribute('aria-label')).toBe('保存');

    dispatchPointer(el, 'pointerenter');
    advance(FRAME * 4);
    const hovered = scaleOf(el);
    expect(hovered).toBeGreaterThan(1);
    expect(hovered).toBeLessThanOrEqual(1.06);
    advance(2);
    expect(scaleOf(el)).toBe(1.06);

    dispatchPointer(el, 'pointerleave');
    advance(2);
    expect(scaleOf(el)).toBe(1);
  });

  test('键盘聚焦与激活：Space 与 Enter 各激活一次，Escape 取消且点击被抑制', () => {
    let activated = 0;
    mount({ label: '保存', onActivate: () => { activated += 1; } });
    const el = page.el();
    el.focus();
    expect(document.activeElement).toBe(el);

    key(el, 'keydown', ' ');
    advance(FRAME * 3);
    expect(scaleOf(el)).toBeLessThan(1);
    key(el, 'keyup', ' ');
    advance(2);
    expect(activated).toBe(1);
    expect(scaleOf(el)).toBe(1);

    key(el, 'keydown', 'Enter');
    advance(FRAME * 3);
    key(el, 'keyup', 'Enter');
    advance(2);
    expect(activated).toBe(2);

    key(el, 'keydown', ' ');
    advance(FRAME * 3);
    key(el, 'keydown', 'Escape');
    advance(2);
    key(el, 'keyup', ' ');
    let traversedClicks = 0;
    const probe = event => { if (!event.defaultPrevented) traversedClicks += 1; };
    el.addEventListener('click', probe);
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    el.removeEventListener('click', probe);
    advance(1);
    expect(activated).toBe(2);
    expect(traversedClicks).toBe(0);
    expect(scaleOf(el)).toBe(1);
  });

  test('快速反向：连按连放各激活恰一次，缩放无跳变，终值回基线', () => {
    let activated = 0;
    mount({ label: '保存', onActivate: () => { activated += 1; } });
    const el = page.el();
    const series = [scaleOf(el)];
    for (let round = 0; round < 3; round += 1) {
      press(el);
      advance(FRAME);
      series.push(scaleOf(el));
      release();
      advance(FRAME);
      series.push(scaleOf(el));
    }
    expect(activated).toBe(3);
    for (let index = 1; index < series.length; index += 1) {
      expect(Math.abs(series[index] - series[index - 1])).toBeLessThan(0.06);
    }
    advance(3);
    expect(scaleOf(el)).toBe(1);
  });

  test('挂载桥：setEnabled/setBusy 同步禁用与忙碌语义，dispose 释放', async () => {
    const flush = () => act(async () => {});
    const baseline = engineCounts(engine);
    const slot = document.createElement('span');
    document.body.appendChild(slot);
    let activated = 0;
    const bridge = mountBaseButtonSlot(slot, { label: '保存', onActivate: () => { activated += 1; } });
    await flush();
    const el = () => slot.querySelector('[data-exp-button]');
    expect(el().getAttribute('aria-label')).toBe('保存');

    bridge.setEnabled(false);
    await flush();
    press(el());
    advance(FRAME * 4);
    release();
    advance(FRAME * 4);
    expect(activated).toBe(0);
    expect(el().disabled).toBe(true);

    bridge.setEnabled(true);
    bridge.setBusy(true);
    await flush();
    expect(el().getAttribute('aria-busy')).toBe('true');
    expect(el().disabled).toBe(false);
    bridge.setBusy(false);
    await flush();
    expect(el().getAttribute('aria-busy')).toBeNull();
    key(el(), 'keydown', ' ');
    advance(FRAME * 2);
    key(el(), 'keyup', ' ');
    advance(2);
    expect(activated).toBe(1);
    expect(scaleOf(el())).toBe(1);

    press(el());
    advance(FRAME * 2);
    bridge.dispose();
    advance(0.2);
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
