
const bridge = window.GboardBridge;
const isNative = bridge.isNative;
if (isNative) document.documentElement.dataset.native = '';

export { bridge, isNative };
