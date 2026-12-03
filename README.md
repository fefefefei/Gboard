# Gboard

面向 macOS 个人使用的本地事件驱动桌面看板。原生应用采用 SwiftUI + AppKit；当前交付为 HTML 交互原型，Swift 工程尚未初始化。

- [Wayfinder 地图与当前进度](https://github.com/fefefefei/Gboard/issues/13)
- [GitHub Issues](https://github.com/fefefefei/Gboard/issues)
- [领域术语](./GLOSSARY.md)
- [编码与交互规范](./CODING_STANDARDS.md)
- [架构决策](./docs/adr/)
- [交接文档索引](./.scratch/gboard-mvp/handoff/README.md)

## 运行原型

在仓库根目录运行：

```sh
python3 -m http.server 4173 --bind 127.0.0.1 -d .scratch/gboard-mvp/prototype
```

打开 <http://127.0.0.1:4173/board-layouts-prototype.html>。这只启动本地交互原型，原生系统窗口、持久化与系统通知须在后续原生实现中验收。

## 参与工作

先读 [AGENTS.md](./AGENTS.md)。票据、认领、依赖和地图状态统一维护在 GitHub；`.scratch/gboard-mvp/issues/` 中的 Markdown 是 2026-12-03 迁移快照。具体操作见 [issue tracker](./docs/agents/issue-tracker.md)。
