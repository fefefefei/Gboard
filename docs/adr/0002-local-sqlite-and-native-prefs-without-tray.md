---
status: accepted
---

# 采用本地 SQLite、原生 UserDefaults 与零菜单栏托盘单窗口架构

Gboard 面向 macOS 个人纯本地日常使用，需要显式 ACID 事务保障 **Rule**、**Event** 与 **Tag** 级联一致性，同时保持系统目录洁净与菜单栏零图标常驻。因此决定采用 `SQLite`（`GRDB.swift` WAL 模式）存于 `~/Library/Application Support/Gboard/gboard.sqlite` 承载纯领域数据、原生 `UserDefaults` 承载 **App Settings** 轻量偏好，并取消外部 `config.toml` 与 `NSStatusItem` 菜单栏托盘，将所有应用级控制收口至单窗口 **App Settings**。

## Considered Options

- **`SwiftData`**：底层绑定 CoreData 黑盒表结构与主线程上下文，不利于显式编写 **Rule** 变更/归档级联事务、后台 `DispatchWallTime` 调度读写以及直接查看/备份本地历史数据。
- **外部 `~/.config/gboard/config.toml` + 目录监听热重载**：`~/.config/` 属 Linux/CLI 习惯而非 macOS GUI 标准路径；在单窗口 **App Settings** 已收纳应用偏好且几乎无外部手改需求的条件下，会引入双数据源同步、TOML 解析依赖、防回环写回与报错展示等额外复杂度。
- **将运行数据写入 `Gboard.app` Bundle 或把应用偏好塞入 `gboard.sqlite`**：运行时写入 `.app` 内部会破坏代码签名密封并导致重编译覆盖清空历史数据；把偏好塞入 SQLite 仍无法消除 AppKit 自动生成的 `~/Library/Preferences/<bundle-id>.plist`，反而增加启动前数据库初始化耦合，并让业务数据备份夹带本机窗口与快捷键偏好。
- **常驻 `NSStatusItem` 菜单栏托盘**：违背极简系统菜单栏偏好，且与单窗口 **App Settings** 内的应用控制项重复。

## Consequences

- 运行期持久化文件严格收敛在 macOS 标准双路径（`~/Library/Application Support/Gboard/gboard.sqlite` 与 `~/Library/Preferences/<bundle-id>.plist`），领域数据备份纯净，删除 `.app` 后可按 Bundle ID 一键彻底清理且不污染 `~/.config/`。
- 上述路径只属于正式身份 `com.fefefefei.Gboard`。Debug 构建使用开发身份 `com.fefefefei.Gboard.dev`，数据目录随身份变为 `~/Library/Application Support/Gboard-Dev/`，偏好域随 Bundle ID 自然分离；身份到目录名的映射以 `Sources/GboardSystem/BoardIdentity.swift` 为唯一来源，不依赖环境变量（[#39](https://github.com/fefefefei/Gboard/issues/39)）。
- `gboard.sqlite` 落盘最终边界：内置受保护默认 **Tag**（ID `"default"`），`rules.tag_id` 与 `events.tag_id` 为 `NOT NULL` 外键，删除自定义 **Tag** 时在同一事务内回迁至 `"default"`；其余表字段与 **Rule** / **Event** 的状态机细则以 `Sources/GboardCore/BoardEngine.swift` 为唯一实现，领域语义见 [GLOSSARY.md](../../GLOSSARY.md)，本决策不再重复。
- **Archive Box** 的存储边界：「历史已完成」以 `completed_at IS NOT NULL` 判定，豁免自动清理周期（`archivePurgeDays`），仅在用户手动彻底清理（逐条，或长按清空按钮整箱清空）时删除；两区的领域语义与恢复行为同样以 `GLOSSARY.md` 的 **Archive Box** 词条和 `BoardEngine.swift` 为准。
- 字体、圆角、弹簧动效参数及全部视觉令牌随 [ADR-0003](./0003-appkit-host-with-wkwebview-ui.md) 确定的内置 WebUI 资源统一演进，不提供外部文本热重载；v0.1 曾在 **Tag Picker** 持久化 `tagPaletteColors: [String]`，v0.2 改用原位色球交互后废弃 `tagPaletteColors`（清理偏好与桥接接口，升级后静默忽略旧 plist 残留键），窗口位置/尺寸、快捷键、显示器选择、外观与归档清理周期继续持久化于原生 `UserDefaults`。
- 无菜单栏图标时需实现单实例重开浮出兜底（通过 Spotlight / Raycast 启动 `Gboard.app` 唤醒并浮出已有 **Desktop Board**）；工程采用 `xcodegen`（`project.yml`）配合本机自签代码签名证书 `"Gboard"` 构建并安装至 `/Applications/Gboard.app`，保障 `SMAppService.mainApp` 开机自启与 `UNUserNotificationCenter` 通知权限在重编译后保持稳定。
