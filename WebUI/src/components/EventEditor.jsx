import { useImperativeHandle, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EVENT_TYPES } from '../../modules/icons.js';
import { renderEventNote } from '../../modules/event-note.js';
import { AlertSwitch } from './AlertSwitch.jsx';
import { BaseButton } from './BaseButton.jsx';
import { BaseSelection } from './BaseSelection.jsx';
import { TagPicker } from './TagPicker.jsx';
import styles from './EventEditor.module.css';

const eventTypeOptions = Object.entries(EVENT_TYPES).map(([key, { label, icon }]) => ({ key, label, icon }));

// 保存按钮是生产 Base Button 切片；局部 busy 只重渲染按钮自身，
// 不触碰由 Tag Picker / Alert Switch 命令式编排的相邻 DOM。
function SaveControl({ form, ref }) {
  const [busy, setBusy] = useState(false);
  useImperativeHandle(ref, () => ({
    setBusy(next) { flushSync(() => setBusy(Boolean(next))); }
  }), []);
  return (
    <BaseButton
      id="btnEditorSave"
      label="保存"
      size="md"
      variant="primary"
      type="submit"
      form={form}
      busy={busy}
      disabled={busy}
      onActivate={() => {}}
    />
  );
}

// Event Editor 切片：标题、Markdown 备注、类型切换、保存入口与底栏槽位由 React 承载；
// 标签与排期复用生产切片（Tag Picker / Alert Switch）。写入契约仍由祖先 event-editor.js 编排，组件只
// 通过 setBusy/showError 接收提交状态。命令式子组件由稳定父节点承载，提交态变化不会
// 重渲染或重建 Tag Picker / Alert Switch。
function EventEditor({ draft, onSave }) {
  const d = draft.snapshot();
  const isNew = !d.eventId && !d.ruleId;
  const rootRef = useRef(null);
  const titleRef = useRef(null);
  const noteRef = useRef(null);
  const notePreviewRef = useRef(null);
  const errorRef = useRef(null);
  const headerRef = useRef(null);
  const formRef = useRef(null);
  const alertControlsRef = useRef(null);
  const saveControlRef = useRef(null);

  const clearError = () => {
    if (!errorRef.current) return;
    errorRef.current.hidden = true;
    rootRef.current?.querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
  };

  const showError = message => {
    if (!errorRef.current) return;
    errorRef.current.textContent = message;
    errorRef.current.hidden = false;
  };

  const setPresentation = (opacity, inert) => {
    const editor = rootRef.current;
    if (!editor) return;
    if (opacity === 1) editor.style.removeProperty('--editor-content-opacity');
    else editor.style.setProperty('--editor-content-opacity', String(opacity));
    if (headerRef.current) headerRef.current.inert = inert;
    if (formRef.current) formRef.current.inert = inert;
  };

  const editNote = () => {
    const preview = notePreviewRef.current;
    const input = noteRef.current;
    if (!preview || !input) return;
    preview.hidden = true;
    input.hidden = false;
    input.focus();
  };

  const validateAndSave = event => {
    event.preventDefault();
    const prepared = draft.prepareSave();
    if (prepared.error) {
      const invalid = prepared.error;
      showError(invalid.message);
      const field = invalid.field === 'title'
        ? titleRef.current
        : alertControlsRef.current?.reveal(invalid.field);
      field?.setAttribute('aria-invalid', 'true');
      field?.focus();
      return;
    }
    clearError();
    onSave?.(prepared, {
      setBusy: next => saveControlRef.current?.setBusy(next),
      showError,
      isConnected: () => Boolean(rootRef.current?.isConnected)
    });
  };

  return (
    <div className={`${styles.editor} subview-card`} data-module="event-editor" ref={rootRef}>
      <div className="subview-head" ref={headerRef}>
        {isNew ? (
          <span className="editor-type-slot">
            <BaseSelection
              kind="switch"
              label="循环计划"
              options={eventTypeOptions}
              value={d.type}
              onSelect={next => {
                draft.change({ field: 'type', value: next });
                alertControlsRef.current?.syncMode();
                clearError();
              }}
            />
          </span>
        ) : (
          <span className="subview-title" data-view-title="">{d.ruleId ? '编辑循环计划' : d.type === 'instance' ? '编辑当日事件' : '编辑事件'}</span>
        )}
        <span className="editor-save-slot">
          <SaveControl form="eventForm" ref={saveControlRef} />
        </span>
      </div>

      <form className="editor-stack" id="eventForm" noValidate ref={formRef} onSubmit={validateAndSave}>
        <div className="editor-block">
          <div className="editor-main">
            <div className="editor-title-glass">
              <input
                id="edTitle"
                aria-label="标题"
                ref={titleRef}
                defaultValue={d.title}
                required
                onInput={event => {
                  draft.change({ field: 'title', value: event.currentTarget.value });
                  clearError();
                }}
              />
            </div>
            <div className="editor-note">
              <textarea
                className="field-textarea"
                id="edNote"
                aria-label="备注"
                ref={noteRef}
                defaultValue={d.note}
                hidden={Boolean(d.note)}
                onInput={event => {
                  draft.change({ field: 'note', value: event.currentTarget.value });
                  clearError();
                }}
                onBlur={event => {
                  if (!event.currentTarget.value.trim()) return;
                  if (notePreviewRef.current) {
                    notePreviewRef.current.innerHTML = renderEventNote(event.currentTarget.value);
                    notePreviewRef.current.hidden = false;
                  }
                  event.currentTarget.hidden = true;
                }}
              />
              {/* biome-ignore lint/a11y/useSemanticElements: renders block markdown with clickable links inside preview */}
              <div
                className="field-textarea markdown-note"
                id="edNotePreview"
                role="button"
                tabIndex={0}
                aria-label="编辑备注"
                ref={notePreviewRef}
                hidden={!d.note}
                onClick={event => { if (!event.target.closest('a')) editNote(); }}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    editNote();
                  }
                }}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: 备注经生产 event-note Markdown 渲染器净化，与旧模板同源
                dangerouslySetInnerHTML={{ __html: renderEventNote(d.note) }}
              />
            </div>
            <p id="editorError" className="field-error" role="alert" hidden ref={errorRef} />
          </div>
          <TagPicker draft={draft} />
        </div>
      </form>

      <AlertSwitch
        draft={draft}
        clearError={clearError}
        setPresentation={setPresentation}
        controlsRef={alertControlsRef}
      />
    </div>
  );
}

export { EventEditor };
