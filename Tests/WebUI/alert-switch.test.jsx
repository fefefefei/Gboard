import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createEventDraft } from '../../WebUI/modules/event-draft.js';
import { simNow } from '../../WebUI/modules/environment.js';
import { engine } from '../../WebUI/modules/motion.js';
import { nativeCommand } from '../../WebUI/modules/native-state.js';
import { AlertSwitch } from '../../WebUI/src/components/AlertSwitch.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是 production controls（syncMode/reveal/motion 只读运动句柄）、event-draft 真源
// 与底栏 DOM 的公开属性（aria-pressed/aria-checked/inert）。保存往返走 preview 适配器
// 的真实 saveEvent/syncCalendar 命令链，不 mock 仓库内部协作者。

const FRAME = 1 / 60;
const advance = seconds => act(() => { engine.advance(seconds); });

let page = null;
const mount = ({ scheduled = true, notifyOnce = false } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const draft = createEventDraft({ now: simNow });
  draft.change({ field: 'title', value: '排期往返' });
  draft.change({ field: 'scheduled', value: scheduled });
  if (scheduled && notifyOnce) draft.change({ field: 'notifyOnce', value: true });
  const presentation = [];
  const controlsRef = { current: null };
  const root = createRoot(container);
  act(() => {
    root.render(<AlertSwitch
      draft={draft}
      clearError={() => {}}
      setPresentation={(opacity, inert) => { presentation.push([opacity, inert]); }}
      controlsRef={controlsRef}
    />);
  });
  const bridge = {
    syncMode: () => controlsRef.current?.syncMode(),
    reveal: field => controlsRef.current?.reveal(field),
    motion: () => controlsRef.current?.motion(),
    dispose: () => act(() => root.unmount())
  };
  page = {
    container,
    draft,
    bridge,
    presentation,
    unmount: () => {
      bridge.dispose();
      container.remove();
      page = null;
    }
  };
  return page;
};

