## Agent skills

### Development workflow

开始开发、提交、推送或处理 PR 时，阅读 `docs/development.md`（主线、认领、短命分支、直推例外、GitHub 审阅与 CI）。

### Issue tracker

在 `fefefefei/Gboard` 的 GitHub Issues 追踪 issue 与 Wayfinder 地图。详见 `docs/agents/issue-tracker.md`。

### Triage labels

使用默认标准标签词表（`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`）。详见 `docs/agents/triage-labels.md`。

### Domain docs

单上下文布局（仓库根目录的 `GLOSSARY.md` + `docs/adr/`）。详见 `docs/agents/domain.md`。

### Testing

运行或增改测试前，阅读 `docs/testing.md`（唯一入口 `scripts/test.sh`、本地定向运行、工作台与锁；全量由 `Full CI` 承担）。

### Agent docs

仓内面向 Agent 的规范文档只写可执行规则与正例，不写分工元说明、长篇背景论述与外部参考链接。

### Coding standards

编写或审查 Gboard UI、动效与领域代码前，阅读 `CODING_STANDARDS.md`（单一来源、极简 Why 注释与纯业务文案、双向可打断动效、单窗口边界、无描边明度层级、同义组件唯一）。
