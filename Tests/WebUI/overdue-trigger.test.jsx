import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { OverdueTrigger, mountOverdueTriggerSlot } from '../../WebUI/src/components/OverdueTrigger.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是 wrap 的 hidden 类、按钮 aria-pressed/disabled 与角标数字；切换语义由组合根
// 经桥 button 绑定原生监听，这里用同样的接线验证按钮可接收点击与状态投影。

let page = null;
const mountTrigger = async (props = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const toggles = [];
  await act(() => {
    root.render(<OverdueTrigger count={props.count ?? 3} active={props.active ?? false} visible={props.visible ?? true} />);
  });
  const button = container.querySelector('#btnOverdueToggle');
  button.addEventListener('click', () => toggles.push('toggle'));
  page = {
    container,
    toggles,
    wrap: () => container.querySelector('#overdueTriggerWrap'),
    button: () => container.querySelector('#btnOverdueToggle'),
    badge: () => container.querySelector('.overdue-badge-num')?.textContent,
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

describe('Overdue Trigger 切片', () => {
  test('可见态：角标数字等宽投影，aria-pressed 反映当前视角，按钮可点击', async () => {
    await mountTrigger({ count: 5, active: true, visible: true });
    expect(page.wrap().className).toBe('overdue-trigger-wrap');
    expect(page.badge()).toBe('5');
    expect(page.button().getAttribute('aria-pressed')).toBe('true');
    expect(page.button().className).toContain('active');
    expect(page.button().disabled).toBe(false);

    page.button().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(page.toggles).toEqual(['toggle']);
  });

  test('不可见态：wrap 加 hidden、按钮禁用；存在逾期即恢复可见', async () => {
    await mountTrigger({ count: 0, active: false, visible: false });
    expect(page.wrap().className).toBe('overdue-trigger-wrap hidden');
    expect(page.button().disabled).toBe(true);
    expect(page.button().getAttribute('aria-pressed')).toBe('false');
    page.unmount();

    await mountTrigger({ count: 2, active: false, visible: true });
    expect(page.wrap().className).toBe('overdue-trigger-wrap');
    expect(page.button().disabled).toBe(false);
  });

  test('挂载桥：sync 投影计数与激活态，button 引用供组合根绑原生监听，dispose 清槽', () => {
    const baseline = engineCounts(engine);
    const slot = document.createElement('span');
    slot.id = 'overdueTriggerSlot';
    document.body.appendChild(slot);
    const bridge = mountOverdueTriggerSlot(slot, { count: 0, active: false, visible: false });
    const clicked = [];
    bridge.button.addEventListener('click', () => clicked.push('go'));

    bridge.sync({ count: 4, active: true, visible: true });
    expect(bridge.button.getAttribute('aria-pressed')).toBe('true');
    expect(slot.querySelector('.overdue-badge-num').textContent).toBe('4');

    bridge.button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(clicked).toEqual(['go']);

    bridge.dispose();
    expect(slot.textContent).toBe('');
    expect(engineCounts(engine)).toEqual(baseline);
    slot.remove();
  });

  test('卸载释放：句柄计数回到基线', async () => {
    const baseline = engineCounts(engine);
    await mountTrigger();
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
