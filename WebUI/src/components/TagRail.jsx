import { useImperativeHandle, useLayoutEffect, useEffect, useRef } from 'react';
import { engine, TOKENS, clamp } from '../../modules/motion.js';
import { CARD_GAP, railBadgeOpacity } from '../../modules/focus-card.js';
import { railPress } from '../../modules/state.js';
import { getTag } from '../../modules/tag.js';
import { Tag } from './Tag.jsx';
import styles from './TagRail.module.css';

// Tag Rail 切片：Overview 左栏互补状态轨，按压回弹与离场提交走共享引擎句柄结果契約。
function TagRail({ railKey, label, cards, exitingIds = [], onToggle, onExitSettled, ref }) {
  const paneRef = useRef(null);
  const scrollerRef = useRef(null);
  const listRef = useRef(null);
  const rowsRef = useRef(new Map());
  const refs = useRef(new Map());
  const committedRef = useRef(new Set());
  const propsRef = useRef({});
  propsRef.current = { cards, exitingIds, onToggle, onExitSettled };

  const railMetrics = () => {
    const scroll = scrollerRef.current;
    if (!scroll) return null;
    return {
      width: scroll.clientWidth,
      left: scroll.offsetLeft,
      top: scroll.offsetTop,
      height: scroll.clientHeight,
      listTop: (listRef.current?.offsetTop ?? 0) - scroll.scrollTop,
      badgeSize: Number.parseFloat(getComputedStyle(scroll).getPropertyValue('--tag-size')) || 27
    };
  };

  const baseHOf = card => {
    const el = refs.current.get(card.id);
    const raw = el?.querySelector('.ex-head')?.offsetHeight || 0;
    return raw > 0 ? Math.max(36, raw) : (card.baseH ?? 36);
  };

  const renderRows = () => {
    const metrics = railMetrics();
    for (const row of rowsRef.current.values()) {
      const el = refs.current.get(row.id);
      if (!el) continue;
      el.style.transform = `translateY(${row.y.x.toFixed(5)}px)`;
      // 视口不可测量（替身宿主 clientHeight 0）时无可淡化边缘，按不淡化处理
      const edgeFade = metrics && metrics.height > 0
        ? railBadgeOpacity(metrics.listTop + row.y.x + row.baseH / 2, metrics.height, metrics.badgeSize)
        : 1;
      el.style.opacity = (clamp(row.o.x, 0, 1) * edgeFade).toFixed(5);
      el.style.pointerEvents = 'none';
    }
  };

  const checkRailExit = () => {
    const pending = propsRef.current.exitingIds.filter(id => !committedRef.current.has(id));
    if (!pending.length) return;
    const ready = pending.every(id => {
      const row = rowsRef.current.get(id);
      return !row || (row.ready.y && row.ready.o);
    });
    if (!ready) return;
    pending.forEach(id => committedRef.current.add(id));
    propsRef.current.onExitSettled?.(pending);
  };

  const trackRail = (row, prop, target, opts) => {
    const handle = row[prop];
    if (handle.t === target && !handle.active && !opts?.velocity) {
      row.ready[prop] = true;
      return;
    }
    row.ready[prop] = false;
    handle.retarget(target, opts, result => {
      if (result !== 'completed' || row[prop] !== handle) return;
      row.ready[prop] = true;
      checkRailExit();
    });
  };

  useLayoutEffect(() => {
    const exitingSet = new Set(exitingIds);
    const liveCards = cards.filter(card => !exitingSet.has(card.id));
    const homes = new Map();
    let accY = 0;
    for (const card of liveCards) {
      const baseH = baseHOf(card);
      homes.set(card.id, { y: accY, baseH });
      accY += baseH + CARD_GAP;
    }
    const rows = rowsRef.current;
    const scroller = scrollerRef.current;

    for (const id of [...committedRef.current]) {
      if (!exitingSet.has(id)) committedRef.current.delete(id);
    }
    for (const [id, row] of [...rows]) {
      if (!cards.some(card => card.id === id)) {
        row.y.release();
        row.o.release();
        rows.delete(id);
        refs.current.delete(id);
        committedRef.current.delete(id);
      }
    }
    for (const card of cards) {
      const railExiting = exitingSet.has(card.id);
      let row = rows.get(card.id);
      if (!row) {
        const home = homes.get(card.id);
        const homeY = home?.y ?? 0;
        row = {
          id: card.id,
          baseH: home?.baseH ?? 36,
          homeY,
          railExiting,
          arriving: !railExiting,
          y: engine.acquire({ value: homeY, params: TOKENS.cardPosition }),
          o: engine.acquire({ value: railExiting ? 0 : 1, params: TOKENS.cardFade }),
          ready: { y: false, o: false }
        };
        rows.set(card.id, row);
        if (!railExiting) {
          // 换栏与栏内新增的卡片自视口下缘入场：起点与速度携带与生产 registerContainer 同构
          const startY = Math.max(homeY + row.baseH, (scroller?.clientHeight ?? 0) + (scroller?.scrollTop ?? 0));
          const carryV = !engine.reduceMotion ? -Math.max(450, (startY - homeY) * 5) : undefined;
          if (row.y.t !== homeY || carryV) trackRail(row, 'y', homeY, carryV !== undefined ? { velocity: carryV } : undefined);
        }
      }
      row.railExiting = railExiting;
      const home = homes.get(card.id);
      if (home) {
        row.homeY = home.y;
        row.baseH = home.baseH;
      }
      const yTarget = railExiting
        ? Math.max(row.homeY + row.baseH, (scroller?.clientHeight ?? 0) + (scroller?.scrollTop ?? 0) + row.baseH)
        : row.homeY;
      trackRail(row, 'y', yTarget);
      trackRail(row, 'o', railExiting ? 0 : 1);
    }
    if (listRef.current) listRef.current.style.minHeight = `${Math.ceil(Math.max(40, accY))}px`;
    renderRows();
    checkRailExit();
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: 帧泵挂载一次，读数全部经 ref 直写
  useEffect(() => {
    const off = engine.onFrame(() => {
      // 到位反向冲量（生产 frameRender railArriving 同构）：新卡到位时上推最近三张先行卡
      for (const row of rowsRef.current.values()) {
        if (row.arriving && row.y.x <= row.y.t) {
          row.arriving = false;
          if (!engine.reduceMotion) {
            const siblings = [...rowsRef.current.values()]
              .filter(other => other.id !== row.id && !other.railExiting && other.homeY < row.homeY)
              .sort((a, b) => b.homeY - a.homeY)
              .slice(0, 3);
            siblings.forEach((sibling, index) => {
              sibling.y.cancel();
              sibling.y.retarget(sibling.y.t, { velocity: sibling.y.v - 65 / (index + 1) });
            });
          }
        }
      }
      const pane = paneRef.current;
      if (pane) pane.style.transform = `scale(${railPress.x.toFixed(4)})`;
      renderRows();
    });
    return () => {
      off();
      for (const row of rowsRef.current.values()) {
        row.y.release();
        row.o.release();
      }
      rowsRef.current.clear();
      refs.current.clear();
      committedRef.current.clear();
    };
  }, []);

  // 换栏下落层的取材接口：宿主编排（生产 switchColumns 移植）在重渲染前捕获旧栏徽章落点。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 读数全部经 ref 直写，挂载期稳定
  useImperativeHandle(ref, () => ({
    get pane() { return paneRef.current; },
    railMetrics,
    specs() {
      const metrics = railMetrics();
      if (!metrics) return [];
      const rows = [...rowsRef.current.values()];
      return rows.map((row, idx) => {
        const top = row.y.x + metrics.listTop;
        const center = top + row.baseH / 2;
        // 视口不可测量（替身宿主 clientHeight 0）时无可淡化边缘，按不淡化处理
        const opacity = metrics.height > 0 ? railBadgeOpacity(center, metrics.height, metrics.badgeSize) : 1;
        return {
          el: refs.current.get(row.id),
          top,
          center,
          height: row.baseH,
          opacity,
          delay: (rows.length - 1 - idx) * 0.035,
          travel: metrics.height - top + row.baseH
        };
      }).filter(spec => spec.opacity > 0);
    }
  }), []);

  const callbacksRef = useRef({});
  callbacksRef.current = { onToggle };

  const press = event => {
    if (event.button !== 0) return;
    railPress.retarget(0.97);
  };
  const release = () => {
    railPress.retarget(1);
  };
  const toggle = keepFocus => {
    callbacksRef.current.onToggle?.(keepFocus);
  };
  const handleKeyDown = event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(true);
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: wraps scrollable rail viewport
    <div
      ref={paneRef}
      className={`${styles.pane} col-pane compressed`}
      data-module="tag-rail"
      role="button"
      tabIndex={0}
      aria-label={label}
      title={label}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onClick={event => {
        event.stopPropagation();
        toggle(false);
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="ex-list-scroll" data-scroll="overview-rail" ref={scrollerRef}>
        <div className="ex-list" data-list="overview-rail" data-rail-key={railKey} aria-hidden="true" ref={listRef}>
          {cards.map(card => (
            <div
              key={card.id}
              ref={el => {
                if (el) refs.current.set(card.id, el);
                else refs.current.delete(card.id);
              }}
              className="ex-card rail-card"
              data-card-id={card.id}
            >
              <div className="ex-head">
                <Tag tag={getTag(card.tagId)} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export { TagRail };
