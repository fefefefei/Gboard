# Gboard

面向 macOS 的个人事件桌面看板。AppKit `NSPanel` 承载离线 `WKWebView`，领域数据存入 SQLite WAL，应用偏好存入 `UserDefaults`。

## 发布

[`v.0.1`](https://github.com/fefefefei/Gboard/releases/tag/v.0.1) 为 Gboard MVP 的首个发布版本。用户于 2026-12-04 确认整体验收；后续问题请在 [GitHub Issues](https://github.com/fefefefei/Gboard/issues) 新建票据。

## 构建与验证

需要 macOS 15+、Xcode、xcodegen，以及可访问 GitHub 的 Swift Package Manager。依赖为 GRDB.swift 7.x。

```sh
xcodegen generate
xcodebuild -project Gboard.xcodeproj -scheme Gboard -derivedDataPath build/DerivedData CODE_SIGNING_ALLOWED=NO test
python3 scripts/verify-source.py
node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs
```

## 本地签名安装

钥匙串中须有名为 `Gboard` 的有效代码签名身份及对应私钥。

```sh
bash scripts/build-install.sh
```

脚本在构建前备份已有应用，构建后使用 `Gboard` 签名，校验 Bundle ID 与签名，再安装至 `/Applications/Gboard.app`。安装阶段失败会恢复备份。可通过 `GBOARD_INSTALL_DIR` 指定其他安装目录，通过 `GBOARD_SIGNING_IDENTITY` 指定签名身份。

运行数据位于 `~/Library/Application Support/Gboard/gboard.sqlite`，偏好由 `com.fefefefei.Gboard` 对应的 `UserDefaults` 管理。覆盖构建不会将运行数据写入应用包。

## 浏览器预览

```sh
python3 -m http.server 4173 --bind 127.0.0.1 -d .scratch/gboard-mvp/prototype
```

打开 <http://127.0.0.1:4173/board-layouts-prototype.html>。浏览器使用内存模拟数据与模拟时钟；应用包通过 `gboard://app/index.html` 离线加载同一套界面，使用 Swift 权威状态与真实时间。

## 项目资料

- [规格 #14](https://github.com/fefefefei/Gboard/issues/14)
- [GitHub Issues](https://github.com/fefefefei/Gboard/issues)
- [领域术语](GLOSSARY.md)
- [编码与交互规范](CODING_STANDARDS.md)
- [架构决策](docs/adr/)
- [验证记录与实机清单](docs/mvp-verification.md)

先读 [AGENTS.md](AGENTS.md)。票据状态以 GitHub 为准；`.scratch/gboard-mvp/issues/` 仅保留迁移快照。
