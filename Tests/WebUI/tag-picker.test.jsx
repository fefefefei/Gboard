import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { simNow, client } from '../../WebUI/modules/environment.js';
import { createEventDraft } from '../../WebUI/modules/event-draft.js';
import { engine } from '../../WebUI/modules/motion.js';
import { connectNativeState, nativeCommand } from '../../WebUI/modules/native-state.js';
import { boardState, ui } from '../../WebUI/modules/state.js';
import { TagPicker } from '../../WebUI/src/components/TagPicker.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是标签轨公开交互面（标签球 aria-pressed/aria-label、轨道 data-tag-id）与
// event-draft 真源；写入走 preview 适配器真实 upsertTag/deleteTag/syncCalendar 命令链。
// 原生态应用经 connectNativeState 注入（生产装配入口），测试内为无视觉替身——
// 权威快照据此回写 boardState.store 并触发 ui.syncTagPicker，与生产事件链一致。

connectNativeState({
  boardWindow: {},
  perspectiveDock: { selectedKey: () => 'overview' },
  focusDeck: { remeasureTargets() {}, hasPendingExits: () => false },
  renderCurrentView() {},
  switchWindowView() {},
  updateTopBarUI() {},
  renderInspectorOnly() {},
  setTheme() {},
  setReducedMotion() {},
  stopHotkeyRecording() {}
});

// 编辑手势按 #boardWindow 矩形收拢浮层：jsdom 给最小容器即可
const boardWindow = document.createElement('div');
boardWindow.id = 'boardWindow';
document.body.appendChild(boardWindow);

const advance = seconds => act(() => { engine.advance(seconds); });
const flushWrites = async () => {
  await act(async () => {
    engine.advance(0.1);
    await new Promise(resolve => setImmediate(resolve));
  });
};

let page = null;
const mountPicker = ({ tagId = 'default' } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const draft = createEventDraft({ now: simNow, tagId });
  draft.change({ field: 'title', value: '标签用例' });
  const root = createRoot(container);
  act(() => {
    root.render(<TagPicker draft={draft} />);
    page = {
      container,
      draft,
      bridge: { dispose: () => act(() => root.unmount()) },
      unmount: () => {
        page.bridge.dispose();
        container.remove();
        page = null;
      }
    };
  });
  return page;
};

const zone = () => page.container.querySelector('[data-exp-tag-picker]');
const pill = id => zone().querySelector(`[data-tag-id="${id}"]`);
const addButton = () => zone().querySelector('#btnToggleTagCreate');
const click = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const confirmGesture = () => document.dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 9, clientX: 0, clientY: 0, bubbles: true, cancelable: true }));
const gestureDone = () => expect(document.querySelector('.tag-gesture')).toBeNull();

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
  ui.view = 'editor';
});

afterEach(async () => {
  if (page) page.unmount();
  await client.execute('resetPreview');
  boardState.store = client.snapshot();
  ui.view = 'overview';
  act(() => { engine.setReduceMotion(false); });
});

describe('Tag Picker 选择', () => {
  test('点击标签球切换草稿 Tag，选中态互斥', () => {
    mountPicker();
    expect(pill('default').getAttribute('aria-label')).toBe('默认 Tag');
    expect(pill('default').getAttribute('aria-pressed')).toBe('true');
    click(pill('health'));
    expect(page.draft.snapshot().tagId).toBe('health');
    expect(pill('health').getAttribute('aria-pressed')).toBe('true');
    expect(pill('default').getAttribute('aria-pressed')).toBe('false');
    click(pill('default'));
    expect(page.draft.snapshot().tagId).toBe('default');
  });

  test('草稿指向已不存在的 Tag：同步回迁默认 Tag', () => {
    mountPicker({ tagId: 'ghost' });
    expect(page.draft.snapshot().tagId).toBe('default');
    expect(pill('default').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Tag Picker 新建与编辑', () => {
  test('新建手势：确认即写入，成功后新球入轨并选中', async () => {
    mountPicker();
    const seeded = boardState.store.tags.map(tag => tag.id);
    click(addButton());
    advance(1);
    confirmGesture();
    advance(0.3);
    confirmGesture();
    await flushWrites();
    advance(1);
    gestureDone();
    const created = boardState.store.tags.find(tag => !seeded.includes(tag.id));
    expect(created).toBeTruthy();
    expect(created.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(page.draft.snapshot().tagId).toBe(created.id);
    expect(pill(created.id)).not.toBeNull();
    expect(pill(created.id).getAttribute('aria-pressed')).toBe('true');
  });

  test('默认 Tag 编辑手势：图标固定 circle，不进入图标网格相位', async () => {
    mountPicker({ tagId: 'default' });
    click(pill('default'));
    advance(1);
    confirmGesture();
    await flushWrites();
    advance(1);
    gestureDone();
    expect(boardState.store.tags.find(tag => tag.id === 'default').icon).toBe('circle');
    expect(page.draft.snapshot().tagId).toBe('default');
  });

  test('编辑既有 Tag：同一 id 幂等写入，标签数量不变', async () => {
    mountPicker({ tagId: 'health' });
    click(pill('health'));
    advance(1);
    confirmGesture();
    advance(0.3);
    confirmGesture();
    await flushWrites();
    advance(1);
    gestureDone();
    const health = boardState.store.tags.find(tag => tag.id === 'health');
    expect(health).toBeTruthy();
    expect(boardState.store.tags.length).toBe(4);
    expect(page.draft.snapshot().tagId).toBe('health');
  });
});

describe('Tag Picker 删除', () => {
  test('拖出轨道长按确认：Tag 删除且关联事件回迁默认 Tag', async () => {
    mountPicker();
    await act(async () => {
      await nativeCommand('saveEvent', { event: { id: 'ev-tag-rebind', title: '写作相关事项', tagId: 'writing' } });
    });
    expect(boardState.store.events.find(item => item.id === 'ev-tag-rebind').tagId).toBe('writing');

    pill('writing').dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10, bubbles: true, cancelable: true }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 200, clientY: 300, bubbles: true, cancelable: true }));
    advance(0.5);
    await flushWrites();
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true, cancelable: true }));
    advance(1);

    expect(boardState.store.tags.some(tag => tag.id === 'writing')).toBe(false);
    expect(boardState.store.events.find(item => item.id === 'ev-tag-rebind').tagId).toBe('default');
    expect(pill('writing')).toBeNull();
    expect(document.querySelector('.tag-drag-ghost')).toBeNull();
  });
});

