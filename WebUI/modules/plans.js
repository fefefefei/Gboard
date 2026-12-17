import { createElement } from 'react';
import { boardState } from './state.js';
import { getBuckets } from './calendar.js';
import { registerFocusLists } from './record-components.js';
import { viewDisposers } from './view-effects.js';
import { mountViewSlot } from '../src/components/viewSlot.js';
import { Plans } from '../src/components/Plans.jsx';

// 迁移期挂载桥（#119 收口）：Plans 视角由 React 身份渲染，分区与卡片 DOM 经 RecordCard
// 切片复用 record-components 唯一来源；与旧模板同频整体重建，运动身份由 focusDeck 迁移。
function renderPlans(container) {
  if (!container || container.nodeType !== 1) return;
  const slot = mountViewSlot(container, createElement(Plans, {
    sections: [
      { key: 'rules', label: '循环计划', records: boardState.store.buckets.plansRules },
      { key: 'future', label: '未来事项', records: getBuckets().plansEvents }
    ]
  }));
  viewDisposers.push(() => slot.dispose());
  registerFocusLists(container);
}

export { renderPlans };
