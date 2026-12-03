> 迁移快照（2026-12-03）：当前票据为 [GitHub #12](https://github.com/fefefefei/Gboard/issues/12)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 汇总最终 MVP 规格与原生实现任务切片

Type: task
Status: open
Blocked by: 06, 07, 09, 10, 11

## Question

全部产品迷雾收口后，将有效决定汇总为 `.scratch/gboard-mvp/spec.md`，并生成正式实现可依次执行的任务。当前仅有 HTML 原型，尚无 Swift 工程、`project.yml`、构建安装脚本或已安装应用的交付证据。

## 交付范围

- spec 通过上下文指针引用 GLOSSARY、CODING_STANDARDS、ADR 和有效票据，明确首版范围、状态模型、提醒、单窗口交互与验收条件。
- 按实际依赖新增单文件实现票，覆盖原生窗口壳、领域存储与迁移、Rule 调度、通知与 Dynamic Island、共享 UI 与动效、App Settings、构建安装和验收。任务切片不等于开始生产实现。
- 明确最低系统版本、Bundle Identifier、`xcodegen` 工程生成、依赖版本、稳定证书选择、构建签名、安装路径、重编译升级与失败回退。既有方向读取 [ADR-0002](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md)；原票所述本机工具和证书须执行时重新核验。
- 将浏览器原型验收与原生实机验收分开。原生验收覆盖窗口层级、Space/全屏/Stage Manager、快捷键和焦点、系统权限、休眠补发、持久化、开机自启和显示器变化。

## 完成条件

所有依赖均为 `resolved`；spec 存在且无未决产品问题；实现票具有明确范围、依赖和可检查的完成条件；地图索引及本地链接校验通过。全部决策经用户确认后，再按 Destination 进入正式生产实现。
