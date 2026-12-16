// React act 需要 JS 环境显式声明测试环境；共享动效引擎按模块单例跨用例复用。
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
