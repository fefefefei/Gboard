import { useEffect, useLayoutEffect, useRef } from 'react';
import { bindScrollEdgeFade } from '../../modules/view-effects.js';
import { recordCardId } from '../../modules/record-components.js';
import { FocusCard } from './FocusCard.jsx';
import styles from './OverdueBoard.module.css';

const EMPTY = [];

// Overdue Board 切片：逾期列表复用 Focus Card 的聚焦/退场/动作契约，完成旧项进入归档箱历史。
function OverdueBoard({ records, exitingIds = EMPTY, onExitSettled, onAction, onFocusChange, onTeardown }) {
  const scrollerRef = useRef(null);
  const teardownRef = useRef(onTeardown);
  teardownRef.current = onTeardown;
  useLayoutEffect(() => { bindScrollEdgeFade(scrollerRef.current); }, []);
  useEffect(() => () => teardownRef.current?.(), []);
  const cards = records.map(record => ({ id: recordCardId(record), record, context: 'overdue' }));
  return (
    <div className={`${styles.view} subview-card`} data-module="overdue-board">
      <div className="subview-head"><span className="subview-title overdue-title" data-view-title="">逾期事件</span></div>
      <div className="ex-list-scroll" data-scroll="overdue" ref={scrollerRef}>
        <FocusCard
          listKey="overdue"
          cards={cards}
          exitingIds={exitingIds}
          onExitSettled={onExitSettled}
          onAction={onAction}
          onFocusChange={onFocusChange}
        />
      </div>
    </div>
  );
}

export { OverdueBoard };
