import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createEventDraft } from '../../WebUI/modules/event-draft.js';
import { simNow } from '../../WebUI/modules/environment.js';
import { engine } from '../../WebUI/modules/motion.js';
import { nativeCommand } from '../../WebUI/modules/native-state.js';
import { cancelTopTransient, disposeViewEffects } from '../../WebUI/modules/view-effects.js';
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
  act(() => {
    engine.setDebugClock({ paused: true, timeScale: 1 });
    // transient 栈与视图 disposers 是模块级单例：按生产「离开视角即 disposeViewEffects」的语义隔离用例
    disposeViewEffects();
  });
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

// —— 迁移自 stub-dom 套件 alert-switch-behavior.test.mjs 的公开交互覆盖 ——

describe('Alert Switch 卡片往返与打断', () => {
  test('再次点击正在展开的卡片即收起：卡片隐藏、交互权关闭、展示层恢复', () => {
    mount({ notifyOnce: true });
    click(pull('due'));
    advance(3);
    expect(card().hidden).toBe(false);

    click(pull('due'));
    expect(page.bridge.motion().card.target).toBe(0);
    advance(3);
    expect(card().hidden).toBe(true);
    expect(card().inert).toBe(true);
    expect(pull('due').getAttribute('aria-expanded')).toBe('false');
    expect(page.presentation.at(-1)).toEqual([1, false]);
  });

  test('收起途中重开同一卡片：从当前值与速度继续（C⁰/C¹），不回到起点', () => {
    mount();
    click(pull('due'));
    advance(0.12);
    click(pull('due'));
    advance(0.07);
    const flight = page.bridge.motion().card;
    expect(flight.active).toBe(true);
    const x0 = flight.value;
    const v0 = flight.velocity;
    expect(Math.abs(v0)).toBeGreaterThan(1e-4);

    click(pull('due'));
    expect(flight.value).toBe(x0);
    expect(flight.velocity).toBe(v0);
    expect(flight.target).toBe(1);
    advance(3);
    expect(flight.value).toBe(1);
    expect(card().hidden).toBe(false);
  });

  test('Esc 经 transient 栈收起面板，栈空后 Esc 不再作用', () => {
    mount();
    click(pull('due'));
    advance(0.06);
    expect(cancelTopTransient()).toBe(true);
    expect(page.bridge.motion().card.target).toBe(0);
    advance(3);
    expect(card().hidden).toBe(true);
    expect(cancelTopTransient()).toBe(false);
  });

  test('点击面板外收起，面板内点击不收起', () => {
    mount();
    click(pull('due'));
    advance(3);
    card().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(page.bridge.motion().card.target).toBe(1);

    const outside = document.createElement('div');
    document.body.appendChild(outside);
    outside.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    outside.remove();
    expect(page.bridge.motion().card.target).toBe(0);
    advance(3);
    expect(card().hidden).toBe(true);
  });

  test('reveal 打开每周触发日卡：返回拉出按钮，落位后可交互', () => {
    mount();
    const btn = page.bridge.reveal('weekdays');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(card().querySelector('.schedule-card-weekdays')).toBeTruthy();
    advance(3);
    expect(page.bridge.motion().card.value).toBe(1);
    expect(card().inert).toBe(false);
  });

  test('减弱动态效果：卡片无过冲展开，打断与反向仍连续可用', () => {
    mount();
    act(() => { engine.setReduceMotion(true); });
    click(pull('due'));
    const flight = page.bridge.motion().card;
    let peak = 0;
    for (let i = 0; i < 90; i++) {
      advance(1 / 30);
      peak = Math.max(peak, flight.value);
    }
    expect(peak).toBeLessThanOrEqual(1);
    expect(flight.value).toBe(1);
    expect(card().hidden).toBe(false);

    click(pull('due'));
    advance(0.05);
    const x0 = flight.value;
    click(pull('due'));
    expect(flight.value).toBe(x0);
    advance(3);
    expect(card().hidden).toBe(false);
  });

  test('重复 syncMode 相同类型：不产生新转换（幂等）', () => {
    mount();
    page.draft.change({ field: 'type', value: 'rule' });
    page.bridge.syncMode();
    const mode = page.bridge.motion().mode;
    advance(3);
    expect(mode.active).toBe(false);
    page.bridge.syncMode();
    expect(mode.active).toBe(false);
    expect(mode.value).toBe(1);
    advance(1);
    expect(get('[data-schedule-mode="recurring"]').inert).toBe(false);
    expect(get('[data-schedule-mode="once"]').inert).toBe(true);
  });

  test('提醒铃铛由公共机制帧驱动：kick 后随推进摆动，静止后自静默退订', () => {
    mount();
    const before = engineCounts(engine);
    click(bellOnce());
    expect(engineCounts(engine).frameHooks).toBe(before.frameHooks + 1);

    const body = bellOnce().querySelector('.bell-body');
    const rest = 'rotate(0.00 12 2.5)';
    // 不推进公共机制就没有运动（尚未绘制时 transform 为 null，与静止归零等价）：铃铛不被墙钟驱动
    expect([rest, null]).toContain(body.getAttribute('transform'));
    advance(0.15);
    expect(body.getAttribute('transform')).not.toBe(rest);
    advance(6);
    expect(body.getAttribute('transform')).toBe(rest);
    expect(engineCounts(engine).frameHooks).toBe(before.frameHooks);
  });
});

