import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

// 迁移期挂载桥（#119 收口）：legacy 渲染点临时挂 React 根。flushSync 保证挂载/重渲染
// 返回后，宿主的测量、场景查询与 registerFocusLists 看到已提交 DOM；重渲染可整体重建
// （dispose → mount）或经 render 投影 props。结构化替身宿主（直测）没有 React 渲染面：
// 非真实元素返回无操作桥，与 Tag 槽位守卫同类。
function mountViewSlot(container, element) {
  if (!container || container.nodeType !== 1) return { render() {}, dispose() {} };
  const root = createRoot(container);
  const render = next => flushSync(() => { root.render(next ?? element); });
  render();
  return {
    render,
    dispose() {
      root.unmount();
      container.textContent = '';
    }
  };
}

export { mountViewSlot };
