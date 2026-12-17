import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { MagicalReveal } from '../../WebUI/src/components/MagicalReveal.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是组件公开 props（open/onOpenChange/label/onPresentation）与揭示卡片的可见性/交互权投影
//（hidden/inert/aria-expanded/onPresentation）。

const advance = seconds => act(() => { engine.advance(seconds); });

let page = null;
const mount = initialProps => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = props => act(() => { root.render(<MagicalReveal {...props} />); });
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

const root = () => page.container.querySelector('[data-exp-reveal]');
const pull = () => page.container.querySelector('[data-exp-pull]');
const card = () => page.container.querySelector('[data-exp-card-panel]');
const clickPull = () => pull().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('Magical Reveal 揭示', () => {
  test('拉出按钮点击回调恰一次，aria-expanded 跟随目标', () => {
    const requests = [];
    mount({
      open: false,
      label: '设置日期与时刻',
      anchorLabel: '排期',
      onOpenChange: next => requests.push(next)
    });
    clickPull();
    expect(requests).toEqual([true]);
    expect(pull().getAttribute('aria-expanded')).toBe('false');
    page.render({ open: true, label: '设置日期与时刻', anchorLabel: '排期', onOpenChange: next => requests.push(next) });
    expect(pull().getAttribute('aria-expanded')).toBe('true');
    clickPull();
    expect(requests).toEqual([true, false]);
  });

  test('展开揭示：卡片落位可见、交互权开启，揭示期压暗背后内容并回 1', () => {
    const presentations = [];
    mount({
      open: false,
      label: '排期设置',
      anchorLabel: '排期',
      onPresentation: value => presentations.push(value)
    });
    expect(card().hidden).toBe(true);
    page.render({ open: true, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    expect(card().hidden).toBe(false);
    advance(2);
    expect(card().hidden).toBe(false);
    expect(card().inert).toBe(false);
    expect(pull().getAttribute('aria-expanded')).toBe('true');
    expect(presentations.some(value => value < 1)).toBe(true);
    // 完全揭示时背后内容按 dim 全压暗（1 - progress×dim），与生产 drawFlights 一致
    expect(presentations.at(-1)).toBe(0);
  });

  test('收起：交互权立即关闭，收敛后卡片隐藏且压暗回 1', () => {
    const presentations = [];
    mount({
      open: true,
      label: '排期设置',
      anchorLabel: '排期',
      onPresentation: value => presentations.push(value)
    });
    advance(2);
    expect(card().inert).toBe(false);
    page.render({ open: false, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    expect(card().inert).toBe(true);
    advance(2);
    expect(card().hidden).toBe(true);
    expect(presentations.at(-1)).toBe(1);
    expect(pull().getAttribute('aria-expanded')).toBe('false');
  });

  test('展开途中反向：背景压暗连续，最终按最终目标落位', () => {
    const presentations = [];
    mount({ open: false, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    page.render({ open: true, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    advance(0.05);
    const going = presentations.at(-1);
    expect(going).toBeLessThan(1);
    page.render({ open: false, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    advance(0.05);
    const returning = presentations.at(-1);
    page.render({ open: true, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    expect(presentations.at(-1)).toBe(returning);
    advance(2);
    expect(presentations.at(-1)).toBe(0);
    expect(card().hidden).toBe(false);
    expect(card().inert).toBe(false);
    expect(going).not.toBe(returning);
  });

  test('快速连续切换：旧目标收尾不落到新目标，终态随最后一次输入', () => {
    const presentations = [];
    mount({
      open: false,
      label: '排期设置',
      anchorLabel: '排期',
      onPresentation: value => presentations.push(value)
    });
    page.render({ open: true, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    page.render({ open: false, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    page.render({ open: true, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    page.render({ open: false, label: '排期设置', anchorLabel: '排期', onPresentation: value => presentations.push(value) });
    advance(2);
    expect(card().hidden).toBe(true);
    // 快速切换未推进展开度：压暗值从未离开 1.00，无重复回 1 的收尾
    expect(presentations).toEqual([]);
    advance(1);
    expect(card().hidden).toBe(true);
  });

  test('减弱动态效果：揭示仍可达、交互权照常切换', () => {
    act(() => { engine.setReduceMotion(true); });
    mount({ open: false, label: '排期设置', anchorLabel: '排期' });
    page.render({ open: true, label: '排期设置', anchorLabel: '排期' });
    advance(2);
    expect(card().hidden).toBe(false);
    expect(card().inert).toBe(false);
    page.render({ open: false, label: '排期设置', anchorLabel: '排期' });
    advance(2);
    expect(card().hidden).toBe(true);
    act(() => { engine.setReduceMotion(false); });
  });
});

describe('Magical Reveal 生命周期', () => {
  test('卸载后句柄回到挂载前基线，genie 画布移除', () => {
    const baseline = engineCounts(engine);
    mount({ open: false, label: '排期设置', anchorLabel: '排期' });
    page.render({ open: true, label: '排期设置', anchorLabel: '排期' });
    advance(0.05);
    expect(root()).not.toBeNull();
    page.unmount();
    advance(1);
    expect(engineCounts(engine)).toEqual(baseline);
    expect(page).toBeNull();
  });
});
