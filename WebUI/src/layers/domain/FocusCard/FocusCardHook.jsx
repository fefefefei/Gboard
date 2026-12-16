import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { engine, TOKENS } from '../../../../modules/motion.js';
import { ACTION_REVEAL_DELAY, cardTargets, layoutHomes } from '../../../shared/focusScene.js';
import { frameSettledHandle } from '../../../shared/motionReact.js';
import styles from './FocusCard.module.css';

const EMPTY = [];
const aimHandle = (handle, target) => { if (handle.t !== target) handle.retarget(target); };
const releaseRow = row => {
  row.y.release();
  row.a.release();
  row.o.release();
  row.s.release();
};

// 薄 Hook 实现：复用共享 engine 弹簧句柄，每帧经节点引用写入 transform/opacity，
// React 只在卡片集合、焦点与退场状态变化时渲染，运动期间零重渲染。
function FocusCardHook({ cards, exitingIds = EMPTY, onExitSettled, onAction, variant = 'hook' }) {
  const [focusedId, setFocusedId] = useState(null);
  const rowsRef = useRef(new Map());
  const refs = useRef(new Map());
  const committedRef = useRef(new Set());
  const propsRef = useRef({ cards, exitingIds, focusedId, onExitSettled, onAction });
  propsRef.current = { cards, exitingIds, focusedId, onExitSettled, onAction };

  const renderRows = useCallback(() => {
    for (const row of rowsRef.current.values()) {
      const el = refs.current.get(row.id);
      if (!el) continue;
      el.style.transform = `translate3d(0px, ${row.y.x.toFixed(5)}px, 0) scale(${row.s.x.toFixed(5)})`;
      el.style.opacity = Math.max(0, Math.min(1, row.o.x)).toFixed(5);
      el.style.pointerEvents = row.exiting ? 'none' : 'auto';
      if (row.exiting) el.inert = true;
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
    let ready = true;
    for (const row of rowsRef.current.values()) {
      ready = ready && (row.exiting
        ? frameSettledHandle(row.o) && frameSettledHandle(row.s)
        : frameSettledHandle(row.y) && frameSettledHandle(row.s));
      if (!ready) break;
    }
    if (!ready) return;
    pending.forEach(id => committedRef.current.add(id));
    settle?.(pending);
  }, []);

  useLayoutEffect(() => {
    const currentCards = cards;
    const currentExiting = exitingIds;
    const currentFocused = focusedId;
    const exitingSet = new Set(currentExiting);
    const effectiveFocused = exitingSet.size ? null : currentFocused;
    if (exitingSet.size && currentFocused !== null) setFocusedId(null);
    const { homes } = layoutHomes(currentCards, currentExiting);
    const rows = rowsRef.current;

    for (const id of [...committedRef.current]) {
      if (!exitingSet.has(id)) committedRef.current.delete(id);
    }
    for (const [id, row] of [...rows]) {
      if (!currentCards.some(card => card.id === id)) {
        releaseRow(row);
        rows.delete(id);
      }
    }
    for (const card of currentCards) {
      const exiting = exitingSet.has(card.id);
      const targets = cardTargets({ id: card.id, focusedId: effectiveFocused, exiting });
      let row = rows.get(card.id);
      if (!row) {
        const homeY = homes.get(card.id) ?? 0;
        row = {
          id: card.id,
          exiting,
          y: engine.acquire({ value: homeY, params: TOKENS.cardPosition }),
          a: engine.acquire({ value: 0, params: TOKENS.cardActions }),
          o: engine.acquire({ value: targets.o, params: TOKENS.cardFade }),
          s: engine.acquire({ value: targets.s, params: TOKENS.cardScale })
        };
        rows.set(card.id, row);
      }
      row.exiting = exiting;
      if (!exiting && homes.has(card.id)) aimHandle(row.y, homes.get(card.id));
      aimHandle(row.o, targets.o);
      aimHandle(row.s, targets.s);
      if (exiting || card.id !== effectiveFocused) {
        aimHandle(row.a, 0);
      } else if (row.a.t !== 1) {
        row.a.after(ACTION_REVEAL_DELAY, () => {
          const live = rowsRef.current.get(card.id);
          if (live === row && !row.exiting && propsRef.current.focusedId === card.id) aimHandle(row.a, 1);
        });
      }
    }
    renderRows();
  }, [cards, exitingIds, focusedId, renderRows]);

  useEffect(() => {
    const off = engine.onFrame(() => {
      renderRows();
      checkExit();
    });
    renderRows();
    return () => {
      off();
      for (const row of rowsRef.current.values()) releaseRow(row);
      rowsRef.current.clear();
      refs.current.clear();
      committedRef.current.clear();
    };
  }, [renderRows, checkExit]);

  const handleHeadClick = id => {
    if (exitingIds.includes(id)) return;
    setFocusedId(previous => (previous === id ? null : id));
  };

  const exitingSet = new Set(exitingIds);
  const effectiveFocused = exitingSet.size ? null : focusedId;
  const { homes, height } = layoutHomes(cards, exitingIds);

  return (
    <div
      className={styles.deck}
      style={{ height: `${height}px` }}
      data-focus-deck=""
      data-variant={variant}
      data-focused-id={effectiveFocused || ''}
    >
      {cards.map(card => {
        const exiting = exitingSet.has(card.id);
        const focused = effectiveFocused === card.id && !exiting;
        const recessed = Boolean(effectiveFocused) && effectiveFocused !== card.id && !exiting;
        const targets = cardTargets({ id: card.id, focusedId: effectiveFocused, exiting });
        const homeY = homes.get(card.id) ?? 0;
        return (
          <div
            key={card.id}
            ref={el => {
              if (el) refs.current.set(card.id, el);
              else refs.current.delete(card.id);
            }}
            className={`${styles.card}${focused ? ` ${styles.expanded}` : ''}${recessed ? ` ${styles.recessed}` : ''}`}
            data-exp-card=""
            data-card-id={card.id}
            data-exp-expanded={focused ? 'true' : 'false'}
            data-exp-recessed={recessed ? 'true' : 'false'}
            data-exp-exiting={exiting ? 'true' : 'false'}
            inert={exiting || undefined}
            style={{
              transform: `translate3d(0px, ${homeY}px, 0) scale(${targets.s})`,
              opacity: targets.o
            }}
          >
            <button
              type="button"
              className={styles.head}
              data-card-head=""
              aria-expanded={focused}
              onClick={() => handleHeadClick(card.id)}
            >
              <span className={styles.titleRow}>
                <span className={styles.tag} aria-hidden="true" />
                <span className={styles.title}>{card.title}</span>
              </span>
              {card.meta ? <span className={styles.meta}>{card.meta}</span> : null}
            </button>
            <div className={styles.more} data-card-actions="">
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.action}
                  data-card-action="complete"
                  onClick={event => { event.stopPropagation(); propsRef.current.onAction?.('complete', card.id); }}
                >完成</button>
                <button
                  type="button"
                  className={styles.action}
                  data-card-action="archive"
                  onClick={event => { event.stopPropagation(); propsRef.current.onAction?.('archive', card.id); }}
                >归档</button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export { FocusCardHook };
