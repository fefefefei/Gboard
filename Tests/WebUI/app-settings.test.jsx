import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { engine } from '../../WebUI/modules/motion.js';
import { AppSettings } from '../../WebUI/src/components/AppSettings.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

// Seam 是 App Settings 切片的公开 props 与渲染出的设置面板 DOM：偏好分段复用生产
// Base Selection，快捷键录制沿用命令式投影。经预览适配器真源往返验证保存值。

const DISPLAY_GROUPS = [
  { key: 'displayAnchor', label: '显示位置', options: [{ key: '常驻显示器', label: '常驻显示器' }, { key: '当前光标屏', label: '当前光标屏' }] },
  { key: 'theme', label: '外观', options: [{ key: 'system', label: '跟随系统' }, { key: 'dark', label: '深色' }, { key: 'light', label: '浅色' }] }
];
const SYSTEM_GROUPS = [
  { key: 'archivePurgeDays', label: '归档自动清理', options: [{ key: 0, label: '手动' }, { key: 14, label: '14 天' }, { key: 30, label: '30 天' }] },
  { key: 'launchAtLogin', label: '开机自启', options: [{ key: false, label: '关' }, { key: true, label: '开' }] }
];

let page = null;
const mount = ({ hotkey = '⌃⌥Space', prefs, onPrefChange, stopRecording } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const changes = [];
  const render = props => act(() => {
    root.render(
      <AppSettings
        hotkey={props.hotkey ?? hotkey}
        permissionLabel="已授权"
        dataDirectory="~/Library/Application Support/Gboard"
        prefs={props.prefs ?? prefs}
        displayGroups={DISPLAY_GROUPS}
        systemGroups={SYSTEM_GROUPS}
        onPrefChange={(key, value) => {
          changes.push({ key, value });
          onPrefChange?.(key, value);
        }}
        onResetFrame={() => changes.push({ key: 'resetFrame' })}
        onExitPreview={() => changes.push({ key: 'exitPreview' })}
        stopRecording={props.stopRecording ?? stopRecording}
      />);
  });
  render({ hotkey, prefs, stopRecording });
  page = { container, changes, render, unmount: () => { act(() => { root.unmount(); }); container.remove(); page = null; } };
  return page;
};

const groupOf = (container, label) => container.querySelector(`[data-exp-selection=""][aria-label="${label}"]`);
const pillsOf = (container, label) => [...groupOf(container, label).querySelectorAll('.seg-pill')];
const fireClick = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const pressedOf = pills => pills.map(pill => pill.getAttribute('aria-pressed'));

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(() => {
  if (page) page.unmount();
});

describe('App Settings 切片', () => {
  test('渲染设置面板骨架：分区行、快捷键读数与数据目录路径', () => {
    mount({ prefs: { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false } });
    expect(page.container.querySelector('[data-module="app-settings"]')).toBeTruthy();
    expect(page.container.querySelector('#recordHotkey').textContent).toBe('⌃⌥Space');
    expect(page.container.querySelector('[data-scroll="settings"]')).toBeTruthy();
    expect(page.container.querySelectorAll('[data-exp-selection=""][role="group"]').length).toBe(4);
    expect(page.container.querySelector('#dataFolderPath').hidden).toBe(true);
  });

  test('偏好选择：点击立即回显并上抛键值，重复点击同项不重复上抛', () => {
    mount({ prefs: { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false } });
    fireClick(pillsOf(page.container, '外观')[2]);
    expect(page.changes).toEqual([{ key: 'theme', value: 'light' }]);
    expect(pressedOf(pillsOf(page.container, '外观'))).toEqual(['false', 'false', 'true']);
    const same = pillsOf(page.container, '外观')[2];
    fireClick(same);
    fireClick(same);
    expect(page.changes.length).toBe(1, '重复选择已选中项为幂等无操作');
  });

  test('保存值往返：真源更新后重挂（重新打开）仍反映保存值', () => {
    const saved = { displayAnchor: '当前光标屏', theme: 'dark', archivePurgeDays: 14, launchAtLogin: true };
    mount({ prefs: saved });
    expect(pressedOf(pillsOf(page.container, '显示位置'))).toEqual(['false', 'true']);
    expect(pressedOf(pillsOf(page.container, '归档自动清理'))).toEqual(['false', 'true', 'false']);
    expect(pressedOf(pillsOf(page.container, '开机自启'))).toEqual(['false', 'true']);
    page.unmount();
    mount({ prefs: saved });
    expect(pressedOf(pillsOf(page.container, '显示位置'))).toEqual(['false', 'true']);
  });

  test('快捷键录制：点击进入录制态，失焦停止并恢复读数', () => {
    let stopped = 0;
    mount({
      prefs: { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false },
      stopRecording: () => {
        stopped += 1;
        const el = page.container.querySelector('#recordHotkey');
        el.classList.remove('key-recording');
        el.setAttribute('aria-pressed', 'false');
        el.textContent = '⌃⌥Space';
      }
    });
    const el = page.container.querySelector('#recordHotkey');
    fireClick(el);
    expect(el.classList.contains('key-recording')).toBe(true);
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(el.textContent).toBe('录制中…');
    el.dispatchEvent(new FocusEvent('blur'));
    expect(stopped).toBe(1);
    expect(el.classList.contains('key-recording')).toBe(false);
    expect(el.getAttribute('aria-pressed')).toBe('false');
    expect(el.textContent).toBe('⌃⌥Space');
  });

  test('预览键位捕获：录制中按键经传输层上抛捕获后调用停止回调', async () => {
    let stopped = 0;
    mount({
      prefs: { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false },
      stopRecording: () => { stopped += 1; }
    });
    const el = page.container.querySelector('#recordHotkey');
    fireClick(el);
    await act(async () => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(stopped).toBe(1, '捕获上抛完成后停止录制（生产投影经 stopHotkeyRecording 直写按钮 DOM）');
  });

  test('数据目录切换（预览环境）：点击展开路径并更新 aria-expanded', () => {
    mount({ prefs: { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false } });
    const folder = page.container.querySelector('#showDataFolder');
    fireClick(folder);
    const path = page.container.querySelector('#dataFolderPath');
    expect(path.hidden).toBe(false);
    expect(folder.getAttribute('aria-expanded')).toBe('true');
    fireClick(folder);
    expect(path.hidden).toBe(true);
    expect(folder.getAttribute('aria-expanded')).toBe('false');
  });

  test('减弱动态效果：偏好选择立即落位（弹性收口由 Base Selection 契约覆盖）', () => {
    act(() => { engine.setReduceMotion(true); });
    try {
      mount({ prefs: { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false } });
      fireClick(pillsOf(page.container, '开机自启')[1]);
      expect(page.changes).toEqual([{ key: 'launchAtLogin', value: true }]);
      expect(pressedOf(pillsOf(page.container, '开机自启'))).toEqual(['false', 'true']);
    } finally {
      act(() => { engine.setReduceMotion(false); });
    }
  });

  test('卸载释放句柄：弹性分段句柄计数回到基线', () => {
    const baseline = engineCounts(engine);
    mount({ prefs: { displayAnchor: '常驻显示器', theme: 'dark', archivePurgeDays: 30, launchAtLogin: false } });
    fireClick(pillsOf(page.container, '外观')[1]);
    page.unmount();
    act(() => { engine.advance(0.2); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
