import { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { BaseSelection } from './BaseSelection.jsx';
import { client } from '../../modules/environment.js';
import { renderInspectorOnly } from '../../modules/inspector.js';
import { ICONS } from '../../modules/icons.js';
import { nativeCommand, reportNativeError } from '../../modules/native-state.js';
import { nativeState } from '../../modules/state.js';
import { bindScrollEdgeFade, syncTransient } from '../../modules/view-effects.js';
import './AppSettings.module.css';

const recorderCapture = event => {
  const modifiers = [event.ctrlKey && '⌃', event.altKey && '⌥', event.shiftKey && '⇧', event.metaKey && '⌘'].filter(Boolean).join('');
  return [modifiers, event.code === 'Space' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key].filter(Boolean).join(' ');
};

// App Settings 切片：设置骨架由 React 承载，偏好分段直接复用生产 Base Selection，
// 快捷键录制沿用生产 stopRecording 的命令式投影（外部 hotkeyCaptureDidCancel 事件也
// 直写该按钮 DOM，录制态不进 React 状态），按钮点击语义与旧模板逐条对应。
function AppSettings({
  hotkey,
  permissionLabel,
  dataDirectory,
  prefs,
  displayGroups,
  systemGroups,
  onPrefChange,
  onResetFrame,
  onExitPreview,
  stopRecording
}) {
  const stackRef = useRef(null);
  const recorderRef = useRef(null);
  const folderRef = useRef(null);
  const pathRef = useRef(null);
  const latest = useRef({});
  latest.current = { stopRecording, nativeWindow: client.capabilities.nativeWindow };

  useEffect(() => {
    bindScrollEdgeFade(stackRef.current);
    const recorder = recorderRef.current;
    const beginRecording = () => {
      recorder.classList.add('key-recording');
      recorder.setAttribute('aria-pressed', 'true');
      recorder.textContent = '录制中…';
      syncTransient(() => latest.current.stopRecording?.(), true);
      if (latest.current.nativeWindow) nativeCommand('startHotkeyCapture').catch(reportNativeError);
    };
    const stopRecording = () => latest.current.stopRecording?.();
    const onRecorderClick = () => {
      if (recorder.classList.contains('key-recording')) stopRecording();
      else beginRecording();
    };
    const onRecorderKeyDown = event => {
      if (latest.current.nativeWindow) return;
      if (!recorder.classList.contains('key-recording')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta', 'Dead', 'Process'].includes(event.key)) return;
      nativeCommand('capturePreviewHotkey', { hotkey: recorderCapture(event) })
        .then(() => { stopRecording(); renderInspectorOnly(); })
        .catch(reportNativeError);
    };
    recorder.addEventListener('click', onRecorderClick);
    recorder.addEventListener('blur', stopRecording);
    recorder.addEventListener('keydown', onRecorderKeyDown);
    return () => {
      recorder.removeEventListener('click', onRecorderClick);
      recorder.removeEventListener('blur', stopRecording);
      recorder.removeEventListener('keydown', onRecorderKeyDown);
    };
  }, []);

  const toggleDataFolder = () => {
    if (client.capabilities.nativeWindow) {
      nativeCommand('revealDataDirectory').catch(reportNativeError);
      return;
    }
    const path = pathRef.current;
    path.hidden = !path.hidden;
    folderRef.current.setAttribute('aria-expanded', String(!path.hidden));
  };

  const openNotificationSettings = () => {
    if (!client.capabilities.nativeWindow) return;
    const command = nativeState.notificationPermission === 'notDetermined' ? 'requestNotificationPermission' : 'openNotificationSettings';
    nativeCommand(command).catch(reportNativeError);
  };

  const segment = group => (
    <BaseSelection
      kind="group"
      label={group.label}
      options={group.options}
      value={prefs[group.key]}
      onSelect={key => onPrefChange(group.key, key)}
    />
  );

  return (
    <div className="subview-card" data-module="app-settings">
      <div className="settings-stack" data-scroll="settings" ref={stackRef}>
        <div className="settings-panel">
          <span className="settings-sec-title">外观与窗口</span>
          <div className="setting-kv"><span>全局快捷键</span>
            <button
              type="button"
              className="seg-pill on tabular"
              id="recordHotkey"
              aria-label="录制全局快捷键"
              aria-pressed="false"
              ref={recorderRef}
            >{hotkey}</button>
          </div>
          {displayGroups.map(group => (
            <div className="setting-kv" key={group.key}><span>{group.label}</span>{segment(group)}</div>
          ))}
          <div className="setting-kv"><span>重置位置与尺寸</span>
            <button type="button" className="sym-btn sm" id="resetBoardFrame" aria-label="重置位置与尺寸" onClick={onResetFrame}>
              {/* biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入 */}
              <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS.reset }} />
            </button>
          </div>
        </div>
        <div className="settings-panel">
          <span className="settings-sec-title">系统与数据</span>
          <div className="setting-kv"><span>通知权限</span>
            <button type="button" className="seg-pill setting-value" id="openNotificationSettings" aria-label="通知权限" onClick={openNotificationSettings}>{permissionLabel}</button>
          </div>
          {systemGroups.map(group => (
            <div className="setting-kv" key={group.key}><span>{group.label}</span>{segment(group)}</div>
          ))}
          <div className="setting-kv"><span>应用数据目录</span>
            <button type="button" className="sym-btn sm" id="showDataFolder" aria-label="打开应用数据目录" aria-expanded="false" ref={folderRef} onClick={toggleDataFolder}>
              {/* biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入 */}
              <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS.folder }} />
            </button>
          </div>
          <div className="setting-path setting-value" id="dataFolderPath" hidden ref={pathRef}>{dataDirectory}</div>
        </div>
        <div className="settings-panel settings-exit">
          <div className="setting-kv"><span>退出应用</span>
            <button type="button" className="sym-btn sm danger" id="exitPreview" aria-label="退出应用" onClick={onExitPreview}>
              {/* biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入 */}
              <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS.power }} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根；flushSync 保证模板之后的
// 场景查询与 syncNativeSettings 直写看到已提交 DOM。结构化替身宿主（直测）没有 React
// 渲染面：非真实元素返回无操作桥，与 Tag 槽位守卫同类。
function mountAppSettingsViewSlot(container, initialProps = {}) {
  if (!container || container.nodeType !== 1) return { render() {}, dispose() {} };
  let root = null;
  let props = initialProps;
  const render = next => {
    if (next) props = next;
    root ??= createRoot(container);
    flushSync(() => { root.render(<AppSettings {...props} />); });
  };
  render();
  return {
    render,
    dispose() {
      root?.unmount();
      root = null;
      container.textContent = '';
    }
  };
}

export { AppSettings, mountAppSettingsViewSlot };
