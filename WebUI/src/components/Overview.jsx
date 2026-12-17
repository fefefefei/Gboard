import { flushSync } from 'react-dom';
import { useImperativeHandle, useEffect, useLayoutEffect, useRef } from 'react';
import { engine, TOKENS, clamp, f2 } from '../../modules/motion.js';
import { bindScrollEdgeFade } from '../../modules/view-effects.js';
import { FocusCard } from './FocusCard.jsx';
import { TagRail } from './TagRail.jsx';
import './Overview.module.css';

// 双栏互补的细节淡变运动与生产 focus-card.js 的 detailFades/departures 同构：
// 出向内容捕获为下落层克隆继续运动，入向内容自 -10px 淡入，返回层复用原句柄反向。
const settled = spring => Math.abs(spring.x - spring.t) < 0.01 && Math.abs(spring.v) < 0.04;
const reducedVelocity = (handle, target) => {
  const limit = -Math.sqrt(TOKENS.fade[0]) * (handle.x - target);
  return handle.x === target ? 0 : handle.x < target ? Math.min(handle.v, limit) : Math.max(handle.v, limit);
};

// Overview 切片：总览视角的 React 身份。左栏 Tag Rail 与右栏详情列表分别由生产
// TagRail / FocusCard 切片承载；换栏编排（出向捕获层、入向淡变、徽章下落与滚动还原）
// 经宿主委托（生产 setActiveCol）驱动，句柄全部来自共享引擎。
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
  propsRef.current = { onColumnChange };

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
    opacity.retarget(opacityTarget, engine.reduceMotion ? { velocity: reducedVelocity(opacity, opacityTarget) } : undefined);
    position.retarget(positionTarget, engine.reduceMotion ? { velocity: reducedVelocity(position, positionTarget) } : undefined);
    el.style.opacity = String(clamp(opacity.x, 0, 1));
    el.style.transform = `translateY(${f2(position.x)}px)`;
    detailFadesRef.current.set(el, { opacity, position, entering, key });
  };

  const captureColumnFade = (pane, children, offset) => {
    const frame = pane.getBoundingClientRect();
    const layer = document.createElement('div');
    layer.className = 'column-fall-layer';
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

  // 换栏编排（生产 setActiveCol + focusDeck.switchColumns 移植）：换栏前收起聚焦，捕获
  // 旧详情内容与旧栏徽章落点，同步重渲染后挂出向捕获层、入向淡变与徽章下落层；
  // 返回层复用原句柄反向（中途反向不丢目标事件、不截断运动）。
  const switchColumns = col => {
    const detail = detailRef.current;
    const rail = railApiRef.current?.pane;
    if (!detail || !rail) return;
    deckRef.current?.collapse();
    const detailContent = pane => [...pane.children].filter(child => !child.classList.contains('column-fall-layer'));
    const previousDetailLayers = [...detail.children].filter(child => child.classList.contains('column-fall-layer'));
    const children = detailContent(detail);
    const outgoing = takeDetailMotion(children[0]);
    // 同列进入元素共享同一对淡变句柄：与 outgoing 同句柄的在途运动继续交给退场层反向，
    // 若随 slice(1) 释放，已死句柄的 retarget 不再推进，退场捕获层会永远停在半途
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
    const outgoingKey = activeCol;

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
      fall.after(spec.delay, () => { if (fall.t !== 1) fall.retarget(1); });
      departuresRef.current.push({ el: clone, layer, fall, center: spec.center, travel: spec.travel, badgeSize: railBadgeSize });
    });
    departuresRef.current.forEach(item => nextRail.appendChild(item.layer));
  };

  // 出向捕获层与徽章下落层的逐帧驱动（生产 frameRender 的 detailFades/departures 部分）。
  useEffect(() => {
    const off = engine.onFrame(() => {
      const fades = detailFadesRef.current;
      for (const [el, motion] of [...fades]) {
        if (!el.isConnected || (settled(motion.opacity) && settled(motion.position))) {
          if (!motion.entering) el.remove();
          else { el.style.opacity = ''; el.style.transform = ''; }
          fades.delete(el);
          motion.opacity.release();
          motion.position.release();
        } else {
          el.style.opacity = String(clamp(motion.opacity.x, 0, 1));
          el.style.transform = `translateY(${f2(motion.position.x)}px)`;
        }
      }
      departuresRef.current = departuresRef.current.filter(item => {
        if (!item.layer.isConnected || (item.fall.t === 1 && settled(item.fall))) {
          item.layer.remove();
          item.fall.release();
          return false;
        }
        const y = item.fall.x * item.travel;
        item.el.style.transform = `translateY(${f2(y)}px)`;
        const metrics = railApiRef.current?.railMetrics();
        if (metrics) {
          item.layer.style.height = `${metrics.height}px`;
          const clearance = Math.min(item.center + y, metrics.height - (item.center + y)) - item.badgeSize / 2;
          item.el.style.opacity = clamp(clearance / (item.badgeSize / 4), 0, 1).toFixed(3);
        }
        return true;
      });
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

  useLayoutEffect(() => {
    bindScrollEdgeFade(detailRef.current?.querySelector('.ex-list-scroll'));
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: switchColumns 只经 ref 与 propsRef 读写，挂载期稳定
  useImperativeHandle(ref, () => ({ switchColumns }), []);

  return (
    <div className="board-two-cols" data-module="overview" ref={rootRef}>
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
        <div className="subview-head"><span className="subview-title">{activeCol === 'pending' ? '今日待办' : '今日已完成'}</span></div>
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
