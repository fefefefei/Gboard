import { useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { PERSPECTIVE_VIEWS, mountPerspectiveDock, perspectiveDock } from '../../modules/perspective-dock.js';
import './PerspectiveDock.module.css';

// Perspective Dock 切片：展开/收起、指示器与空闲收起运动完全复用生产 mountPerspectiveDock；
// React 接管 index.html 的静态骨架与页签 DOM，模块经 dom 注入继续独占交互状态与逐帧写入。
function PerspectiveDock({ switchWindowView }) {
  const rootRef = useRef(null);
  const buttonsRef = useRef([]);
  const topsRef = useRef([]);
  const switchRef = useRef(switchWindowView);
  switchRef.current = switchWindowView;

  useLayoutEffect(() => {
    mountPerspectiveDock({
      switchWindowView: key => switchRef.current?.(key),
      dom: {
        dock: rootRef.current,
        bg: rootRef.current.querySelector('#viewDockBg'),
        mask: rootRef.current.querySelector('#viewDockMask'),
        track: rootRef.current.querySelector('#viewDockTrack'),
        baseIcons: rootRef.current.querySelector('#viewBaseIcons'),
        topIcons: rootRef.current.querySelector('#viewTopIcons'),
        ind: rootRef.current.querySelector('#viewInd'),
        buttons: buttonsRef.current,
        tops: topsRef.current
      }
    });
    return () => {
      perspectiveDock?.dispose();
    };
  }, []);

  return (
    // aria-label 与生产 index.html 的 dock 骨架逐字一致；div 容器角色不承载 label 是旧骨架现状。
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: 保持旧骨架语义零变化
    <div ref={rootRef} id="viewDock" className="view-dock" data-module="perspective-dock" aria-label="Perspective Dock">
      <div id="viewDockBg" className="view-dock-bg" />
      <div id="viewDockMask" className="view-dock-mask">
        <div id="viewDockTrack" className="view-dock-track">
          <div id="viewBaseIcons" className="view-icons base" role="tablist">
            {PERSPECTIVE_VIEWS.map(view => (
              <button
                key={view.key}
                type="button"
                role="tab"
                aria-label={view.label}
                ref={el => {
                  if (el && !buttonsRef.current.includes(el)) buttonsRef.current.push(el);
                }}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
                dangerouslySetInnerHTML={{ __html: view.icon }}
              />
            ))}
          </div>
          <div id="viewInd" className="view-indicator" />
          <div id="viewTopIcons" className="view-icons top" aria-hidden="true">
            {PERSPECTIVE_VIEWS.map(view => (
              <div
                key={view.key}
                ref={el => {
                  if (el && !topsRef.current.includes(el)) topsRef.current.push(el);
                }}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
                dangerouslySetInnerHTML={{ __html: view.icon }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// 迁移期挂载桥（#119 收口）：组合根把顶栏槽位交给 React 骨架；骨架为静态结构，无 sync 面。
function mountPerspectiveDockSlot(slot, initialProps = {}) {
  const root = createRoot(slot);
  const props = { ...initialProps };
  const render = () => flushSync(() => {
    root.render(<PerspectiveDock {...props} />);
  });
  render();
  return {
    dock: slot.querySelector('#viewDock'),
    dispose() {
      root.unmount();
      slot.textContent = '';
    }
  };
}

export { PerspectiveDock, mountPerspectiveDockSlot };