describe('Tag Picker 卸载释放', () => {
  test('卸载后句柄回基线，同步登记撤销，迟到的写入不再驱动轨道', async () => {
    const baseline = engineCounts(engine);
    mountPicker();
    click(pill('health'));
    page.unmount();
    advance(0.2);
    expect(engineCounts(engine)).toEqual(baseline);
    expect(ui.syncTagPicker).toBeNull();
    await flushWrites();
    expect(engineCounts(engine)).toEqual(baseline);
  });
});

// —— 迁移自 stub-dom 套件 tag-picker-behavior.test.mjs 的公开交互覆盖 ——

describe('Tag Picker 手势取消与保护', () => {
  test('新建手势打开途中窗口失焦取消：不提交；随后重开确认恰一次写入', async () => {
    mountPicker();
    const seeded = boardState.store.tags.map(tag => tag.id);
    click(addButton());
    advance(0.06);
    expect(document.querySelector('.tag-gesture')).not.toBeNull();

    window.dispatchEvent(new Event('blur'));
    advance(1);
    gestureDone();
    await flushWrites();
    expect(boardState.store.tags.filter(tag => !seeded.includes(tag.id)).length).toBe(0);

    click(addButton());
    advance(1);
    confirmGesture();
    advance(0.3);
    confirmGesture();
    await flushWrites();
    advance(1);
    gestureDone();
    expect(boardState.store.tags.filter(tag => !seeded.includes(tag.id)).length).toBe(1);
  });

  test('拖拽未达阈值松手取消：不发起删除，拖拽球回位后移除', async () => {
    mountPicker();
    pill('writing').dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0, bubbles: true, cancelable: true }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 80, clientY: 60, bubbles: true, cancelable: true }));
    advance(0.2);
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true, cancelable: true }));
    await flushWrites();
    advance(4);
    expect(boardState.store.tags.some(tag => tag.id === 'writing')).toBe(true);
    expect(document.querySelector('.tag-drag-ghost')).toBeNull();
    expect(pill('writing')).not.toBeNull();
  });

  test('默认 Tag 拖拽删除受保护：武装环不推进，松手不发起删除', async () => {
    mountPicker();
    pill('default').dispatchEvent(new PointerEvent('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0, bubbles: true, cancelable: true }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 200, clientY: 300, bubbles: true, cancelable: true }));
    advance(2);
    // jsdom 矩形为零，移出即超出阈值：受保护的 Tag 不进入武装态
    const ghost = document.querySelector('.tag-drag-ghost');
    expect(ghost, '拖拽球在途').not.toBeNull();
    expect(ghost.classList.contains('armed'), '默认 Tag 的武装环不推进').toBe(false);
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true, cancelable: true }));
    await flushWrites();
    advance(4);
    expect(boardState.store.tags.some(tag => tag.id === 'default')).toBe(true);
    expect(pill('default')).not.toBeNull();
  });

  test('确认提交后立即卸载：写入仍执行恰一次，新 Tag 入库', async () => {
    mountPicker();
    const seeded = boardState.store.tags.map(tag => tag.id);
    click(addButton());
    advance(1);
    confirmGesture();
    advance(0.3);
    confirmGesture();
    page.unmount();
    await flushWrites();
    advance(1);
    const created = boardState.store.tags.filter(tag => !seeded.includes(tag.id));
    expect(created.length).toBe(1);
  });
});
