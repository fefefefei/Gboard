> 迁移快照（2026-12-03）：当前票据为 [GitHub #8](https://github.com/fefefefei/Gboard/issues/8)。后续状态、认领、评论和决定统一维护在 GitHub；以下保留迁移时正文。

# 确定本地存储方案与个人定制配置文件格式

Type: grilling
Status: resolved
Blocked by: 01, 04

## Question

基于 [调研 macOS 桌面层常驻面板与全局呼出机制](./01-research-macos-desktop-panel.md) 与 [细化触发规则与事件的生命周期和最小字段集](./04-grill-event-rule-lifecycle.md)，拍板纯本地单机持久化与个人深度定制架构：
1. **Rule** 与 **Event** 数据的本地存储引擎（如 `SQLite` / `GRDB` / `SwiftData` / 原子写入 JSON 文件）及历史完成记录保留策略；
2. 个人定制配置文件的位置与格式（如 `~/.config/gboard/config.toml` 或 `config.json`），明确可配置项（**Tag** 配色表、面板尺寸与位置锚点、字体与圆角、全局快捷键、动效倍率）及保存后热重载行为；
3. 开机自启（`SMAppService`）与托盘常驻生命周期策略，并评估是否需要新增 ADR。

## Answer

### 1. 本地持久化引擎与保留策略

- **存储引擎与路径**：采用 `SQLite`（通过 `GRDB.swift` 启用 WAL 模式），单一数据库文件位于 `~/Library/Application Support/Gboard/gboard.sqlite`，仅存储纯领域实体——**Rule**、**Event**（含 **Scheduled Event** 与 **Ad-hoc Event**）与 **Tag**（当前对象约束读取 [GLOSSARY.md](../../../GLOSSARY.md)；最终字段由 [10](./10-grill-domain-consistency.md) 收口）。
- **事务与演进**：通过 `GRDB.swift` 显式 ACID 事务保障 **Rule** 编辑同步更新未完成 **Scheduled Event**（保留单次手写 `note`）、**Rule** 归档连带归档未完成实例；删除 **Tag** 后的引用处理必须满足当前必选默认 **Tag** 约束，具体级联策略由 [10](./10-grill-domain-consistency.md) 收口；通过 `DatabaseMigrator` 管理后续表结构迁移。
- **保留与清理**：
  - 已完成 **Event** **永久保留**，绝不自动删除；历史 `reflection` 字段是否保留由 [10](./10-grill-domain-consistency.md) 收口。
  - **Archive Box** 支持随时通过长按安全手势手动彻底清理，并支持按归档时长自动过期彻底清理；**默认值为 `0` 天（不自动清理）**，用户可在 **App Settings** 中按需调整天数。

### 2. 配置边界与取消外部 `config.toml`

- **取消外部配置文件**：彻底取消 `~/.config/gboard/config.toml` 及其目录文件监听、热重载与防回环回写机制，零外部 TOML 依赖，不污染用户主目录 `~/.config/`。
- **原生 `UserDefaults` 承载轻量偏好**：**App Settings** 中的应用级偏好（全局呼出快捷键、**Desktop Board** 位置锚点与边距、外观模式选项、通知检测相关状态、**Archive Box** 自动清理天数）直接使用 macOS 标准 `UserDefaults`（落盘于 `~/Library/Preferences/<bundle-id>.plist`），启动同步可读、零建表迁移，且与 `~/Library/Application Support/Gboard/` 同为 Apple 标准卸载路径，删掉 `.app` 后可按 Bundle ID 彻底清零。
- **深度视觉令牌归源码常量**：字体、圆角、弹簧动效参数、**Tag Picker** 候选色板与预设图标集统一作为 Swift 源码常量维护，低频微调时修改源码重编译生效。

### 3. 零托盘常驻、开机自启与本地签名构建

- **零菜单栏托盘（取消 `NSStatusItem`）**：不创建系统菜单栏图标；所有应用级控制（开机自启开关、退出整个进程、打开应用数据目录、全局快捷键、**Archive Box** 自动清理天数等）统一收口在 **Desktop Board** 的 **App Settings** 视角中。
- **开机自启（`SMAppService.mainApp`）**：在 **App Settings** 内直接读写 `SMAppService.mainApp.status` 作为唯一真相，不在 `UserDefaults` 中重复镜像布尔值，避免与「系统设置 → 登录项」状态漂移。
- **单实例常驻与呼出兜底**：关闭次级视图或按 `Esc` 仅退回桌面层而不退出进程；若桌面被全屏窗口遮挡或快捷键不可用，通过 Spotlight / Raycast 重新启动 `Gboard.app` 触发单实例代理直接将已有 **Desktop Board** 浮出顶层。
- **本地稳定签名与工程脚手架**：此前记录本机已就绪 `Xcode 27.2`、`xcodegen 2.49.0` 与长期本机自签代码签名证书 `"Gboard"`（本次未复核工具和证书，实施前重新检查）；工程采用声明式 `project.yml` + `xcodegen` 生成 `.xcodeproj`（`.xcodeproj` 列入 `.gitignore`），构建产物使用 `"Gboard"` 证书签名并安装至 `/Applications/Gboard.app`，避免 Ad-hoc 重编译变更 `cdhash` 造成 `SMAppService` 登录项与通知权限失配。

### 4. 架构决策记录（ADR）

- 已新增 [采用本地 SQLite、原生 UserDefaults 与零菜单栏托盘单窗口架构](../../../docs/adr/0002-local-sqlite-and-native-prefs-without-tray.md)。

## Comments

- 2026-12-03：保留存储架构决定；Tag 引用策略和 Reflection 字段转交 10，构建细节转交 [12](./12-task-spec-and-implementation-slices.md)。架构已决不代表 Swift 工程、证书或构建脚本已交付。
