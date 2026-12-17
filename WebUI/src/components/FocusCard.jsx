import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { engine, TOKENS } from '../../modules/motion.js';
import { CARD_ACTION_DELAY } from '../../modules/focus-card.js';
import { bindHoldConfirmBtn } from '../../modules/hold-confirm.js';
import { ICONS } from '../../modules/icons.js';
import { getTag } from '../../modules/tag.js';
import { RecordCardHead } from './recordCard.jsx';
import { HoldConfirmation } from './HoldConfirmation.jsx';
import { CARD_HEIGHT, cardTargets, frameSettledHandle, layoutHomes } from './focusCardScene.js';
import styles from './FocusCard.module.css';

const EMPTY = [];
const aimHandle = (handle, target) => { if (handle.t !== target) handle.retarget(target); };
const releaseRow = row => {
  row.bh.release();
  row.x.release();
  row.y.release();
  row.a.release();
  row.o.release();
  row.s.release();
};
const holdSlotProps = kind => ({ [`data-hold-${kind}`]: '' });

// Focus Card 动作集合：与 renderFocusActionsHtml 的语义一一对应（Overview 详情上下文），
// Hold 手势渲染生产 Hold Confirmation（DOM-only），确认会话由宿主经 onAction 两相上抛。
function actionsOf(card, confettiColor) {
  const record = card.record;
  if (!record) return null;
  const isRule = Boolean(record.schedule);
  if (record.completedAt) return [{ kind: 'restore', label: '撤销完成' }];
  return [
    { kind: 'complete', label: '完成打卡', withConfetti: true, confettiColor },
    { kind: 'archive', label: isRule ? '停用循环计划' : record.ruleId ? '跳过这一次' : '归档' },
    { kind: 'edit', label: '编辑' }
  ];
}

