// React act 需要 JS 环境显式声明测试环境；共享动效引擎按模块单例跨用例复用。
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// React 切片直接引用生产常量（focus-card.js 等），生产模块图在导入期读经典脚本的
// 浏览器边界（原生桥接与 vendor markdown-it）；jsdom 没有这些全局，按非原生环境给
// 最小说替身，形状与 Tests/WebUI/helpers/stub-dom.js 的 windowStub 保持一致。
window.GboardBridge = { isNative: false };
window.markdownit = () => ({ render: source => String(source), enable: () => {}, disable: () => {} });

// ResizeObserver 是系统边界（浏览器封装）：jsdom 未实现，生产 mountGooSplit 直接构造；
// 无回调的最小替身保持与无观察者等价的行为，供 Magical Reveal 切片在 jsdom 下挂载。
globalThis.ResizeObserver ??= class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// WAAPI 是系统边界（系统动画封装）：jsdom 未实现 Element.animate/getAnimations。
// 生产模块（读数滑动条带、铃铛波纹、日历指针等）以一次性样式过渡调用 animate；
// 替身在微任务末触发 onfinish 并允许 cancel，与「过渡立即完成」等价，不承载断言。
if (!Element.prototype.animate) {
  Element.prototype.animate = function animate(keyframes, options) {
    const animation = {
      cancel() {},
      finish() {},
      finished: Promise.resolve()
    };
    queueMicrotask(() => { animation.onfinish?.(); });
    return animation;
  };
}
if (!Element.prototype.getAnimations) {
  Element.prototype.getAnimations = function getAnimations() {
    return [];
  };
}

// 滚动是浏览器视口能力：jsdom 未实现 Element.scrollTo；聚焦卡的滚动定位走生产
// focusDeck 公开路径，替身吞掉调用即与「滚动发生在真实视口」等价，不承载断言。
Element.prototype.scrollTo ??= function scrollTo() {};
