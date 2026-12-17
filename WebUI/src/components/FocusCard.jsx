import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { engine, TOKENS } from '../../modules/motion.js';
import { isOverdue } from '../../modules/calendar.js';
import { CARD_ACTION_DELAY } from '../../modules/focus-card.js';
import { bindHoldConfirmBtn } from '../../modules/hold-confirm.js';
import { ICONS } from '../../modules/icons.js';
import { getTag } from '../../modules/tag.js';
import { recordActions } from '../../modules/record-components.js';
import { perspectiveDock } from '../../modules/perspective-dock.js';
import { RecordCardHead } from './recordCard.jsx';
import { HoldConfirmation } from './HoldConfirmation.jsx';
import { CARD_HEIGHT, cardTargets, layoutHomes } from './focusCardScene.js';
import styles from './FocusCard.module.css';

const EMPTY = [];
const HOLD_KINDS = new Set(['complete', 'archive', 'purge']);
const aimHandle = (handle, target) => { if (handle.t !== target) handle.retarget(target); };
const releaseRow = row => {
  row.bh.release();
  row.x.release();
  row.y.release();
  row.a.release();
  row.o.release();
  row.s.release();
};
const slotAttrs = action => ({ [action.attr]: '' });
const buttonAttrs = action => ({
  [action.attr]: '',
  ...(action.extraAttr ? { [action.extraAttr]: '' } : {})
});

