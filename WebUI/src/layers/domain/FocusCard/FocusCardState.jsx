import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { engine, TOKENS } from '../../../../modules/motion.js';
import { ACTION_REVEAL_DELAY, cardTargets, layoutHomes } from '../../../shared/focusScene.js';
import { createSpring, frameSettled, retargetSpring, stepSpring } from '../../../shared/motionReact.js';
import styles from './FocusCard.module.css';

const EMPTY = [];
const SPRING_KEYS = ['y', 'a', 'o', 's'];

// React state 逐帧驱动实现：弹簧积分结果每帧写入 React state 并重新渲染组件，
// DOM 样式由 JSX 派生；不使用 engine.acquire 句柄与节点引用直写。
function FocusCardState({ cards, exitingIds = EMPTY, onExitSettled, onAction, variant = 'state' }) {
  const [focusedId, setFocusedId] = useState(null);
  const [motionState, setMotionState] = useState({});
  const rowsRef = useRef(new Map());
  const committedRef = useRef(new Set());
  const propsRef = useRef({ cards, exitingIds, focusedId, onExitSettled, onAction });
  propsRef.current = { cards, exitingIds, focusedId, onExitSettled, onAction };

  const snapshot = useCallback(() => {
    const next = {};
    for (const row of rowsRef.current.values()) {
      next[row.id] = {
        y: row.y.value,
        a: row.a.value,
        o: row.o.value,
        s: row.s.value
      };
    }
    return next;
  }, []);

  const checkExit = useCallback(() => {
    const { exitingIds: ids, onExitSettled: settle } = propsRef.current;
    const pending = ids.filter(id => !committedRef.current.has(id));
    if (!pending.length) return;
    let ready = true;
    for (const row of rowsRef.current.values()) {
      ready = ready && (row.exiting
        ? frameSettled(row.o) && frameSettled(row.s)
        : frameSettled(row.y) && frameSettled(row.s));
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
    const removed = [];
    for (const id of [...rows.keys()]) {
      if (!currentCards.some(card => card.id === id)) {
        rows.delete(id);
        removed.push(id);
      }
    }
    if (removed.length) {
      setMotionState(previous => {
        const next = { ...previous };
        removed.forEach(id => delete next[id]);
        return next;
      });
    }
    for (const card of currentCards) {
      const exiting = exitingSet.has(card.id);
      const targets = cardTargets({ id: card.id, focusedId: effectiveFocused, exiting });
      let row = rows.get(card.id);
      if (!row) {
        row = {
          id: card.id,
          exiting,
          y: createSpring({ value: homes.get(card.id) ?? 0, params: TOKENS.cardPosition }),
          a: createSpring({ value: 0, params: TOKENS.cardActions }),
          o: createSpring({ value: targets.o, params: TOKENS.cardFade }),
          s: createSpring({ value: targets.s, params: TOKENS.cardScale }),
          revealTimers: []
        };
        rows.set(card.id, row);
        continue;
      }
      row.exiting = exiting;
      if (!exiting && homes.has(card.id) && row.y.target !== homes.get(card.id)) retargetSpring(row.y, homes.get(card.id));
      if (row.o.target !== targets.o) retargetSpring(row.o, targets.o);
      if (row.s.target !== targets.s) retargetSpring(row.s, targets.s);
      if (exiting) {
        row.revealTimers.length = 0;
        if (row.a.target !== 0) retargetSpring(row.a, 0);
      } else if (card.id !== effectiveFocused) {
        if (row.a.target !== 0) retargetSpring(row.a, 0);
      } else if (row.a.target !== 1) {
        row.revealTimers.push({ at: engine.clock + ACTION_REVEAL_DELAY, revision: row.a.revision });
      }
    }
  }, [cards, exitingIds, focusedId]);

  useEffect(() => {
    const off = engine.onFrame(dt => {
      const rows = rowsRef.current;
      let touched = false;
      const now = engine.clock;
      for (const row of rows.values()) {
        if (row.revealTimers.length) {
          for (let i = row.revealTimers.length - 1; i >= 0; i -= 1) {
            const timer = row.revealTimers[i];
            if (now < timer.at) continue;
            row.revealTimers.splice(i, 1);
            if (timer.revision !== row.a.revision) continue;
            if (propsRef.current.focusedId === row.id && !row.exiting && row.a.target !== 1) {
              retargetSpring(row.a, 1);
            }
          }
        }
        for (const key of SPRING_KEYS) {
          const spring = row[key];
          if (!spring.active) continue;
          stepSpring(spring, dt, engine.reduceMotion);
          touched = true;
        }
      }
      if (touched) setMotionState(snapshot());
      checkExit();
    });
    return () => {
      off();
      rowsRef.current.clear();
      committedRef.current.clear();
    };
  }, [snapshot, checkExit]);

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
        const live = motionState[card.id];
        const y = live ? live.y : homeY;
        const s = live ? live.s : targets.s;
        const o = live ? live.o : targets.o;
        const a = live ? live.a : 0;
        const actionsInteractive = focused && !exiting && a > 0.25;
        return (
          <div
            key={card.id}
            className={`${styles.card}${focused ? ` ${styles.expanded}` : ''}${recessed ? ` ${styles.recessed}` : ''}`}
            data-exp-card=""
            data-card-id={card.id}
            data-exp-expanded={focused ? 'true' : 'false'}
            data-exp-recessed={recessed ? 'true' : 'false'}
            data-exp-exiting={exiting ? 'true' : 'false'}
            inert={exiting || undefined}
            style={{
              transform: `translate3d(0px, ${y.toFixed(5)}px, 0) scale(${s.toFixed(5)})`,
              opacity: Math.max(0, Math.min(1, o)).toFixed(5),
              pointerEvents: exiting ? 'none' : 'auto'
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
            <div
              className={styles.more}
              data-card-actions=""
              style={{
                opacity: Math.max(0, Math.min(1, a)).toFixed(5),
                transform: `translateX(${((1 - a) * 10).toFixed(5)}px)`,
                pointerEvents: actionsInteractive ? 'auto' : 'none'
              }}
            >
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

export { FocusCardState };
