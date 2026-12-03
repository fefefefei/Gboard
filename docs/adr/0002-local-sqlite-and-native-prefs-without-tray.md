---
status: accepted
---

# 采用本地 SQLite、原生 UserDefaults 与零菜单栏托盘单窗口架构

Gboard 面向 macOS 个人纯本地日常使用，需要显式 ACID 事务保障 **Rule**、**Event** 与 **Tag** 级联一致性，同时保持系统目录洁净与菜单栏零图标常驻。因此决定采用 `SQLite`（`GRDB.swift` WAL 模式）存于 `~/Library/Application Support/Gboard/gboard.sqlite` 承载纯领域数据、原生 `UserDefaults` 承载 **App Settings** 轻量偏好、Swift 源码常量管理深度视觉与动效令牌，并取消外部 `config.toml` 与 `NSStatusItem` 菜单栏托盘，将所有应用级控制收口至单窗口 **App Settings**。

## Considered Options

- **`SwiftData`**：底层绑定 CoreData 黑盒表结构与主线程上下文，不利于显式编写 **Rule** 变更/归档级联事务、后台 `DispatchWallTime` 调度读写以及直接查看/备份本地历史数据。
- **外部 `~/.config/gboard/config.toml` + 目录监听热重载**：`~/.config/` 属 Linux/CLI 习惯而非 macOS GUI 标准路径；在单窗口 **App Settings** 已收纳应用偏好且几乎无外部手改需求的条件下，会引入双数据源同步、TOML 解析依赖、防回环写回与报错展示等额外复杂度。
- **将运行数据写入 `Gboard.app` Bundle 或把应用偏好塞入 `gboard.sqlite`**：运行时写入 `.app` 内部会破坏代码签名密封并导致重编译覆盖清空历史数据；把偏好塞入 SQLite 仍无法消除 AppKit 自动生成的 `~/Library/Preferences/<bundle-id>.plist`，反而增加启动前数据库初始化耦合，并让业务数据备份夹带本机窗口与快捷键偏好。
- **常驻 `NSStatusItem` 菜单栏托盘**：违背极简系统菜单栏偏好，且与单窗口 **App Settings** 内的应用控制项重复。

## Consequences

- 运行期持久化文件严格收敛在 macOS 标准双路径（`~/Library/Application Support/Gboard/gboard.sqlite` 与 `~/Library/Preferences/<bundle-id>.plist`），领域数据备份纯净，删除 `.app` 后可按 Bundle ID 一键彻底清理且不污染 `~/.config/`。
- `gboard.sqlite` 落盘最终边界：内置受保护默认 **Tag**（ID `"default"`），`rules.tag_id` 与 `events.tag_id` 为 `NOT NULL` 外键（删除自定义 **Tag** 时事务回迁至 `"default"`）；`rules` 在 **Plans（计划视角）** 显式展示与管理（支持 `schedule.time` 可选、默认全天、按需通过 `remindTime` 开启提醒），编辑 **Rule** 时事务同步更新未单独修改的 `open` 实例（`instance_edited = 0`），而在 **Overview** 编辑循环实例时仅更新该实例并标记 `instance_edited = 1`；在 **Plans** 归档 **Rule** 会停用规则并归档关联未完实例，在 **Overview** 归档当日循环实例仅归档该实例并跳过当日，彻底删除循环实例则将对应日期记入规则的 `skipped_days` 防止再生。
- **Archive Box** 拆分为「已停用 / 已归档」与「历史已完成」（`completed_at IS NOT NULL`）两区：前者受自动清理周期（`archivePurgeDays`，默认 `0` 表示仅手动）约束，后者永久保留且豁免自动清理；恢复已逾期未完成事件时写入 `reopened_on`（当天日期）使其当日回到 **Overview** 今日待办并在跨日后重新判逾期。
- 字体、圆角、弹簧动效参数及全部视觉令牌随 [ADR-0003](./0003-appkit-host-with-wkwebview-ui.md) 确定的内置 WebUI 资源统一演进，不提供外部文本热重载；用户在 **Tag Picker** 新增与删除的自定义调色板色值（`tagPaletteColors: [String]`）以及窗口位置/尺寸、快捷键、显示器选择、外观与归档清理周期持久化于原生 `UserDefaults`。
- 无菜单栏图标时需实现单实例重开浮出兜底（通过 Spotlight / Raycast 启动 `Gboard.app` 唤醒并浮出已有 **Desktop Board**）；工程采用 `xcodegen`（`project.yml`）配合本机自签代码签名证书 `"Gboard"` 构建并安装至 `/Applications/Gboard.app`，保障 `SMAppService.mainApp` 开机自启与 `UNUserNotificationCenter` 通知权限在重编译后保持稳定。
