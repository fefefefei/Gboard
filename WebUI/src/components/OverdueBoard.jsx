import { useLayoutEffect, useRef } from 'react';
import { registerFocusLists } from '../../modules/record-components.js';
import { RecordCard } from './recordCard.jsx';
import './OverdueBoard.module.css';

// Overdue Board 切片：逾期视角骨架由 React 承载，卡片复用 RecordCard；完成旧项经
// Hold-to-Complete 提交后由写入契约与归档箱「历史已完成」衔接，运动由生产 focusDeck 编排。
function OverdueBoard({ records }) {
  const ref = useRef(null);
  useLayoutEffect(() => registerFocusLists(ref.current));
  return (
    <div className="subview-card" data-module="overdue-board" ref={ref}>
      <div className="subview-head"><span className="subview-title overdue-title">逾期事件</span></div>
      <div className="ex-list-scroll" data-scroll="overdue">
        <div className="ex-list" data-list="overdue">
          {records.map(record => <RecordCard key={record.id} record={record} context="overdue" />)}
        </div>
      </div>
    </div>
  );
}

export { OverdueBoard };
