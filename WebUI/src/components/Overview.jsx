import { flushSync } from 'react-dom';
import { useImperativeHandle, useEffect, useLayoutEffect, useRef } from 'react';
import { engine, TOKENS, clamp, f2 } from '../../modules/motion.js';
import { railBadgeOpacity } from '../../modules/focus-card.js';
import { bindScrollEdgeFade } from '../../modules/view-effects.js';
import { FocusCard } from './FocusCard.jsx';
import { TagRail } from './TagRail.jsx';
import styles from './Overview.module.css';

const reducedVelocity = (handle, target) => {
  const limit = -Math.sqrt(TOKENS.fade[0]) * (handle.x - target);
  return handle.x === target ? 0 : handle.x < target ? Math.min(handle.v, limit) : Math.max(handle.v, limit);
};

// Overview 切片：双栏互补，换栏编排的捕获层、入向淡变与徽章下落全部由共享引擎句柄驱动。
function Overview({
  activeCol,
  railKey,
  railLabel,
  railCards,
  railExitingIds,
  onToggleRail,
  onRailExitSettled,
  detailCards,
  exitingIds,
  onColumnChange,
  onAction,
  onFocusChange,
  onExitSettled,
  onTeardown,
  ref
}) {
  const rootRef = useRef(null);
  const detailRef = useRef(null);
  const deckRef = useRef(null);
  const railApiRef = useRef(null);
  const detailFadesRef = useRef(new Map());
  const detailScrollRef = useRef(new WeakMap());
  const departuresRef = useRef([]);
  const propsRef = useRef({});
  const teardownRef = useRef(onTeardown);
  teardownRef.current = onTeardown;
  propsRef.current = { onColumnChange, activeCol };

  const takeDetailMotion = el => {
    const motion = detailFadesRef.current.get(el);
    if (motion) detailFadesRef.current.delete(el);
    return motion || null;
  };

  const startDetailMotion = (el, entering, prior, key) => {
    const opacity = prior?.opacity ?? engine.acquire({ value: entering ? 0 : 1, params: TOKENS.fade });
    const position = prior?.position ?? engine.acquire({ value: entering ? -10 : 0, params: TOKENS.fade });
    const opacityTarget = entering ? 1 : 0;
    const positionTarget = entering ? 0 : 10;
    const motion = { opacity, position, entering, key };
    detailFadesRef.current.set(el, motion);
    const ready = { opacity: false, position: false };
    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      const entries = [];
      for (const [node, entry] of detailFadesRef.current) {
        if (entry.opacity === opacity && entry.position === position) entries.push([node, entry]);
      }
      for (const [node, entry] of entries) {
        if (!entry.entering) node.remove();
        else { node.style.opacity = ''; node.style.transform = ''; }
        detailFadesRef.current.delete(node);
      }
      opacity.release();
      position.release();
    };
    const maybeFinish = () => { if (ready.opacity && ready.position) cleanup(); };
    const track = (handle, prop, target) => {
      const opts = engine.reduceMotion ? { velocity: reducedVelocity(handle, target) } : undefined;
      if (handle.t === target && !handle.active && !opts?.velocity) {
        ready[prop] = true;
        return;
      }
      ready[prop] = false;
      handle.retarget(target, opts, result => {
        if (result !== 'completed') return;
        ready[prop] = true;
        maybeFinish();
      });
    };
    el.style.opacity = String(clamp(opacity.x, 0, 1));
    el.style.transform = `translateY(${f2(position.x)}px)`;
    track(opacity, 'opacity', opacityTarget);
    track(position, 'position', positionTarget);
    maybeFinish();
  };

  const captureColumnFade = (pane, children, offset) => {
    const frame = pane.getBoundingClientRect();
    const layer = document.createElement('div');
    layer.className = 'column-fall-layer';
    layer.setAttribute('data-fall-layer', 'detail');
    layer.setAttribute('aria-hidden', 'true');
    layer.inert = true;
    detailScrollRef.current.set(layer, children.map(child => child.scrollTop));
    children.forEach(child => {
      const rect = child.getBoundingClientRect();
      const clone = child.cloneNode(true);
      clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      clone.removeAttribute('id');
      clone.style.cssText += `;position:absolute;left:${rect.left - frame.left}px;top:${rect.top - frame.top - offset}px;width:${rect.width}px;height:${rect.height}px;pointer-events:none;`;
      clone.style.transform = 'none';
      clone.style.opacity = '1';
      layer.appendChild(clone);
    });
    return layer;
  };

  const switchColumns = col => {
    const detail = detailRef.current;
    const rail = railApiRef.current?.pane;
    if (!detail || !rail) return;
    deckRef.current?.collapse();
    const detailContent = pane => [...pane.children].filter(child => !child.classList.contains('column-fall-layer'));
    const previousDetailLayers = [...detail.children].filter(child => child.classList.contains('column-fall-layer'));
    const children = detailContent(detail);
    const outgoing = takeDetailMotion(children[0]);
    const sharedWithOutgoing = motion => outgoing
      && (motion.opacity === outgoing.opacity || motion.position === outgoing.position);
    children.slice(1).forEach(el => {
      const motion = takeDetailMotion(el);
      if (!motion || sharedWithOutgoing(motion)) return;
      motion.opacity.release();
      motion.position.release();
    });
    const detailLayer = captureColumnFade(detail, children, outgoing?.position.x ?? 0);
    const returningLayer = previousDetailLayers.find(layer => detailFadesRef.current.get(layer)?.key === col);
    const returning = returningLayer ? takeDetailMotion(returningLayer) : null;
    const returningScroll = detailScrollRef.current.get(returningLayer) || [];
    returningLayer?.remove();
    const carriedLayers = previousDetailLayers
      .filter(layer => layer !== returningLayer)
      .map(layer => ({ layer, motion: takeDetailMotion(layer) }));

    const metrics = railApiRef.current?.railMetrics();
    const railFalls = railApiRef.current?.specs() ?? [];
    const railBadgeSize = metrics?.badgeSize ?? 27;
    const outgoingKey = propsRef.current.activeCol;

    flushSync(() => { propsRef.current.onColumnChange(col); });

    const nextDetail = detailRef.current;
    const nextRail = railApiRef.current?.pane;
    if (!nextDetail || !nextRail) return;
    const enteringDetail = detailContent(nextDetail);
    enteringDetail.forEach((el, index) => { if (returningScroll[index] != null) el.scrollTop = returningScroll[index]; });
    carriedLayers.forEach(({ layer, motion }) => {
      if (motion) detailFadesRef.current.set(layer, motion);
      nextDetail.appendChild(layer);
    });
    nextDetail.appendChild(detailLayer);
    [...carriedLayers.map(({ layer }) => layer), detailLayer].forEach(layer => {
      [...layer.children].forEach((child, index) => { child.scrollTop = detailScrollRef.current.get(layer)[index]; });
    });
    startDetailMotion(detailLayer, false, outgoing, outgoingKey);
    enteringDetail.forEach(el => startDetailMotion(el, true, returning, col));
    railFalls.forEach(spec => {
      const layer = document.createElement('div');
      layer.className = 'column-fall-layer';
      layer.setAttribute('data-fall-layer', 'rail');
      layer.setAttribute('aria-hidden', 'true');
      layer.inert = true;
      Object.assign(layer.style, {
        inset: `${metrics?.top ?? 0}px auto auto ${metrics?.left ?? 0}px`,
        width: `${metrics?.width ?? 0}px`,
        height: `${metrics?.height ?? 0}px`,
        borderRadius: '0'
      });
      const clone = spec.el.cloneNode(true);
      clone.removeAttribute('data-card-id');
      clone.style.cssText = `top:${spec.top}px;height:${spec.height}px;opacity:${spec.opacity};pointer-events:none;`;
      layer.appendChild(clone);
      const fall = engine.acquire({ value: 0, params: TOKENS.columnFall });
      const item = { el: clone, layer, fall, center: spec.center, travel: spec.travel, badgeSize: railBadgeSize };
      departuresRef.current.push(item);
      const finish = () => {
        const index = departuresRef.current.indexOf(item);
        if (index >= 0) departuresRef.current.splice(index, 1);
        layer.remove();
        fall.release();
      };
      fall.after(spec.delay, () => {
        if (!departuresRef.current.includes(item) || fall.t === 1) return;
        fall.retarget(1, result => {
          if (result !== 'completed') return;
          finish();
        });
      });
      nextRail.appendChild(layer);
    });
  };

  // 出向捕获层与徽章下落层的逐帧样式写入；完成后的移除与释放由转换 completed 回调负责。
  useEffect(() => {
    const off = engine.onFrame(() => {
      for (const [el, motion] of detailFadesRef.current) {
        el.style.opacity = String(clamp(motion.opacity.x, 0, 1));
        el.style.transform = `translateY(${f2(motion.position.x)}px)`;
      }
      for (const item of departuresRef.current) {
        const y = item.fall.x * item.travel;
        item.el.style.transform = `translateY(${f2(y)}px)`;
        const metrics = railApiRef.current?.railMetrics();
        if (metrics) {
          item.layer.style.height = `${metrics.height}px`;
          item.el.style.opacity = railBadgeOpacity(item.center + y, metrics.height, item.badgeSize).toFixed(3);
        }
      }
    });
    return () => {
      off();
      departuresRef.current.forEach(item => { item.layer.remove(); item.fall.release(); });
      departuresRef.current = [];
      for (const [, motion] of detailFadesRef.current) {
        motion.opacity.release();
        motion.position.release();
      }
      detailFadesRef.current.clear();
    };
  }, []);

  useEffect(() => () => teardownRef.current?.(), []);

  useLayoutEffect(() => {
    bindScrollEdgeFade(detailRef.current?.querySelector('.ex-list-scroll'));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: switchColumns 只经 ref 与 propsRef 读写，挂载期稳定
  useImperativeHandle(ref, () => ({ switchColumns }), []);

  return (
    <div className={`${styles.twoCols} board-two-cols`} data-module="overview" ref={rootRef}>
      <TagRail
        ref={railApiRef}
        railKey={railKey}
        label={railLabel}
        cards={railCards}
        exitingIds={railExitingIds}
        onToggle={onToggleRail}
        onExitSettled={onRailExitSettled}
      />
      <div className="subview-card overview-detail" ref={detailRef}>
        <div className="subview-head"><span className="subview-title" data-view-title="">{activeCol === 'pending' ? '今日待办' : '今日已完成'}</span></div>
        <div className="ex-list-scroll record-sections" data-scroll="overview-detail">
          <FocusCard
            ref={deckRef}
            cards={detailCards}
            exitingIds={exitingIds}
            onExitSettled={onExitSettled}
            onAction={onAction}
            onFocusChange={onFocusChange}
            listKey="overview-detail"
          />
        </div>
      </div>
    </div>
  );
}

export { Overview };
