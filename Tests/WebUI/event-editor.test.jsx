import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { client, simNow } from '../../WebUI/modules/environment.js';
import { createEventDraft } from '../../WebUI/modules/event-draft.js';
import { editorViewProps } from '../../WebUI/modules/event-editor.js';
import { engine } from '../../WebUI/modules/motion.js';
import { mountPerspectiveDock, perspectiveDock } from '../../WebUI/modules/perspective-dock.js';
import { boardState, ui, viewState } from '../../WebUI/modules/state.js';
import { disposeViewEffects } from '../../WebUI/modules/view-effects.js';
import { EventEditor } from '../../WebUI/src/components/EventEditor.jsx';
import { engineCounts } from '../../WebUI/src/dev-preview/hostScenes.js';

let page = null;
const mount = ({ draft = createEventDraft({ now: simNow }), onSave = () => {} } = {}) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<EventEditor draft={draft} onSave={onSave} />); });
  page = {
    container,
    draft,
    unmount: () => {
      act(() => { root.unmount(); });
      container.remove();
      page = null;
    }
  };
  return page;
};

const click = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

beforeEach(() => {
  act(() => { engine.setDebugClock({ paused: true, timeScale: 1 }); });
});

afterEach(async () => {
  if (page) page.unmount();
  act(() => { disposeViewEffects(); });
  await client.execute('resetPreview');
  boardState.store = client.snapshot();
  perspectiveDock?.dispose();
  act(() => { engine.setReduceMotion(false); });
});