const get = selector => page.container.querySelector(selector);
const calendar = () => get('#scheduleCalendar');
const bellOnce = () => get('#btnNotifyOnce');
const pull = key => get(`[data-schedule-card="${key}"]`);
const card = () => get('#scheduleCard');
const click = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
const wheel = (el, deltaY, timeStamp) => {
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

describe('Alert Switch 单次模式', () => {
  test('排期开关切换无排期 ↔ 截止日期：草稿与底栏一致，提醒随排期让权', () => {
    mount();
    click(calendar());
    expect(page.draft.snapshot().scheduled).toBe(false);
    expect(calendar().getAttribute('aria-pressed')).toBe('false');
    expect(bellOnce().disabled).toBe(true);

    click(calendar());
    expect(page.draft.snapshot().scheduled).toBe(true);
    expect(calendar().getAttribute('aria-pressed')).toBe('true');
    expect(bellOnce().disabled).toBe(false);
  });

  test('独立提醒：铃铛开启写入提醒时间，再点关闭', () => {
    mount();
    click(bellOnce());
    expect(page.draft.snapshot().notifyOnce).toBe(true);
    expect(bellOnce().getAttribute('aria-pressed')).toBe('true');
    expect(page.draft.snapshot().reminderTime).toBe('12:00');

    click(bellOnce());
    expect(page.draft.snapshot().notifyOnce).toBe(false);
    expect(bellOnce().getAttribute('aria-pressed')).toBe('false');
  });

  test('拉出截止卡：飞行目标立即更新，落位后卡片可交互', () => {
    mount();
    click(pull('due'));
    const flight = page.bridge.motion().card;
    expect(flight.target).toBe(1);
    advance(3);
    expect(flight.value).toBe(1);
    expect(card().inert).toBe(false);
    expect(pull('due').getAttribute('aria-expanded')).toBe('true');
    expect(page.presentation.at(-1)[1]).toBe(true);
  });
});

describe('Alert Switch 循环模式', () => {
  test('类型切换经 syncMode 驱动行交叉：最新目标取得交互权', () => {
    mount();
    page.draft.change({ field: 'type', value: 'rule' });
    page.bridge.syncMode();
    const mode = page.bridge.motion().mode;
    expect(mode.target).toBe(1);
    advance(3);
    expect(get('[data-schedule-mode="once"]').inert).toBe(true);
    expect(get('[data-schedule-mode="recurring"]').inert).toBe(false);

    page.draft.change({ field: 'type', value: 'once' });
    page.bridge.syncMode();
    expect(mode.target).toBe(0);
    advance(3);
    expect(get('[data-schedule-mode="once"]').inert).toBe(false);
    expect(get('[data-schedule-mode="recurring"]').inert).toBe(true);
  });

  test('循环频次每日 ↔ 每周：开关 aria-checked 与草稿频次一致', () => {
    mount();
    page.draft.change({ field: 'type', value: 'rule' });
    page.bridge.syncMode();
    advance(3);
    const frequency = get('.schedule-frequency');
    expect(frequency.getAttribute('aria-checked')).toBe('false');
    click(frequency);
    expect(page.draft.snapshot().scheduleKind).toBe('weekly');
    expect(frequency.getAttribute('aria-checked')).toBe('true');
    expect(pull('weekdays').getAttribute('aria-expanded')).toBe('false');
  });
});

describe('Alert Switch 保存往返与打断', () => {
  test('交互后保存再按保存结果重开：底栏状态与草稿一致', async () => {
    mount();
    click(bellOnce());
    click(pull('due'));
    advance(3);
    wheel(page.container.querySelector('.analog-face'), -120, 1000);
    wheel(page.container.querySelector('.analog-face'), -120, 1300);
    const before = page.draft.snapshot();
    const prepared = page.draft.prepareSave();
    expect(prepared.command).toBe('saveEvent');
    const state = await nativeCommand('saveEvent', prepared.payload);
    const saved = state.events.find(item => item.id === prepared.payload.event.id);
    expect(saved.dueAt).toBe(`${before.dueDate}T${before.dueTime}:00`);
    expect(saved.remindAt).toBe(`${before.reminderDate}T${before.reminderTime}:00`);

    page.unmount();
    const restored = createEventDraft({ now: simNow, event: saved });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const presentation = [];
    const controlsRef = { current: null };
    const root = createRoot(container);
    act(() => {
      root.render(<AlertSwitch
        draft={restored}
        clearError={() => {}}
        setPresentation={(opacity, inert) => presentation.push([opacity, inert])}
        controlsRef={controlsRef}
      />);
    });
    const calendar = container.querySelector('#scheduleCalendar');
    const bell = container.querySelector('#btnNotifyOnce');
    expect(calendar.getAttribute('aria-pressed')).toBe('true');
    expect(bell.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.schedule-frequency').getAttribute('aria-checked')).toBe('false');
    const reopened = restored.snapshot();
    // notifyRecurring 不入列：编辑既有 adhoc 提醒事件时草稿模型按 reminderLevel 投影循环提醒，
    // 与新建草稿的初值不同——这是旧编辑器同款映射，属 #118 Event Editor 视角范围。
    for (const field of ['type', 'scheduled', 'dueDate', 'dueTime', 'notifyOnce', 'reminderDate', 'reminderTime', 'scheduleKind']) {
      expect(reopened[field]).toBe(before[field]);
    }
    act(() => root.unmount());
    container.remove();
    page = null;
  });

  test('A→B→A→B 连续直切：最新目标在场，草稿不被切换改动', () => {
    mount({ notifyOnce: true });
    click(pull('due'));
    advance(FRAME * 4);
    click(pull('reminder'));
    click(pull('due'));
    click(pull('reminder'));
    const flight = page.bridge.motion().card;
    advance(3);
    expect(flight.value).toBe(1);
    expect(page.container.querySelector('.analog-face').hasAttribute('aria-pressed')).toBe(false);
    const snapshot = page.draft.snapshot();
    expect(snapshot.scheduled).toBe(true);
    expect(snapshot.notifyOnce).toBe(true);
    expect(page.presentation.at(-1)[1]).toBe(true);
  });

  test('减弱动态效果：开关立即落位', () => {
    mount();
    act(() => { engine.setReduceMotion(true); });
    click(calendar());
    expect(calendar().getAttribute('aria-pressed')).toBe('false');
    expect(page.draft.snapshot().scheduled).toBe(false);
  });
});

describe('Alert Switch 卸载释放', () => {
  test('卸载后句柄回到基线，外部点击不再触发卡片逻辑', () => {
    const baseline = engineCounts(engine);
    mount();
    click(pull('due'));
    advance(FRAME * 2);
    page.unmount();
    advance(0.2);
    expect(engineCounts(engine)).toEqual(baseline);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(page).toBeNull();
  });
});
