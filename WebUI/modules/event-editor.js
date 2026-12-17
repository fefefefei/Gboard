import { createElement } from 'react';
import { mountViewSlot } from '../src/components/viewSlot.js';
import { EventEditor } from '../src/components/EventEditor.jsx';
import { saveWrittenIn, startEditorSave } from './editor-save.js';
import { simNow } from './environment.js';
import { createEventDraft } from './event-draft.js';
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

  // 保存经写入契约（save-commit）：失败/结果未知时保留草稿与操作身份，可去重重试。
  // 编辑的记录本就存在，unknown 核对按本次写入的字段比对权威快照；新建仍只要求记录出现
  // （原生命令会补齐 kind/status 等派生字段）。
  function saveEditor(prepared, controls) {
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
      onError: message => {
        ui.lastAction = `error:${message}`;
        if (!controls.isConnected()) return reportNativeError(new Error(message));
        controls.showError(message);
      },
      onBusyChange: controls.setBusy
    });
  }

  // 迁移期挂载桥（#119 收口）：Event Editor 已由 React 身份承载；flushSync 保证
  // renderEditorView 返回即完成生产组件挂载。保存与写入契约仍留在本模块。
  const viewSlot = mountViewSlot(container, createElement(EventEditor, {
    draft,
    onSave: (prepared, controls) => saveEditor(prepared, controls)
  }));
  viewDisposers.push(viewSlot.dispose);
}

export { connectEventEditor, openUnifiedEditor, renderEditorView };
