import { useLayoutEffect, useRef } from 'react';
import { registerFocusLists } from '../../modules/record-components.js';
import { RecordSection } from './recordCard.jsx';
import './Plans.module.css';

// Plans 切片：计划视角骨架由 React 承载，循环计划与未来事项两个分区复用 RecordSection；
// 卡片动作（停用循环计划 / 编辑）由生产 focusDeck 绑定写入契约，视角只承载渲染。
function Plans({ sections }) {
  const ref = useRef(null);
  useLayoutEffect(() => registerFocusLists(ref.current));
  return (
    <div className="subview-card" data-module="plans" ref={ref}>
      <div className="subview-head"><span className="subview-title">计划</span></div>
      <div className="ex-list-scroll record-sections" data-scroll="plans">
        {sections.map(section => (
          <RecordSection key={section.key} listKey={section.key} label={section.label} records={section.records} context="plans" />
        ))}
      </div>
    </div>
  );
}

export { Plans };
