import { createPortal } from 'react-dom';
import { useImperativeHandle, useState } from 'react';
import { DesktopBoard } from './components/DesktopBoard.jsx';
import { Overview } from './components/Overview.jsx';
import { Plans } from './components/Plans.jsx';
import { OverdueBoard } from './components/OverdueBoard.jsx';
import { ArchiveBox } from './components/ArchiveBox.jsx';
import { EventEditor } from './components/EventEditor.jsx';
import { AppSettings } from './components/AppSettings.jsx';

const VIEW_COMPONENTS = {
  overview: Overview,
  plans: Plans,
  overdue: OverdueBoard,
  archive: ArchiveBox,
  editor: EventEditor,
  settings: AppSettings
};

// 单一 React 组合根拥有全部视角；desktop-board 只管理视角层运动与状态，具体视角经 portal 落到对应面板。
function App({ actions, switchWindowView, ref }) {
  const [views, setViews] = useState(() => new Map());
  const [shell, setShell] = useState({
    view: 'overview',
    overdue: { count: 0, active: false, visible: false }
  });

  useImperativeHandle(ref, () => ({
    updateView(key, pane, props) {
      setViews(current => {
        const next = new Map(current);
        next.set(key, { pane, props });
        return next;
      });
    },
    removeView(key) {
      setViews(current => {
        if (!current.has(key)) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    },
    updateTopBar({ overdue, view }) {
      setShell(current => ({ view, overdue: { ...current.overdue, ...overdue } }));
    }
  }), []);

  return (
    <>
      <DesktopBoard
        activeView={shell.view}
        overdue={shell.overdue}
        onOverdue={actions.overdue}
        onNew={actions.newEvent}
        onSettings={actions.settings}
        switchWindowView={switchWindowView}
      />
      {[...views].map(([key, { pane, props }]) => {
        const Component = VIEW_COMPONENTS[key];
        return Component && pane?.isConnected ? createPortal(<Component {...props} />, pane, key) : null;
      })}
    </>
  );
}

export { App };
