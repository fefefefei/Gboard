# Gboard

面向 macOS 的个人事件桌面看板。AppKit `NSPanel` 承载离线 `WKWebView`，领域数据存入 SQLite WAL，应用偏好存入 `UserDefaults`。

## 发布

[`v.0.1`](https://github.com/fefefefei/Gboard/releases/tag/v.0.1) 为 Gboard MVP 的首个发布版本。用户于 2026-12-04 确认整体验收；后续问题请在 [GitHub Issues](https://github.com/fefefefei/Gboard/issues) 新建票据。

## 目录与数据边界

```text
Gboard/
├── Sources/                      原生源码（唯一）：GboardApp、GboardCore、GboardSystem
├── WebUI/                        界面源码（唯一）：index.html、modules/、styles/、vendor/
├── Tests/                        XCTest：领域引擎、系统服务、多屏定位、桥接、WebKit 集成
├── scripts/                      入口脚本与脚本测试（见下表）
├── .githooks/                    版本化的本地 Git 钩子
├── .github/                      GitHub Actions 与 PR 模板
├── docs/                         ADR、代理协作约定、测试说明、历史调研
├── project.yml                   XcodeGen 工程定义；Gboard.xcodeproj/ 由它生成，不入库
├── 启动开发版.command             Finder 双击启动开发版
└── build/                        本机构建工作台，不入库
    ├── dev/DerivedData/          开发版 Debug 构建
    ├── test/DerivedData/         测试宿主 Debug 构建（XCTest 专用）
    ├── test/logs/xctest.log      最近一次 XCTest 完整输出
    ├── release/                  候选正式包：ZIP、SHA256SUMS、构建元数据
    ├── backups/                  安装前的旧包备份
    └── .locks/                   并发锁

~/Library/Application Support/
├── Gboard/gboard.sqlite          正式数据：仅 com.fefefefei.Gboard 读写
└── Gboard-Dev/gboard.sqlite      开发数据：仅 com.fefefefei.Gboard.dev 读写
~/Library/Preferences/
├── com.fefefefei.Gboard.plist        正式偏好
└── com.fefefefei.Gboard.dev.plist    开发偏好
```

正式版与开发版是两个应用身份，数据目录按身份自动区分，不依赖环境变量：

| 构建 | 应用身份 | 显示名 | 数据目录 | 偏好 |
| --- | --- | --- | --- | --- |
| Release | `com.fefefefei.Gboard` | Gboard | `Application Support/Gboard` | `com.fefefefei.Gboard.plist` |
| Debug | `com.fefefefei.Gboard.dev` | Gboard Dev | `Application Support/Gboard-Dev` | `com.fefefefei.Gboard.dev.plist` |
| 测试宿主 | `com.fefefefei.Gboard.test` | Gboard Dev | 不创建 | 不写入 |

测试宿主在检测到 XCTest 时直接返回，不打开任何数据目录。身份到数据目录名的映射只有一个来源：`Sources/GboardSystem/BoardIdentity.swift`。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `Sources/` | 原生代码：`GboardApp`（`NSPanel` 桌面壳、`WKWebView` 宿主与 `GboardBridge`）、`GboardCore`（`BoardEngine` 领域引擎）、`GboardSystem`（`BoardIdentity` 身份与数据目录、全局快捷键、多屏定位、通知与偏好） |
| `WebUI/` | 生产界面源码：`index.html`（入口）、`modules/`（ES Modules）、`styles/`（样式）、`GboardBridge.js`（原生消息适配）与 `vendor/`（离线第三方脚本）；`GboardBridge.test.cjs` 是它的 Node 测试，不打包 |
| `Tests/` | XCTest：领域引擎、系统服务、多屏定位、身份映射、桥接编解码，以及加载打包后 WebUI 的 `WKWebView` 集成测试 |
| `scripts/` | `test.sh`（分层测试入口）、`run-dev.sh`（开发进程）、`package-release.sh`（候选正式包）、`install-release.sh`（安装候选包）、`build-core.sh`（共享内核）、`preview.py`（浏览器预览）、`verify-source.py`（模块与离线资源检查）、`webui_resources.py`（资源复制）与对应测试 |
| `.githooks/`、`.github/` | 本地 Git 钩子、远端 CI 与 PR 模板；启用方式与协作规则见 [开发流程](docs/development.md) |
| `docs/` | `adr/` 架构决策、`agents/` 代理协作约定、`testing.md` 测试说明、`research/` 历史调研、`release-notes-template.md` 发布说明模板、`mvp-verification.md` 验证记录 |
| `project.yml` | XcodeGen 工程定义；`Gboard.xcodeproj/` 由它生成，不入库 |

生产源码只有 `Sources/` 与 `WebUI/`。构建时 `project.yml` 的 `Package Offline WebUI` 脚本按 `scripts/webui-resources.txt` 复制全部运行资源到应用包的 `Contents/Resources/WebUI/`，保留模块的相对路径；测试文件不打包。`Gboard.xcodeproj/`、`build/` 与 `.build/` 是本机构建产物，已被 `.gitignore` 忽略。

## 测试

唯一入口为 `bash scripts/test.sh`。分层、修改面选择、测试工作台、并发锁与日志位置见 [docs/testing.md](docs/testing.md)。

## 开发流程

开始开发、提交、推送或处理 PR 前，阅读 [docs/development.md](docs/development.md)。

## 构建

需要 macOS 15+、Xcode、xcodegen、Node.js，以及可访问 GitHub 的 Swift Package Manager。依赖为 GRDB.swift 7.x。`build-core.sh` 会在需要时自动生成工程，也可以手动生成：

```sh
xcodegen generate --spec project.yml
```

## WebUI 模块边界

`modules/app.js` 负责启动、顶栏事件与预览控制，并显式装配组件需要的视角切换、编辑器打开与刷新回调。组件不反向导入视角管理器；原生消息订阅在组件装配完成后建立，模块导入图保持无环。`state.js` 持有领域快照、视角状态和原生同步状态；`tag.js` 负责 Tag 查询与图标呈现，`calendar.js` 负责事件分桶与内存预览的日期推进，`native-state.js` 负责原生权威快照与命令往返，`preview-store.js` 提供内存种子与模拟时钟。

`motion.js` 是弹簧参数与逐帧引擎的唯一来源。`focus-card.js`、`perspective-dock.js`、`hold-confirm.js`、`alert-switch.js`、`tag-picker.js` 与共享控件各自承载对应交互；六个视角的渲染入口独立，`desktop-board.js` 统一管理视角切换与过渡。`styles/` 按对应职责拆分，入口的加载顺序保留原有 CSS 层叠关系。

`Esc` 分层关闭由 `view-effects.js` 的临时态栈承接：快捷键录制、Tag Picker 选色/选图标与 Alert Switch 的可折叠设置卡片在打开时登记、关闭时注销；`app.js` 在捕获阶段先把 `Esc` 交给栈顶临时态，栈空时才关闭次级视角。

增加运行资源时，同步更新 `scripts/webui-resources.txt`。`verify-source.py` 校验清单、全部 JavaScript 语法、模块循环依赖、引用与导出、样式引用及离线资源；可追加构建包内的 WebUI 路径，逐文件校验打包内容：

```sh
python3 scripts/verify-source.py build/dev/DerivedData/Build/Products/Debug/Gboard.app/Contents/Resources/WebUI
```

## 开发版

日常开发在 Finder 中双击根目录的 [`启动开发版.command`](启动开发版.command)，自动增量构建并启动最新代码。也可在终端直接启动：

```sh
bash scripts/run-dev.sh
```

脚本使用 `build/dev/DerivedData` 工作台做 Debug 增量构建，不清理缓存；刷新离线 WebUI 并使用本地 `Gboard` 身份签名后，启动前核对应用身份是 `com.fefefefei.Gboard.dev`，然后只退出开发身份或开发目录下的进程，直接运行 `build/dev/DerivedData/Build/Products/Debug/Gboard.app/Contents/MacOS/Gboard` 并呼出看板。终端显示运行日志，按 `Ctrl-C` 停止。

开发版读写 `Application Support/Gboard-Dev` 与 `com.fefefefei.Gboard.dev.plist`。它不安装、不备份、不生成发布压缩包，也不触碰 `/Applications/Gboard.app` 与正式数据。本机正式版可以同时运行；两个版本默认使用同一个全局快捷键时，按键只会送达其中一个，可在任一版本的 **App Settings** 中改掉。

只修改 WebUI、未修改 Swift 时，复用现有二进制：

```sh
bash scripts/run-dev.sh --no-build
```

`.app` 目录仍用于定位离线资源与提供通知身份。`GBOARD_BUILD_DIR` 和 `GBOARD_SIGNING_IDENTITY` 的含义与安装脚本一致。

## 候选正式包

```sh
bash scripts/package-release.sh
```

脚本要求工作区没有未提交改动，否则拒绝打包并列出改动的文件。通过后在独立的临时目录内清理构建，经共享内核 `build-core.sh` 完成签名（开启 Hardened Runtime）与校验，输出三份文件到 `build/release/`：

| 文件 | 内容 |
| --- | --- |
| `Gboard-v<版本>-macos-<架构>.zip` | 候选正式包，身份为 `com.fefefefei.Gboard` |
| `SHA256SUMS` | ZIP 的 SHA-256 |
| `Gboard-v<版本>-macos-<架构>.json` | 构建元数据：版本号、构建号、提交哈希、架构、部署目标、签名身份与 Xcode 版本 |

版本号取自应用包内的 `CFBundleShortVersionString`（来源是 `project.yml` 的 `MARKETING_VERSION`）。打包全程不读写、不备份也不重启 `/Applications/Gboard.app`。通过 `GBOARD_OUTPUT_DIR` 指定其他输出目录，签名身份由 `GBOARD_SIGNING_IDENTITY` 覆盖。

ZIP 以 `ditto --norsrc` 打包，不保留扩展属性。本机文件默认带 `com.apple.provenance`；保留它会让 ZIP 含 `._` 条目，用 `unzip` 解压后签名校验失败。

## 本机安装

```sh
bash scripts/install-release.sh build/release/Gboard-v<版本>-macos-<架构>.zip
```

脚本只安装指定的候选 ZIP，不重新编译。它先核对 `SHA256SUMS` 条目与构建元数据中的校验和，再解压到安装目录旁的暂存位置并校验身份与签名；任一步失败都在改动任何现有文件之前退出。校验通过后，它备份已有应用到 `build/backups/`，只退出正式身份或安装目录下的进程，替换 `/Applications/Gboard.app`，再次校验后启动。安装阶段失败会恢复备份并重开旧版。安装成功时打印版本号与提交哈希。可通过 `GBOARD_INSTALL_DIR` 指定其他安装目录，`GBOARD_BUILD_DIR` 指定备份所在目录。

| 位置 | 内容 |
| --- | --- |
| `/Applications/Gboard.app` | 本机安装包，由 `scripts/install-release.sh` 从候选 ZIP 安装 |
| `build/backups/` | 覆盖安装前的旧包备份 |
| `~/Library/Application Support/Gboard/gboard.sqlite` | 正式运行数据（SQLite WAL 领域数据）；独立于应用包，覆盖安装不受影响 |
| `~/Library/Preferences/com.fefefefei.Gboard.plist` | `UserDefaults` 偏好：全局快捷键、窗口位置与尺寸、呼出显示位置、外观、归档清理周期、开机自启 |

钥匙串中须有名为 `Gboard` 的有效代码签名身份及对应私钥。

## 对外发布

验收通过的候选 ZIP 原样发布，不重新打包。发布到 GitHub Releases 时，上传 `build/release/` 中同一份 ZIP 与 `SHA256SUMS`，复制 [`docs/release-notes-template.md`](docs/release-notes-template.md) 并替换 `{{版本号}}` 与更新摘要，再用 `gh release create --notes-file` 引用。模板包含 macOS 27.2 及以上的一次性四步放行步骤。

## 浏览器预览

```sh
python3 scripts/preview.py
```

打开 <http://127.0.0.1:4173/index.html>。用 `--port 4180` 指定其他端口，按 `Ctrl-C` 停止服务。ES Modules 预览须通过此 HTTP 入口加载。浏览器使用内存模拟数据与模拟时钟；应用包通过 `gboard://app/index.html` 离线加载同一套界面，使用 Swift 权威状态与真实时间。

## 项目资料

- [规格 #14](https://github.com/fefefefei/Gboard/issues/14)
- [GitHub Issues](https://github.com/fefefefei/Gboard/issues)
- [领域术语](GLOSSARY.md)
- [编码与交互规范](CODING_STANDARDS.md)
- [架构决策](docs/adr/)
- [测试说明](docs/testing.md)
- [开发流程](docs/development.md)
- [历史调研](docs/research/)
- [验证记录与实机清单](docs/mvp-verification.md)

先读 [AGENTS.md](AGENTS.md)。票据状态以 GitHub 为准。
