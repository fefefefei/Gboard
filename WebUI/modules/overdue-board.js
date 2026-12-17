import { createElement } from 'react';
import { getBuckets } from './calendar.js';
import { registerFocusLists } from './record-components.js';
import { viewDisposers } from './view-effects.js';
import { mountViewSlot } from '../src/components/viewSlot.js';
import { OverdueBoard } from '../src/components/OverdueBoard.jsx';

// 迁移期挂载桥（#119 收口）：Overdue Board 视角由 React 身份渲染，卡片 DOM 经 RecordCard
// 切片复用 record-components 唯一来源；与旧模板同频整体重建，完成旧项直接归档箱「历史已完成」。
function renderOverdueBoard(container) {
  if (!container || container.nodeType !== 1) return;
  const slot = mountViewSlot(container, createElement(OverdueBoard, { records: getBuckets().overdue }));
  viewDisposers.push(() => slot.dispose());
  registerFocusLists(container);
}

export { renderOverdueBoard };
