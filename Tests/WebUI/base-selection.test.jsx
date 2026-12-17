import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { BaseSelection, mountBaseSelectionSlot } from '../../WebUI/src/components/BaseSelection.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是组件公开 props（kind/label/options/value/onSelect）与渲染的 role、aria、选中类投影；
// 经调试时钟推进观察，不依赖 React 内部状态。

const GROUP_OPTIONS = [
  { key: 'system', label: '跟随系统' },
  { key: 'dark', label: '深色' },
  { key: 'light', label: '浅色' }
];
const SWITCH_OPTIONS = [
  { key: 'once', label: '一次性事件' },
  { key: 'rule', label: '循环计划' }
];

let page = null;
const mount = initialProps => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = props => act(() => { root.render(<BaseSelection {...props} />); });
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

const pillsOf = () => [...page.container.querySelectorAll('.seg-pill')];
const onPill = () => pillsOf().find(pill => pill.classList.contains('on'));
const onSwitchOpt = () => onPill()?.dataset.switchOpt ?? null;
const click = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Base Selection 组选择', () => {
  test('点击未选中项：回调恰一次携带目标键，aria-pressed 投影立即跟随', () => {
    const seen = [];
    mount({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'system', onSelect: key => seen.push(key) });
    const pills = pillsOf();
    expect(page.container.querySelector('[role="group"]').getAttribute('aria-label')).toBe('外观');
    expect(onPill().textContent).toBe('跟随系统');
    expect(pills.map(pill => pill.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);

    click(pills[2]);
    expect(seen).toEqual(['light']);
    expect(onPill().textContent).toBe('浅色');
    expect(pills.map(pill => pill.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  });

  test('数字与布尔键回显：dataset 字符串投影与键值对账后选中类立即跟随', () => {
    const seen = [];
    const TYPED_OPTIONS = [
      { key: 0, label: '手动' },
      { key: 14, label: '14 天' },
      { key: true, label: '开' }
    ];
    mount({ kind: 'group', label: '清理周期', options: TYPED_OPTIONS, value: 30, onSelect: key => seen.push(key) });
    expect(onPill(), '30 不在选项表中：无选中项').toBeUndefined();
    click(pillsOf()[2]);
    expect(seen).toEqual([true]);
    expect(onPill().textContent).toBe('开');
    expect(pillsOf().map(pill => pill.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);
  });

  test('重复点击已选中项幂等：不重复回调、投影不变', () => {
    const seen = [];
    mount({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'dark', onSelect: key => seen.push(key) });
    const dark = pillsOf()[1];
    click(dark);
    expect(seen).toEqual([]);
    expect(onPill().textContent).toBe('深色');

    click(pillsOf()[2]);
    click(pillsOf()[2]);
    expect(seen).toEqual(['light']);
    expect(onPill().textContent).toBe('浅色');
  });

  test('外部真源同步：value 变化静默跟随，重复同步相同状态无回调', () => {
    const seen = [];
    mount({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'system', onSelect: key => seen.push(key) });
    page.render({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'light', onSelect: key => seen.push(key) });
    expect(onPill().textContent).toBe('浅色');
    expect(seen).toEqual([]);

    page.render({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'light', onSelect: key => seen.push(key) });
    expect(onPill().textContent).toBe('浅色');
    expect(seen).toEqual([]);
  });

  test('选项是原生 button：键盘与鼠标同规则', () => {
    mount({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'system' });
    for (const pill of pillsOf()) {
      expect(pill.tagName).toBe('BUTTON');
      expect(pill.getAttribute('type')).toBe('button');
    }
  });
});

describe('Base Selection 二态开关', () => {
  test('任意点击切换到另一状态：aria-checked 与 title 跟随逻辑真源', () => {
    const seen = [];
    mount({ kind: 'switch', label: '循环计划', options: SWITCH_OPTIONS, value: 'once', onSelect: key => seen.push(key) });
    const el = page.container.querySelector('[role="switch"]');
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('aria-checked')).toBe('false');
    expect(el.getAttribute('aria-label')).toBe('循环计划');
    expect(el.title).toBe('一次性事件');
    expect(onSwitchOpt()).toBe('once');

    click(el);
    expect(seen).toEqual(['rule']);
    expect(el.getAttribute('aria-checked')).toBe('true');
    expect(el.title).toBe('循环计划');
    expect(onSwitchOpt()).toBe('rule');

    click(el);
    expect(seen).toEqual(['rule', 'once']);
    expect(el.getAttribute('aria-checked')).toBe('false');
    expect(el.title).toBe('一次性事件');
  });

  test('开关选项是装饰性 span，交互权在单个 switch 按钮上', () => {
    mount({ kind: 'switch', label: '循环计划', options: SWITCH_OPTIONS, value: 'rule' });
    const el = page.container.querySelector('[role="switch"]');
    for (const pill of pillsOf()) {
      expect(pill.tagName).toBe('SPAN');
      expect(pill.getAttribute('aria-hidden')).toBe('true');
    }
    expect(el.querySelectorAll('button').length).toBe(0);
  });

  test('外部真源同步：value 变化静默跟随 aria 投影', () => {
    const seen = [];
    mount({ kind: 'switch', label: '循环计划', options: SWITCH_OPTIONS, value: 'once', onSelect: key => seen.push(key) });
    page.render({ kind: 'switch', label: '循环计划', options: SWITCH_OPTIONS, value: 'rule', onSelect: key => seen.push(key) });
    const el = page.container.querySelector('[role="switch"]');
    expect(el.getAttribute('aria-checked')).toBe('true');
    expect(el.title).toBe('循环计划');
    expect(seen).toEqual([]);
  });
});

describe('Base Selection 生命周期', () => {
  test('减弱动态效果：选择投影与回调语义不变', () => {
    act(() => { engine.setReduceMotion(true); });
    const seen = [];
    mount({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'system', onSelect: key => seen.push(key) });
    click(pillsOf()[1]);
    expect(seen).toEqual(['dark']);
    expect(onPill().textContent).toBe('深色');
    act(() => { engine.setReduceMotion(false); });
  });

  test('卸载后句柄回到挂载前基线', () => {
    const baseline = engineCounts(engine);
    const seen = [];
    mount({ kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'system', onSelect: key => seen.push(key) });
    click(pillsOf()[1]);
    click(pillsOf()[2]);
    expect(seen).toEqual(['dark', 'light']);
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });

  test('挂载桥：业务声明选项、真源与选择回调，sync 外部对账', async () => {
    const flush = () => act(async () => {});
    const baseline = engineCounts(engine);
    const slot = document.createElement('span');
    document.body.appendChild(slot);
    const seen = [];
    const bridge = mountBaseSelectionSlot(slot, {
      kind: 'group', label: '外观', options: GROUP_OPTIONS, value: 'system',
      onSelect: key => seen.push(key)
    });
    await flush();
    const group = slot.querySelector('[role="group"]');
    const pill = key => [...slot.querySelectorAll('.seg-pill')].find(item => item.dataset.value === key);
    expect(pill('system').classList.contains('on')).toBe(true);

    click(pill('dark'));
    expect(seen).toEqual(['dark']);
    expect(pill('dark').classList.contains('on')).toBe(true);

    bridge.sync('light');
    await flush();
    expect(seen).toEqual(['dark']);
    expect(pill('light').classList.contains('on')).toBe(true);
    expect(group.getAttribute('aria-label')).toBe('外观');

    bridge.dispose();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
