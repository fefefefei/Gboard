import { ICONS } from '../../modules/icons.js';
import { BaseButton } from './BaseButton.jsx';
import { OverdueTrigger } from './OverdueTrigger.jsx';
import { PerspectiveDock } from './PerspectiveDock.jsx';
import styles from './DesktopBoard.module.css';

const iconHtml = html => (
  // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与旧模板同源注入
  <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
);

// Desktop Board 外壳与顶栏工具直接由 React 组合，视角层只管理面板的运动与替换。
function DesktopBoard({ switchWindowView, activeView, overdue, onOverdue, onNew, onSettings, embedded = false }) {
  const content = (
    <>
      <header className="window-topbar">
        <div className="topbar-left">
          <PerspectiveDock switchWindowView={switchWindowView} />
          <OverdueTrigger {...overdue} onClick={onOverdue} />
        </div>
        <div className="window-grip" id="windowGrip" />
        <div className="topbar-right">
          <BaseButton
            className={`sym-btn${activeView === 'editor' ? ' active-tool' : ''}`}
            id="btnToolNew"
            label="新建事件"
            pressed={activeView === 'editor'}
            icon={iconHtml(ICONS.plus)}
            onActivate={onNew}
          />
          <BaseButton
            className={`sym-btn${activeView === 'settings' ? ' active-tool' : ''}`}
            id="btnToolSettings"
            label="设置"
            pressed={activeView === 'settings'}
            icon={iconHtml(ICONS.settings)}
            onActivate={onSettings}
          />
        </div>
      </header>

      <div id="windowViewport" className="window-viewport" />
      <span className="window-resize" data-x="1" />
      <span className="window-resize" data-x="-1" />
      <span className="window-resize" data-y="1" />
      <span className="window-resize" data-y="-1" />
      <span className="window-resize" data-x="1" data-y="1" />
      <span className="window-resize" data-x="-1" data-y="-1" />
      <span className="window-resize" data-x="1" data-y="-1" />
      <span className="window-resize" data-x="-1" data-y="1" />
    </>
  );
  if (embedded) return content;
  return (
    <section id="boardWindow" className={`${styles.board} board-window`} data-module="desktop-board" aria-label="Desktop Board">
      {content}
    </section>
  );
}

export { DesktopBoard };