// 复用共享 engine 弹簧句柄，每帧经节点引用写入 transform/opacity/宽度/高度；React 只在
// 卡片集合、焦点、退场与布局档位变化时渲染。
function FocusCard({
  cards,
  exitingIds = EMPTY,
  onExitSettled,
  onAction,
  onFocusChange,
  focusedId,
  width = 0,
  listKey = '',
  compressed = false,
  ref
}) {
  const [internalFocusedId, setInternalFocusedId] = useState(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const rootRef = useRef(null);
  const rowsRef = useRef(new Map());
  const refs = useRef(new Map());
  const committedRef = useRef(new Set());
  const holdMountsRef = useRef(new Map());
  const cwRef = useRef(null);
  const propsRef = useRef({});

  const isControlled = focusedId !== undefined;
  const currentFocusedId = isControlled ? focusedId : internalFocusedId;
  const exitingSet = new Set(exitingIds);
  const deckFocusedId = currentFocusedId && cards.some(card => card.id === currentFocusedId) ? currentFocusedId : null;
  const effectiveFocused = exitingSet.size ? null : deckFocusedId;
  propsRef.current = {
    cards,
    exitingIds,
    focusedId: effectiveFocused,
    currentFocusedId,
    isControlled,
    onExitSettled,
    onAction,
    onFocusChange
  };

  const renderRows = useCallback(() => {
    for (const row of rowsRef.current.values()) {
      const el = refs.current.get(row.id);
      if (!el) continue;
      el.style.height = `${Math.max(36, row.bh.x).toFixed(5)}px`;
      el.style.width = row.cw && row.cw.x ? `${row.cw.x.toFixed(5)}px` : '';
      el.style.transform = `translate3d(${row.x.x.toFixed(5)}px, ${row.y.x.toFixed(5)}px, 0) scale(${row.s.x.toFixed(5)})`;
      el.style.opacity = Math.max(0, Math.min(1, row.o.x)).toFixed(5);
      el.style.pointerEvents = row.exiting ? 'none' : 'auto';
      el.inert = Boolean(row.exiting);
      const more = el.querySelector('[data-card-actions]');
      if (!more) continue;
      const progress = Math.max(0, Math.min(1, row.a.x));
      more.style.opacity = progress.toFixed(5);
      more.style.transform = `translateX(${((1 - row.a.x) * 10).toFixed(5)}px)`;
      const interactive = propsRef.current.focusedId === row.id && !row.exiting && row.a.x > 0.25;
      more.style.pointerEvents = interactive ? 'auto' : 'none';
    }
  }, []);

  const checkExit = useCallback(() => {
    const { exitingIds: ids, onExitSettled: settle } = propsRef.current;
    const pending = ids.filter(id => !committedRef.current.has(id));
    if (!pending.length) return;
    for (const row of rowsRef.current.values()) {
      const ready = row.exiting
        ? row.ready.o && row.ready.s
        : row.ready.y && row.ready.s && row.ready.bh;
      if (!ready) return;
    }
    pending.forEach(id => committedRef.current.add(id));
    settle?.(pending);
  }, []);

  useLayoutEffect(() => {
    // 依赖转换终态的后续行为只由当前转换的 completed 结果触发，superseded/cancelled/disposed 一律忽略。
    const trackHandle = (row, prop, target, opts) => {
      const handle = row[prop];
      if (handle.t === target && !handle.active && !opts?.velocity) {
        row.ready[prop] = true;
        return;
      }
      row.ready[prop] = false;
      handle.retarget(target, opts, result => {
        if (result !== 'completed' || row[prop] !== handle) return;
        row.ready[prop] = true;
        checkExit();
      });
    };
    const currentCards = cards;
    const currentExiting = exitingIds;
    const exitingSetNow = new Set(currentExiting);
    const deckFocused = currentFocusedId && currentCards.some(card => card.id === currentFocusedId)
      ? currentFocusedId
      : null;
    const effectiveFocusedNow = exitingSetNow.size ? null : deckFocused;
    if (exitingSetNow.size && currentFocusedId !== null) {
      if (focusedId === undefined) setInternalFocusedId(null);
      propsRef.current.onFocusChange?.(null);
    }
    const baseHOf = card => {
      const el = refs.current.get(card.id);
      const raw = el?.querySelector('.ex-head')?.offsetHeight || 0;
      return raw > 0 ? Math.max(36, raw) : (card.baseH ?? CARD_HEIGHT);
    };
    const measured = currentCards.map(card => (card.divider ? card : { ...card, baseH: baseHOf(card) }));
    const layout = layoutHomes(measured, currentExiting, { width: width || measuredWidth, compressed });
    const rows = rowsRef.current;

    if (layout.colW == null) {
      cwRef.current?.release();
      cwRef.current = null;
    } else if (!cwRef.current) {
      cwRef.current = engine.acquire({ value: layout.colW, params: TOKENS.cardPosition });
    } else {
      aimHandle(cwRef.current, layout.colW);
    }

    for (const id of [...committedRef.current]) {
      if (!exitingSetNow.has(id)) committedRef.current.delete(id);
    }
    for (const [id, row] of [...rows]) {
      if (!currentCards.some(card => card.id === id)) {
        releaseRow(row);
        holdMountsRef.current.get(id)?.forEach(destroy => destroy());
        holdMountsRef.current.delete(id);
        rows.delete(id);
      }
    }
    for (const card of currentCards) {
      if (card.divider) continue;
      const exiting = exitingSetNow.has(card.id);
      const targets = cardTargets({ id: card.id, focusedId: effectiveFocusedNow, exiting });
      let row = rows.get(card.id);
      if (!row) {
        const home = layout.homes.get(card.id);
        const baseH = card.baseH ?? CARD_HEIGHT;
        row = {
          id: card.id,
          exiting,
          baseH,
          cw: cwRef.current,
          bh: engine.acquire({ value: baseH, params: TOKENS.cardHeight }),
          x: engine.acquire({ value: home && !home.divider ? home.x : 0, params: TOKENS.cardPosition }),
          y: engine.acquire({ value: home?.y ?? 0, params: TOKENS.cardPosition }),
          a: engine.acquire({ value: 0, params: TOKENS.cardActions }),
          o: engine.acquire({ value: targets.o, params: TOKENS.cardFade }),
          s: engine.acquire({ value: targets.s, params: TOKENS.cardScale }),
          ready: { o: false, s: false, y: false, bh: false }
        };
        rows.set(card.id, row);
      }
      row.exiting = exiting;
      row.baseH = card.baseH ?? row.baseH;
      row.cw = cwRef.current;
      const home = layout.homes.get(card.id);
      if (!exiting && home && !home.divider) {
        aimHandle(row.x, home.x);
        trackHandle(row, 'y', home.y);
        trackHandle(row, 'bh', row.baseH);
      } else if (!exiting) {
        row.ready.y = true;
        row.ready.bh = true;
      }
      trackHandle(row, 'o', targets.o);
      trackHandle(row, 's', targets.s);
      if (exiting || card.id !== effectiveFocusedNow) {
        aimHandle(row.a, 0);
      } else if (row.a.t !== 1) {
        row.a.after(CARD_ACTION_DELAY, () => {
          const live = rowsRef.current.get(card.id);
          if (live === row && !row.exiting && propsRef.current.focusedId === card.id) aimHandle(row.a, 1);
        });
      }
    }
    if (rootRef.current) rootRef.current.style.minHeight = `${Math.ceil(layout.height)}px`;
    renderRows();
    checkExit();
  }, [cards, exitingIds, currentFocusedId, focusedId, width, measuredWidth, compressed, renderRows, checkExit]);

  // Hold 手势复用生产 bindHoldConfirmBtn，编辑/恢复按钮由宿主动作上抛；新卡绑一次、随行销毁。
  useLayoutEffect(() => {
    for (const card of cards) {
      const el = refs.current.get(card.id);
      if (!el || !card.record || holdMountsRef.current.has(card.id)) continue;
      const actions = recordActions(card.record, card.context ?? 'overview', getTag(card.record.tagId).color);
      const destroys = [];
      for (const action of actions) {
        if (HOLD_KINDS.has(action.kind)) {
          const button = el.querySelector(`[${action.attr}] button`);
          if (!button) continue;
          const mount = bindHoldConfirmBtn(button, {
            withConfetti: action.withConfetti ?? false,
            confettiColor: action.confettiColor ?? null,
            onConfirm: () => propsRef.current.onAction?.(card.id, action.kind, 'confirm'),
            onFeedbackEnd: () => propsRef.current.onAction?.(card.id, action.kind, 'feedback-end')
          });
          if (mount) destroys.push(() => mount.destroy());
        } else if (action.kind === 'edit' || action.kind === 'restore') {
          const button = el.querySelector(`[${action.attr}]`);
          if (!button) continue;
          const onClick = event => {
            event.stopPropagation();
            propsRef.current.onAction?.(card.id, action.kind, 'click');
          };
          button.addEventListener('click', onClick);
          destroys.push(() => button.removeEventListener('click', onClick));
        }
      }
      holdMountsRef.current.set(card.id, destroys);
    }
  }, [cards]);

  useEffect(() => {
    const off = engine.onFrame(() => {
      renderRows();
    });
    renderRows();
    return () => {
      off();
      for (const row of rowsRef.current.values()) releaseRow(row);
      rowsRef.current.clear();
      refs.current.clear();
      committedRef.current.clear();
      holdMountsRef.current.forEach(destroys => destroys.forEach(destroy => destroy()));
      holdMountsRef.current.clear();
      cwRef.current?.release();
      cwRef.current = null;
    };
  }, [renderRows]);

  // 容器宽度是布局档位的测量输入：宿主未给 width 时经 ResizeObserver 自测（跨档重排）。
  useEffect(() => {
    if (width || typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(() => {
      const next = rootRef.current?.clientWidth ?? 0;
      setMeasuredWidth(previous => (previous === next ? previous : next));
    });
    if (rootRef.current) observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, [width]);

  // 点击空白收起与生产组合根同语义：聚焦态存在且点击目标不在任何卡片内时收起。
  useEffect(() => {
    const onDocClick = event => {
      if (!propsRef.current.focusedId) return;
      if (event.target?.closest?.('[data-exp-card]')) return;
      if (!propsRef.current.isControlled) setInternalFocusedId(null);
      propsRef.current.onFocusChange?.(null);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  // 聚焦滚动定位与生产 setFocused 一致：需要时滚动到卡底/卡顶（reduceMotion 走 auto）。
  useLayoutEffect(() => {
    if (!effectiveFocused) return;
    const el = refs.current.get(effectiveFocused);
    const scroller = el?.closest('.ex-list-scroll');
    const row = rowsRef.current.get(effectiveFocused);
    if (!el || !scroller || !row) return;
    const needBottom = row.y.t + row.baseH + 12;
    const visBottom = scroller.scrollTop + scroller.clientHeight;
    if (needBottom > visBottom) {
      scroller.scrollTo({ top: Math.max(0, needBottom - scroller.clientHeight), behavior: engine.reduceMotion ? 'auto' : 'smooth' });
    } else if (row.y.t < scroller.scrollTop) {
      scroller.scrollTo({ top: Math.max(0, row.y.t - 4), behavior: engine.reduceMotion ? 'auto' : 'smooth' });
    }
  }, [effectiveFocused]);

  // 受控收起：供宿主换栏前收起与外部状态对齐。
  useImperativeHandle(ref, () => ({
    collapse() {
      const { currentFocusedId: previous, isControlled: controlled } = propsRef.current;
      if (!controlled) setInternalFocusedId(null);
      if (previous !== null) propsRef.current.onFocusChange?.(null);
    }
  }), []);

  const handleHeadClick = (id, event) => {
    if (exitingIds.includes(id)) return;
    event.stopPropagation();
    if (perspectiveDock?.isExpanded()) perspectiveDock.setExpanded(false);
    const next = deckFocusedId === id ? null : id;
    if (!isControlled) setInternalFocusedId(next);
    propsRef.current.onFocusChange?.(next);
  };

  const handleHeadKeyDown = (id, event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target.closest('a, button, input, textarea, [role="button"]') !== event.currentTarget) return;
    event.preventDefault();
    handleHeadClick(id, event);
  };

  const measureInput = cards.map(card => (card.divider ? card : { ...card, baseH: card.baseH ?? CARD_HEIGHT }));
  const layout = layoutHomes(measureInput, exitingIds, { width: width || measuredWidth, compressed });

  return (
    <div
      ref={rootRef}
      className={`${styles.list} ex-list`}
      style={{ minHeight: `${Math.ceil(layout.height)}px` }}
      data-focus-deck=""
      data-list={listKey || undefined}
      data-focused-id={effectiveFocused || ''}
    >
      {cards.map(card => {
        if (card.divider) {
          const y = layout.homes.get(card.id)?.y ?? 0;
          return (
            <hr
              key={card.id}
              className="tier-divider"
              style={{ transform: `translateY(${y}px)` }}
              data-card-divider=""
            />
          );
        }
        const exiting = exitingSet.has(card.id);
        const focused = effectiveFocused === card.id && !exiting;
        const recessed = Boolean(effectiveFocused) && effectiveFocused !== card.id && !exiting;
        const targets = cardTargets({ id: card.id, focusedId: effectiveFocused, exiting });
        const home = layout.homes.get(card.id);
        const record = card.record;
        if (!record) return null;
        const actions = recordActions(record, card.context ?? 'overview', getTag(record.tagId).color);
        const isRule = Boolean(record.schedule);
        const statusClass = `${record.completedAt ? ' completed-card' : ''}${!isRule && isOverdue(record) ? ' overdue' : ''}`;
        return (
          <div
            key={card.id}
            ref={el => {
              if (el) refs.current.set(card.id, el);
              else refs.current.delete(card.id);
            }}
            className={`ex-card${statusClass}${focused ? ' expanded' : ''}${recessed ? ' recessed' : ''}`}
            data-exp-card=""
            data-card-id={card.id}
            data-card-overdue={(!isRule && isOverdue(record)) ? 'true' : undefined}
            data-module="focus-card"
            data-exp-expanded={focused ? 'true' : 'false'}
            data-exp-recessed={recessed ? 'true' : 'false'}
            data-exp-exiting={exiting ? 'true' : 'false'}
            inert={exiting || undefined}
            style={{
              width: layout.colW != null ? `${layout.colW}px` : undefined,
              height: `${card.baseH ?? CARD_HEIGHT}px`,
              transform: `translate3d(${home && !home.divider ? home.x : 0}px, ${home?.y ?? 0}px, 0) scale(${targets.s})`,
              opacity: targets.o,
              zIndex: focused ? 6 : exiting ? 2 : 1
            }}
          >
            <RecordCardHead
              record={record}
              context={card.context ?? 'overview'}
              headProps={{
                role: 'button',
                tabIndex: exiting ? -1 : 0,
                'aria-expanded': focused,
                'aria-disabled': exiting || undefined,
                onClick: event => handleHeadClick(card.id, event),
                onKeyDown: event => handleHeadKeyDown(card.id, event)
              }}
            />
            <div className="ex-more" data-card-actions="">
              <div className="ex-actions">
                {actions.map(action => {
                  if (HOLD_KINDS.has(action.kind)) {
                    return (
                      <span key={action.kind} {...slotAttrs(action)} style={{ display: 'contents' }}>
                        <HoldConfirmation
                          variant={action.variant}
                          label={action.label}
                          confettiColor={action.confettiColor ?? null}
                          withConfetti={action.withConfetti ?? false}
                        />
                      </span>
                    );
                  }
                  return (
                    <button
                      key={action.kind}
                      type="button"
                      className="sym-btn lg"
                      {...buttonAttrs(action)}
                      aria-label={action.label}
                      // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
                      dangerouslySetInnerHTML={{ __html: action.kind === 'edit' ? ICONS.edit : ICONS.undo }}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export { FocusCard };
