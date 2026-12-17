import { useLayoutEffect, useRef } from 'react';
import { PERSPECTIVE_VIEWS, mountPerspectiveDock, perspectiveDock } from '../../modules/perspective-dock.js';
import styles from './PerspectiveDock.module.css';

function bindPerspectiveDock(dock, switchWindowView) {
  const baseIcons = dock?.querySelector('#viewBaseIcons');
  const topIcons = dock?.querySelector('#viewTopIcons');
  if (!dock || !baseIcons || !topIcons) return null;
  return mountPerspectiveDock({
    switchWindowView,
    dom: {
      dock,
      bg: dock.querySelector('#viewDockBg'),
      mask: dock.querySelector('#viewDockMask'),
      track: dock.querySelector('#viewDockTrack'),
      baseIcons,
      topIcons,
      ind: dock.querySelector('#viewInd'),
      buttons: [...baseIcons.children],
      tops: [...topIcons.children]
    }
  });
}

// 宿主骨架与页签由 React 承载，模块经 dom 注入独占交互状态与逐帧写入。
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
    <nav ref={rootRef} id="viewDock" className={`${styles.dock} view-dock`} data-module="perspective-dock" aria-label="Perspective Dock">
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
    </nav>
  );
}

export { PerspectiveDock, bindPerspectiveDock };
