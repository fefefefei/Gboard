import { mountAlertSwitchSlot } from '../src/components/AlertSwitch.jsx';
import { mountBaseButtonSlot } from '../src/components/BaseButton.jsx';
import { mountBaseSelectionSlot } from '../src/components/BaseSelection.jsx';
import { mountTagPickerSlot } from '../src/components/TagPicker.jsx';
import { saveWrittenIn, startEditorSave } from './editor-save.js';
import { simNow } from './environment.js';
import { createEventDraft } from './event-draft.js';
import { escapeHtml, renderEventNote } from './event-note.js';
import { EVENT_TYPES } from './icons.js';
import { nativeCommand, reportNativeError } from './native-state.js';
import { perspectiveDock } from './perspective-dock.js';
import { boardState, ui } from './state.js';
import { getTag } from './tag.js';
import { viewDisposers } from './view-effects.js';

let onSwitchView;

function connectEventEditor({ switchWindowView }) {
  onSwitchView = switchWindowView;
}

function openUnifiedEditor({ ruleId, eventId } = {}) {
  if (ui.view !== 'editor' && ui.view !== 'settings') ui.prevView = ui.view;
  ui.focusedId = null;
  const rule = boardState.store.rules.find(item => item.id === ruleId);
  const event = boardState.store.events.find(item => item.id === eventId);
  ui.editorDraft = createEventDraft({ rule, event, tagId: getTag(rule?.tagId || event?.tagId).id, now: simNow });
  onSwitchView('editor');
}

function renderEditorView(container) {
  const draft = ui.editorDraft;
  if (!draft) return;
  const d = draft.snapshot();
  const isNew = !d.eventId && !d.ruleId;

  container.innerHTML = `
    <div class="subview-card" data-module="event-editor">
      <div class="subview-head">
        ${isNew ? '<span class="editor-type-slot"></span>' : `
          <span class="subview-title">${d.ruleId ? '编辑循环计划' : d.type === 'instance' ? '编辑当日事件' : '编辑事件'}</span>
        `}
        <span class="editor-save-slot"></span>
      </div>
      <form class="editor-stack" id="eventForm" novalidate>
        <div class="editor-block">
          <div class="editor-main">
            <div class="editor-title-glass"><input id="edTitle" aria-label="标题" value="${escapeHtml(d.title)}" required /></div>
            <div class="editor-note">
              <textarea class="field-textarea" id="edNote" aria-label="备注" ${d.note ? 'hidden' : ''}>${escapeHtml(d.note)}</textarea>
              <div class="field-textarea markdown-note" id="edNotePreview" role="button" tabindex="0" aria-label="编辑备注" ${d.note ? '' : 'hidden'}>${renderEventNote(d.note)}</div>
            </div>
            <p id="editorError" class="field-error" role="alert" hidden></p>
          </div>
          <div data-module="tag-picker" id="tagPickerRoot"></div>
        </div>
      </form>
      <span class="editor-foot-slot"></span>
    </div>
  `;

  const titleEl = container.querySelector('#edTitle');
  const noteEl = container.querySelector('#edNote');
  const notePreview = container.querySelector('#edNotePreview');
  const error = container.querySelector('#editorError');
  const editor = container.querySelector('[data-module="event-editor"]');
  const editorContent = [...editor.querySelectorAll(':scope > :is(.subview-head, .editor-stack)')];
  const scheduleControls = mountAlertSwitchSlot(container.querySelector('.editor-foot-slot'), {
    draft,
    clearError: () => clearError(),
    setPresentation(opacity, inert) {
      if (opacity === 1) editor.style.removeProperty('--editor-content-opacity');
      else editor.style.setProperty('--editor-content-opacity', String(opacity));
      editorContent.forEach(node => { node.inert = inert; });
    }
  });
  viewDisposers.push(scheduleControls.dispose);

  function clearError() {
    error.hidden = true;
    container.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid');
  }

  function setSaveBusy(busy) {
    saveBridge.setEnabled(!busy);
    saveBridge.setBusy(busy);
  }

  function showSaveError(message) {
    ui.lastAction = `error:${message}`;
    if (!error.isConnected) return reportNativeError(new Error(message));
    error.textContent = message;
    error.hidden = false;
  }

  // 保存经写入契约（save-commit）：失败/结果未知时保留草稿与操作身份，可去重重试。
  // 编辑的记录本就存在，unknown 核对按本次写入的字段比对权威快照；新建仍只要求记录出现
  // （原生命令会补齐 kind/status 等派生字段）。
  function saveEditor(prepared) {
    clearError();
    const saved = prepared.command === 'saveRule' ? prepared.payload.rule : prepared.payload.event;
    startEditorSave({
      draft,
      prepared,
      send: () => nativeCommand(prepared.command, prepared.payload),
      verify: async () => {
        const state = await nativeCommand('syncCalendar');
        const records = prepared.command === 'saveRule' ? state.rules : state.events;
        return isNew ? records.some(record => record.id === saved.id) : saveWrittenIn(records, saved);
      },
      editorOpen: () => ui.editorDraft === draft,
      onNavigate: target => {
        ui.activeCol = 'pending';
        ui.editorDraft = null;
        if (target === 'overdue') onSwitchView(target);
        else perspectiveDock.selectKey(target);
      },
      onError: showSaveError,
      onBusyChange: setSaveBusy
    });
  }

  function editNote() {
    notePreview.hidden = true;
    noteEl.hidden = false;
    noteEl.focus();
  }
  notePreview.addEventListener('click', e => { if (!e.target.closest('a')) editNote(); });
  notePreview.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      editNote();
    }
  });
  noteEl.addEventListener('blur', () => {
    if (!noteEl.value.trim()) return;
    notePreview.innerHTML = renderEventNote(noteEl.value);
    notePreview.hidden = false;
    noteEl.hidden = true;
  });

  [[titleEl, 'title'], [noteEl, 'note']].forEach(([input, key]) => input.addEventListener('input', () => {
    draft.change({ field: key, value: input.value });
    clearError();
  }));

  if (isNew) {
    const typeBridge = mountBaseSelectionSlot(container.querySelector('.editor-type-slot'), {
      kind: 'switch',
      label: '循环计划',
      options: Object.entries(EVENT_TYPES).map(([key, { label, icon }]) => ({ key, label, icon })),
      value: draft.snapshot().type,
      onSelect: next => {
        draft.change({ field: 'type', value: next });
        scheduleControls.syncMode();
        clearError();
      }
    });
    viewDisposers.push(typeBridge.dispose);
  }

  const saveBridge = mountBaseButtonSlot(container.querySelector('.editor-save-slot'), {
    id: 'btnEditorSave',
    label: '保存',
    size: 'md',
    variant: 'primary',
    type: 'submit',
    form: 'eventForm'
  });
  viewDisposers.push(saveBridge.dispose);

  container.querySelector('#eventForm').addEventListener('submit', e => {
    e.preventDefault();
    const prepared = draft.prepareSave();
    if (prepared.error) {
      const invalid = prepared.error;
      const field = invalid.field === 'title' ? titleEl : scheduleControls.reveal(invalid.field);
      error.textContent = invalid.message;
      error.hidden = false;
      field?.setAttribute('aria-invalid', 'true');
      field?.focus();
      return;
    }
    saveEditor(prepared);
  });

  viewDisposers.push(mountTagPickerSlot(container.querySelector('#tagPickerRoot'), draft).dispose);
}

export { connectEventEditor, openUnifiedEditor, renderEditorView };
