// 浏览器事件边界助手：测试只按公开 DOM 事件契约驱动组件，不依赖工作台夹具。

export const dispatchPointer = (el, type) =>
  el.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true, cancelable: true }));

// React 的 onPointerLeave 由 pointerout/over 合成，原生适配器直接监听 pointerleave；两者同时派发。
export const leavePointer = el => {
  el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true, relatedTarget: document.body }));
  el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true, cancelable: true }));
};

export const dispatchKey = (el, type, key) =>
  el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));

export const releasePointer = () =>
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true }));

export const buttonScale = el => {
  const raw = el?.style.getPropertyValue('--button-scale');
  const value = raw ? Number.parseFloat(raw) : 1;
  return Number.isFinite(value) ? value : 1;
};
