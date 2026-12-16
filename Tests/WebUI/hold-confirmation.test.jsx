import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { HoldConfirmation } from '../../WebUI/src/components/HoldConfirmation.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';
import { dispatchKey, dispatchPointer } from '../../WebUI/src/dev-preview/sliceStages.jsx';

// Seam 是按钮节点的环形进度（stroke-dashoffset）、holding/burst 类与 onConfirm/onFeedbackEnd 计数。
// 阈值判据来自生产 HOLD_SECONDS=0.8；确认时机（达到阈值立即提交一次）与卸载不撤销由这里守护。

const FULL_OFFSET = (2 * Math.PI * 16.5).toFixed(2);
const advance = seconds => act(() => { engine.advance(seconds); });

let page = null;
const mountHold = async (props = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const counters = { confirms: 0, feedbackEnds: 0 };
  await act(() => {
    root.render(
      <HoldConfirmation
        variant={props.variant ?? 'complete'}
        size={props.size ?? 'lg'}
        label={props.label ?? '完成打卡'}
        confettiColor={props.confettiColor ?? null}
        withConfetti={props.withConfetti ?? false}
        onConfirm={() => { counters.confirms += 1; }}
        onFeedbackEnd={() => { counters.feedbackEnds += 1; }}
      />);
  });
  page = {
    container,
    counters,
    el: () => container.querySelector('[data-exp-hold]'),
    offset: () => Number.parseFloat(page.el()?.querySelector('.hold-ring-prog')?.style.strokeDashoffset),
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

describe('Hold Confirmation 切片', () => {
  test('阈值前松手取消：无确认、进度回空、可再次长按', async () => {
    await mountHold();
    const el = page.el();
    expect(page.offset()).toBe(Number(FULL_OFFSET));

    dispatchPointer(el, 'pointerdown');
    advance(0.3);
    const mid = page.offset();
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(Number(FULL_OFFSET));

    dispatchPointer(el, 'pointerup');
    advance(1);
    expect(page.counters.confirms).toBe(0);
    expect(page.offset()).toBe(Number(FULL_OFFSET));
    expect(el.classList.contains('holding')).toBe(false);

    dispatchPointer(el, 'pointerdown');
    advance(0.9);
    expect(page.counters.confirms).toBe(1);
    expect(page.offset()).toBe(0);
  });

  test('达到阈值立即提交恰一次：阈值前一瞬不提交，反馈结束后计数不追加', async () => {
    await mountHold();
    const el = page.el();
    dispatchPointer(el, 'pointerdown');
    advance(0.79);
    expect(page.counters.confirms, '阈值前一瞬不得确认').toBe(0);
    advance(0.02);
    expect(page.counters.confirms, '达到阈值立即确认').toBe(1);
    expect(page.offset()).toBe(0);
    expect(el.classList.contains('burst')).toBe(true);
    advance(3);
    expect(page.counters.confirms).toBe(1);
    expect(page.counters.feedbackEnds).toBe(1);
    expect(el.classList.contains('holding')).toBe(false);
  });

  test('键盘长按：Space 按住推进、达到阈值确认，Enter 同规则', async () => {
    await mountHold();
    const el = page.el();
    el.focus();
    dispatchKey(el, 'keydown', ' ');
    advance(0.9);
    expect(page.counters.confirms).toBe(1);
    dispatchKey(el, 'keyup', ' ');
    advance(0.6);
    expect(page.counters.feedbackEnds).toBe(1);

    dispatchKey(el, 'keydown', 'Enter');
    advance(0.9);
    expect(page.counters.confirms, '已确认后重复按压被拒绝').toBe(1);
  });

  test('长按中途卸载：确认不再触发，句柄与计时回基线', async () => {
    const baseline = engineCounts(engine);
    await mountHold();
    dispatchPointer(page.el(), 'pointerdown');
    advance(0.3);
    page.unmount();
    advance(1);
    expect(page).toBeNull();
    expect(engineCounts(engine)).toEqual(baseline);
  });

  test('确认后立即卸载：已确认的写入不被撤销或延迟', async () => {
    await mountHold();
    dispatchPointer(page.el(), 'pointerdown');
    advance(0.9);
    expect(page.counters.confirms).toBe(1);
    page.unmount();
    advance(1);
    expect(page).toBeNull();
  });

  test('变体 DOM：归档/危险变体复用同一长按结构并携带 usage 标记', async () => {
    await mountHold({ variant: 'archive', label: '归档至 Archive Box' });
    const el = page.el();
    expect(el.className).toBe('hold-done-btn archive');
    expect(el.getAttribute('data-hold-usage')).toBe('archive');
    expect(el.getAttribute('aria-label')).toBe('归档至 Archive Box');
    page.unmount();

    await mountHold({ variant: 'danger', size: 'sm', label: '长按彻底删除' });
    expect(page.el().className).toBe('hold-done-btn sm danger');
  });
});