describe('Alert Switch 单次排期日期轮盘', () => {
  const wheel = (el, deltaY, timeStamp) => {
    const event = new WheelEvent('wheel', { deltaY, deltaX: 0, deltaMode: 0, cancelable: true });
    Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    el.dispatchEvent(event);
  };
  // 月网格带 aria-label；同 class 的星期表头网格 aria-hidden，不计入
  const monthGrids = () => [...card().querySelectorAll('.cal-grid')].filter(grid => grid.getAttribute('aria-label'));
  const gridHolder = () => card().querySelector('.schedule-date-grid').parentElement;

  test('挂载：渲染标题与初始月网格，选中日 aria-pressed', () => {
    mount();
    click(pull('due'));
    advance(3);
    expect(card().querySelector('[data-cal-part="year"]')?.textContent).toMatch(/年$/);
    expect(card().querySelector('[data-cal-part="month"]')?.textContent).toMatch(/月$/);
    const picked = card().querySelector(`[data-cal-date="${page.draft.snapshot().dueDate}"]`);
    expect(picked.getAttribute('aria-pressed')).toBe('true');
    expect(monthGrids().length).toBe(1);
  });

  test('滚轮翻月可中断：反向从当前位置继续，最终回到原月；快速连滚逻辑月即时推进', () => {
    mount();
    click(pull('due'));
    advance(3);
    const holder = gridHolder();
    const monthLabel = () => card().querySelector('[data-cal-part="month"]').textContent;
    const startMonth = monthLabel();

    wheel(holder, 120, 1000);
    expect(monthLabel()).not.toBe(startMonth);
    advance(0.05);
    const before = monthGrids().map(grid => grid.style.translate);
    expect(monthGrids().length).toBe(2);

    wheel(holder, -120, 1200);
    expect(monthGrids().map(grid => grid.style.translate)).toEqual(before);
    expect(monthLabel()).toBe(startMonth);
    advance(3);
    expect(monthGrids().length).toBe(1);

    for (let index = 0; index < 3; index++) wheel(holder, 120, 3000 + index * 130);
    expect(monthLabel()).not.toBe(startMonth);
    advance(3);
    expect(monthGrids().length).toBe(1);
  });

  test('日期点击：立即选中并跳转到所在月；卸载后滚轮不再改写网格', () => {
    mount();
    click(pull('due'));
    advance(3);
    const viewport = card().querySelector('.cal-month-viewport');
    const current = page.draft.snapshot().dueDate;
    const [y, m, d] = current.split('-').map(Number);
    const nextMonth = new Date(Date.UTC(y, m, 1));
    const target = `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const outsideDay = card().querySelector(`[data-cal-date="${target}"]`);
    expect(outsideDay, '下月同日格在初始网格外').not.toBeNull();

    viewport.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    outsideDay.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(page.draft.snapshot().dueDate).toBe(target);
    advance(3);
    expect(card().querySelector('[data-cal-part="month"]').textContent).toContain(String(nextMonth.getUTCMonth() + 1));
    expect(card().querySelector(`[data-cal-date="${target}"]`).getAttribute('aria-pressed')).toBe('true');
    expect(monthGrids().length).toBe(1);

    page.unmount();
    act(() => { engine.advance(1); });
    expect(document.querySelector('.cal-month-viewport')).toBeNull();
    expect(() => wheel(document.body, 120, 9000)).not.toThrow();
    expect(document.querySelector('.cal-month-viewport')).toBeNull();
  });

  test('减弱动态效果：翻月立即落位，无中间网格', () => {
    mount();
    click(pull('due'));
    advance(3);
    act(() => { engine.setReduceMotion(true); });
    wheel(gridHolder(), 120, 1000);
    advance(1 / 30);
    expect(monthGrids().length).toBe(1);
    // jsdom 会把 translate 规范化为 0px 0%，与原始写入 0 0.00% 同义
    expect(['0 0.00%', '0px 0%']).toContain(monthGrids()[0].style.translate);
  });
});
