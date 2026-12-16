---
status: accepted
---

# 统一 Dev Preview 与平铺组件目录

沿用 [ADR-0005](0005-continuous-interaction.md) 的组件边界与交互契约。2026-12-16，维护者在 [#112](https://github.com/fefefefei/Gboard/issues/112) 的双方案实测后确认两项结论：动效边界采用共享 `engine`——薄 Hook 复用共享弹簧句柄、经节点引用直写样式，不把逐帧动效值写入 React state；目录方案采用平铺的 `WebUI/src/components/<Component>.jsx` 加就近 `<Component>.module.css` 的 CSS Modules，不按层分目录。

实测依据（同一组用例、暂停帧泵逐帧推进，数字来自 [#112 实验报告](https://github.com/fefefefei/Gboard/issues/112#issuecomment-7768332838)）：薄 Hook 在运动期间 0 次组件重渲染（Base Button 按压取消 0 次 vs React state 逐帧方案 27 次；Focus Card 跨卡切换 2 次 vs 72 次，逐帧方案各用例 27–84 次），重定目标连续性、退场留存与减弱动态效果的结果与旧实现一致。Vite 产物 Release 7 个文件 326,602 B、Debug 16 个文件 615,021 B（legacy 75 个文件 548,088 B）；原生 Debug 稳态启动约 325ms（legacy 约 337ms）、首轮冷启动 551ms（legacy 1,324ms）。平铺目录的代价是 `verify-architecture.py` 的 `JS_LAYER_RANK` 逐文件登记层号（全量预计 23 条）。React 切片的组件测试由 Vitest 承载，与存量 `node:test` 套件并存。

## 源码同源与 dev-only 边界

**Dev Preview（开发预览）**与 **Component Workbench（组件工作台）**复用生产源码，不维护第二套实现：

- **Web Preview（网页预览）**直接渲染生产 `index.html` 与生产模块；非原生环境经 `GboardBridge.js` 的内存预览适配器提供数据。
- Component Workbench 由生产页面承载（`/workbench` 路由），叠加 dev-only 注入层：React 切片直接导入被测源码渲染；存量模块经生产公开入口进入真实宿主场景，不手搭宿主骨架。
- 工作台壳、夹具、用例脚本与切换条只存在于 Vite 开发服务（`transformIndexHtml` 注入）；Release 构建入口仅含生产 `index.html`，Debug 额外包含原生调色盘，产物不生成 sourcemap。打包自测以白名单拦截源码、sourcemap、工作台与预览外壳泄漏。
- 展示副本、术语不符、反向依赖、绕过共享动效引擎、硬编码弹簧参数与令牌漂移由架构门禁以反例自测拦截。

## 后端同源方向（待子票落地）

浏览器预览当前经 `WebUI/modules/preview-board-adapter.js` 的内存适配器模拟后端命令，与原生 `BoardEngine` 是两套实现，继续演进会产生行为漂移（Web 预览通过、原生成品不一致）。已定方向：从 GboardCore 提取小型本地 Swift 预览服务，只暴露 `BoardEngine` 命令协议，使用临时存储；浏览器 `GboardBridge.js` 在非原生环境改走本地预览服务，原生应用继续走 WKScriptMessageHandler，两端共用同一套命令契约与前端代码；`nativeWindow` 能力在预览中保持明确的不可用结果，不以假实现伪装成功。实现量较大，拆分为独立子票，落地后删除内存适配器的业务实现。
