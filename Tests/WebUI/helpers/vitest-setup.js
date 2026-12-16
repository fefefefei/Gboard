// React act 需要 JS 环境显式声明测试环境；共享动效引擎按模块单例跨用例复用。
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// React 切片直接引用生产常量（focus-card.js 等），生产模块图在导入期读经典脚本的
// 浏览器边界（原生桥接与 vendor markdown-it）；jsdom 没有这些全局，按非原生环境给
// 最小说替身，形状与 Tests/WebUI/helpers/stub-dom.js 的 windowStub 保持一致。
window.GboardBridge = { isNative: false };
window.markdownit = () => ({ render: source => String(source), enable: () => {}, disable: () => {} });