// 复用共享 engine 弹簧句柄，每帧经节点引用写入 transform/opacity/宽度/高度，React 只在
// 卡片集合、焦点、退场与布局档位变化时渲染；重定目标全部从当前值与速度继续（C⁰/C¹）。
// 生产卡片（record 路径）承载真实记录内容与 Hold/编辑/恢复动作；舞台路径（title/meta）
// 保持 #116 实验舞台的演示形态与公开接缝。
function FocusCard({ cards, exitingIds = EMPTY, onExitSettled, onAction, onFocusChange, width = 0, listKey = '', compressed = false, ref }) {
  const [focusedId, setFocusedId] = useState(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const rootRef = useRef(null);
  const rowsRef = useRef(new Map());
  const refs = useRef(new Map());
  const committedRef = useRef(new Set());
  const holdMountsRef = useRef(new Map());
  const cwRef = useRef(null);
  const propsRef = useRef({});
  propsRef.current = { cards, exitingIds, focusedId, onExitSettled, onAction, onFocusChange };

  const renderRows = useCallback(() => {
    for (const row of rowsRef.current.values()) {
      const el = refs.current.get(row.id);
      if (!el) continue;
      el.style.height = `${Math.max(36, row.bh.x).toFixed(5)}px`;
      el.style.width = row.cw && row.cw.x ? `${row.cw.x.toFixed(5)}px` : '';
      el.style.transform = `translate3d(${row.x.x.toFixed(5)}px, ${row.y.x.toFixed(5)}px, 0) scale(${row.s.x.toFixed(5)})`;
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
        : frameSettledHandle(row.y) && frameSettledHandle(row.s) && frameSettledHandle(row.bh));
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
    if (exitingSet.size && currentFocused !== null) {
      setFocusedId(null);
      propsRef.current.onFocusChange?.(null);
    }
    // 卡高以真实 DOM 测量为准（.ex-card:not(.rail-card) .ex-head 定高 60px）；替身宿主
    // 读数塌缩为 0 时回落到显式 baseH 或 60，与生产 registerContainer 的测量语义一致。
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
      if (!exitingSet.has(id)) committedRef.current.delete(id);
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
      const exiting = exitingSet.has(card.id);
      const targets = cardTargets({ id: card.id, focusedId: effectiveFocused, exiting });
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
          s: engine.acquire({ value: targets.s, params: TOKENS.cardScale })
        };
        rows.set(card.id, row);
      }
      row.exiting = exiting;
      row.baseH = card.baseH ?? row.baseH;
      row.cw = cwRef.current;
      const home = layout.homes.get(card.id);
      if (!exiting && home && !home.divider) {
        aimHandle(row.x, home.x);
        aimHandle(row.y, home.y);
        aimHandle(row.bh, row.baseH);
      }
      aimHandle(row.o, targets.o);
      aimHandle(row.s, targets.s);
      if (exiting || card.id !== effectiveFocused) {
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
  }, [cards, exitingIds, focusedId, width, measuredWidth, compressed, renderRows]);

  // 生产 registerContainer 的动作绑定路径：Hold 手势复用生产 bindHoldConfirmBtn，编辑与
  // 恢复按钮由宿主动作上抛；新卡绑一次、随行销毁，不随重渲染重复绑定。
  useLayoutEffect(() => {
    for (const card of cards) {
      const el = refs.current.get(card.id);
      if (!el || !card.record || holdMountsRef.current.has(card.id)) continue;
      const actions = actionsOf(card, getTag(card.record.tagId).color);
      const destroys = [];
      for (const action of actions ?? []) {
        if (action.kind === 'complete' || action.kind === 'archive') {
          const button = el.querySelector(`[data-hold-${action.kind}] button`);
          if (!button) continue;
          const mount = bindHoldConfirmBtn(button, {
            withConfetti: action.withConfetti ?? false,
            confettiColor: action.confettiColor ?? null,
            onConfirm: () => propsRef.current.onAction?.(card.id, action.kind, 'confirm'),
            onFeedbackEnd: () => propsRef.current.onAction?.(card.id, action.kind, 'feedback-end')
          });
          if (mount) destroys.push(() => mount.destroy());
        }
        if (action.kind === 'edit' || action.kind === 'restore') {
          const button = el.querySelector(`[data-card-${action.kind}]`);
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
      checkExit();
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
  }, [renderRows, checkExit]);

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

  // 点击空白收起与生产组合根同语义：聚焦态存在且点击目标不在展开卡内时收起。
  useEffect(() => {
    const onDocClick = event => {
      if (!propsRef.current.focusedId) return;
      const expanded = rootRef.current?.querySelector('.ex-card.expanded');
      if (expanded?.contains(event.target)) return;
      setFocusedId(null);
      propsRef.current.onFocusChange?.(null);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  // 聚焦滚动定位与生产 setFocused 一致：需要时滚动到卡底/卡顶（reduceMotion 走 auto）。
  useLayoutEffect(() => {
    if (!focusedId) return;
    const el = refs.current.get(focusedId);
    const scroller = el?.closest('.ex-list-scroll');
    const row = rowsRef.current.get(focusedId);
    if (!el || !scroller || !row) return;
    const needBottom = row.y.t + row.baseH + 12;
    const visBottom = scroller.scrollTop + scroller.clientHeight;
    if (needBottom > visBottom) {
      scroller.scrollTo({ top: Math.max(0, needBottom - scroller.clientHeight), behavior: engine.reduceMotion ? 'auto' : 'smooth' });
    } else if (row.y.t < scroller.scrollTop) {
      scroller.scrollTo({ top: Math.max(0, row.y.t - 4), behavior: engine.reduceMotion ? 'auto' : 'smooth' });
    }
  }, [focusedId]);

  // 只读运动观察与受控收起：inspect 与生产 focusDeck.inspect 同语义；collapse 供宿主
  // 编排（换栏前收起、外部状态对齐）同步收起当前聚焦态。
  useImperativeHandle(ref, () => ({
    inspect(id) {
      const row = rowsRef.current.get(id);
      return row ? { a: row.a, o: row.o, s: row.s, x: row.x, y: row.y, bh: row.bh } : null;
    },
    collapse() {
      const previous = propsRef.current.focusedId;
      setFocusedId(null);
      if (previous) propsRef.current.onFocusChange?.(null);
    }
  }), []);

  const handleHeadClick = (id, event) => {
    if (exitingIds.includes(id)) return;
    event.stopPropagation();
    const next = focusedId === id ? null : id;
    setFocusedId(next);
    propsRef.current.onFocusChange?.(next);
  };

  const exitingSet = new Set(exitingIds);
  const effectiveFocused = exitingSet.size ? null : focusedId;
  const measureInput = cards.map(card => (card.divider ? card : { ...card, baseH: card.baseH ?? CARD_HEIGHT }));
  const layout = layoutHomes(measureInput, exitingIds, { width: width || measuredWidth, compressed });

  return (
    <div
      ref={rootRef}
      className="ex-list"
      style={{ minHeight: `${Math.ceil(layout.height)}px` }}
      data-focus-deck=""
      data-list={listKey || undefined}
      data-focused-id={effectiveFocused || ''}
    >
      {cards.map(card => {
        if (card.divider) {
          const y = layout.homes.get(card.id)?.y ?? 0;
          return (
            <div
              key={card.id}
              className="tier-divider"
              style={{ transform: `translateY(${y}px)` }}
              role="separator"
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
        const actions = actionsOf(card, record ? getTag(record.tagId).color : null);
        return (
          <div
            key={card.id}
            ref={el => {
              if (el) refs.current.set(card.id, el);
              else refs.current.delete(card.id);
            }}
            className={`ex-card${focused ? ' expanded' : ''}${recessed ? ' recessed' : ''}`}
            data-exp-card=""
            data-card-id={card.id}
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
            {record ? (
              <RecordCardHead
                record={record}
                context={card.context ?? 'overview'}
                headProps={{
                  'aria-expanded': focused,
                  onClick: event => handleHeadClick(card.id, event)
                }}
              />
            ) : (
              <button
                type="button"
                className={`${styles.head} ex-head`}
                data-card-head=""
                aria-expanded={focused}
                onClick={event => handleHeadClick(card.id, event)}
              >
                <span className="card-title-row">
                  <span className="card-title">{card.title}</span>
                </span>
                {card.meta ? <span className="card-time">{card.meta}</span> : null}
              </button>
            )}
            <div className="ex-more" data-card-actions="">
              <div className="ex-actions">
                {record
                  ? (actions ?? []).map(action => {
                    if (action.kind === 'complete' || action.kind === 'archive') {
                      return (
                        <span key={action.kind} {...holdSlotProps(action.kind)} style={{ display: 'contents' }}>
                          <HoldConfirmation
                            variant={action.kind === 'complete' ? 'complete' : 'archive'}
                            label={action.label}
                            confettiColor={action.confettiColor ?? null}
                          />
                        </span>
                      );
                    }
                    return (
                      <button
                        key={action.kind}
                        type="button"
                        className="sym-btn lg"
                        data-card-edit={action.kind === 'edit' ? '' : undefined}
                        data-card-restore={action.kind === 'restore' ? '' : undefined}
                        aria-label={action.label}
                        // biome-ignore lint/security/noDangerouslySetInnerHtml: 图标字符串来自仓库内 icons.js 单一来源，与生产模板同源注入
                        dangerouslySetInnerHTML={{ __html: action.kind === 'edit' ? ICONS.edit : ICONS.undo }}
                      />
                    );
                  })
                  : (
                    <>
                      <button
                        type="button"
                        className="sym-btn lg"
                        data-card-action="complete"
                        onClick={event => { event.stopPropagation(); propsRef.current.onAction?.('complete', card.id); }}
                      >完成</button>
                      <button
                        type="button"
                        className="sym-btn lg"
                        data-card-action="archive"
                        onClick={event => { event.stopPropagation(); propsRef.current.onAction?.('archive', card.id); }}
                      >归档</button>
                    </>
                  )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export { FocusCard };