describe('Event Editor 切片', () => {
  test('新建事件渲染统一编辑器骨架并复用已迁移的生产组件', () => {
    mount();
    expect(page.container.querySelector('[data-module="event-editor"]')).toBeTruthy();
    expect(page.container.querySelector('.editor-type-slot [role="switch"]')?.getAttribute('aria-label')).toBe('循环计划');
    expect(page.container.querySelector('#btnEditorSave')?.getAttribute('aria-label')).toBe('保存');
    expect(page.container.querySelector('[data-module="tag-picker"]')).toBeTruthy();
    expect(page.container.querySelector('[data-module="alert-switch"]')).toBeTruthy();
    expect(page.container.querySelector('#edTitle').value).toBe('');
    expect(page.container.querySelector('#edNote').hidden).toBe(false);
  });

  test('新建事件切换一次性事件与循环计划：草稿与底栏模式同步换向', () => {
    mount();
    const type = page.container.querySelector('.editor-type-slot [role="switch"]');
    click(type);
    expect(page.draft.snapshot().type).toBe('rule');
    expect(type.getAttribute('aria-checked')).toBe('true');
    act(() => { engine.advance(2); });
    expect(page.container.querySelector('[data-schedule-mode="once"]').inert).toBe(true);
    expect(page.container.querySelector('[data-schedule-mode="recurring"]').inert).toBe(false);
    click(type);
    expect(page.draft.snapshot().type).toBe('once');
    expect(type.getAttribute('aria-checked')).toBe('false');
  });

  test('标签与 Markdown 备注：选择生产 Tag、失焦展示备注、点击正文重新编辑', () => {
    mount();
    const health = page.container.querySelector('[data-module="tag-picker"] [data-tag-id="health"]');
    click(health);
    expect(page.draft.snapshot().tagId).toBe('health');

    const note = page.container.querySelector('#edNote');
    const preview = page.container.querySelector('#edNotePreview');
    note.value = '**重点**';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    note.focus();
    note.blur();
    expect(page.draft.snapshot().note).toBe('**重点**');
    expect(note.hidden).toBe(true);
    expect(preview.hidden).toBe(false);
    expect(preview.textContent).toContain('**重点**');

    click(preview);
    expect(preview.hidden).toBe(true);
    expect(note.hidden).toBe(false);
    expect(document.activeElement).toBe(note);
  });

  test('必填校验与保存失败恢复：空白标题不提交，失败后保留输入并恢复可重试', () => {
    let submitted = null;
    let controls = null;
    mount({
      onSave: (prepared, nextControls) => {
        submitted = prepared;
        controls = nextControls;
      }
    });
    const form = page.container.querySelector('#eventForm');
    const title = page.container.querySelector('#edTitle');
    const error = page.container.querySelector('#editorError');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(submitted).toBe(null);
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('请输入标题');
    expect(title.getAttribute('aria-invalid')).toBe('true');

    title.value = '保留这份草稿';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    expect(error.hidden).toBe(true);
    expect(title.hasAttribute('aria-invalid')).toBe(false);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(submitted.command).toBe('saveEvent');
    expect(submitted.payload.event.title).toBe('保留这份草稿');
    expect(controls).toBeTruthy();

    act(() => { controls.setBusy(true); });
    const save = page.container.querySelector('#btnEditorSave');
    expect(save.disabled).toBe(true);
    expect(save.getAttribute('aria-busy')).toBe('true');
    controls.showError('保存失败');
    expect(error.textContent).toBe('保存失败');
    expect(error.hidden).toBe(false);
    expect(title.value).toBe('保留这份草稿');
    act(() => { controls.setBusy(false); });
    expect(save.disabled).toBe(false);
  });

  test('真实写入链往返：新建事件进入权威快照，再按保存结果重开可继续编辑同一身份', async () => {
    await act(async () => {
      await client.execute('resetPreview');
      boardState.store = client.snapshot();
    });
    document.documentElement.style.setProperty('--perspective-size', '16px');
    const dock = document.createElement('div');
    dock.innerHTML = `
      <div id="viewDock"><div id="viewDockBg"></div><div id="viewDockMask"><div id="viewDockTrack">
        <div id="viewBaseIcons"></div><div id="viewInd"></div><div id="viewTopIcons"></div>
      </div></div></div>`;
    document.body.appendChild(dock);
    mountPerspectiveDock({ switchWindowView() {} });
    const container = document.createElement('div');
    document.body.appendChild(container);
    viewState.activePane = container;
    ui.view = 'editor';
    ui.editorDraft = createEventDraft({ now: simNow });
    let editorRoot = createRoot(container);
    const renderDraft = () => {
      const props = editorViewProps();
      act(() => { editorRoot.render(<EventEditor {...props} />); });
    };
    renderDraft();

    const persist = async () => {
      page.container.querySelector('#eventForm')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await act(async () => {
        await new Promise(resolve => setImmediate(resolve));
      });
      await act(async () => {
        await new Promise(resolve => setImmediate(resolve));
      });
    };
    page = {
      container,
      draft: ui.editorDraft,
      unmount: () => {
        act(() => { editorRoot.unmount(); disposeViewEffects(); });
        container.remove();
        dock.remove();
        page = null;
      }
    };

    const title = container.querySelector('#edTitle');
    title.value = '新建往返';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    const note = container.querySelector('#edNote');
    note.value = '保存备注';
    note.dispatchEvent(new Event('input', { bubbles: true }));
    click(container.querySelector('[data-module="tag-picker"] [data-tag-id="health"]'));
    await persist();
    const saved = client.snapshot().events.find(event => event.title === '新建往返');
    expect(saved?.tagId).toBe('health');
    expect(saved?.note).toBe('保存备注');
    expect(ui.editorDraft).toBe(null, '提交成功后才结束编辑');

    act(() => { disposeViewEffects(); });
    act(() => { editorRoot.unmount(); });
    ui.view = 'editor';
    ui.editorDraft = createEventDraft({ event: saved, now: simNow });
    editorRoot = createRoot(container);
    renderDraft();
    const editTitle = container.querySelector('#edTitle');
    expect(editTitle.value).toBe('新建往返');
    expect(container.querySelector('.subview-title')?.textContent).toBe('编辑事件');
    editTitle.value = '编辑往返';
    editTitle.dispatchEvent(new Event('input', { bubbles: true }));
    await persist();
    const authority = client.snapshot().events;
    expect(authority.find(event => event.id === saved.id)?.title).toBe('编辑往返');
    expect(authority.filter(event => event.title === '新建往返')).toHaveLength(0, '编辑保持原记录身份，不新增副本');
  });

  test('卸载释放句柄：组合的生产控件全部回到引擎基线', () => {
    const baseline = engineCounts(engine);
    mount();
    click(page.container.querySelector('[data-schedule-card="due"]'));
    act(() => { engine.advance(0.2); });
    page.unmount();
    act(() => { engine.advance(0.3); });
    expect(engineCounts(engine)).toEqual(baseline);
  });
});
