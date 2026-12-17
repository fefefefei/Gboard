import { useImperativeHandle, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ICONS } from '../../modules/icons.js';
import { BaseButton } from './BaseButton.jsx';
import { OverdueTrigger } from './OverdueTrigger.jsx';
import { PerspectiveDock } from './PerspectiveDock.jsx';
import './DesktopBoard.module.css';

const iconHtml = html => (
  // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与旧模板同源注入
  <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
);

// 逾期状态是外壳内唯一随同步变化的投影；隔离成子组件，避免状态更新重渲染
// 承载命令式视角层的 windowViewport。
function BoardOverdueTrigger({ ref }) {
  const [state, setState] = useState({ count: 0, active: false, visible: false });
  useImperativeHandle(ref, () => ({
    sync(next) { flushSync(() => setState(current => ({ ...current, ...next }))); }
  }), []);
  return <OverdueTrigger {...state} />;
}

// Desktop Board React 外壳：板窗、顶栏、视角坞、逾期入口、视图挂载区与八个缩放热区
// 由同一生产组件拥有；视角层运动与业务命令仍由 desktop-board.js 编排。
function DesktopBoard({ switchWindowView, embedded = false, ref }) {
  const overdueRef = useRef(null);
  useImperativeHandle(ref, () => ({
    syncOverdue(next) { overdueRef.current?.sync(next); }
  }), []);

  const content = (
    <>
      <header className="window-topbar">
        <div className="topbar-left">
          <PerspectiveDock switchWindowView={switchWindowView} />
          <BoardOverdueTrigger ref={overdueRef} />
        </div>
        <div className="window-grip" id="windowGrip" />
        <div className="topbar-right">
          <BaseButton
            className="sym-btn"
            id="btnToolNew"
            label="新建事件"
            icon={iconHtml(ICONS.plus)}
          />
          <BaseButton
            className="sym-btn"
            id="btnToolSettings"
            label="设置"
            icon={iconHtml(ICONS.settings)}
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
    <section id="boardWindow" className="board-window" data-module="desktop-board" aria-label="Desktop Board">
      {content}
    </section>
  );
}

// 迁移期挂载桥（#119 收口）：组合根把板窗交给 React 外壳；flushSync 保证挂载返回后
// desktop-board / app 的即时 DOM 查询与视角层装配看到同一份节点。
function mountDesktopBoardSlot(container, initialProps = {}) {
  const root = createRoot(container);
  const bridgeRef = { current: null };
  flushSync(() => {
    root.render(<DesktopBoard ref={bridgeRef} {...initialProps} />);
  });
  return {
    sync(next) { bridgeRef.current?.syncOverdue(next); },
    get button() {
      return container.querySelector('#btnOverdueToggle');
    },
    dispose() {
      root.unmount();
      container.textContent = '';
    }
  };
}

export { DesktopBoard, mountDesktopBoardSlot };
