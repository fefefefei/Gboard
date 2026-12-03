# Issue tracker: GitHub

本项目的 issue、规格讨论与 Wayfinder 地图以 [fefefefei/Gboard](https://github.com/fefefefei/Gboard) 的 GitHub Issues 为唯一状态来源。使用 `gh` CLI；在本仓库内从 `origin` 推断目标仓库。

## 约定

- 首次写入前执行 `gh repo view --json nameWithOwner`，目标必须为 `fefefefei/Gboard`。
- 创建：先将完整正文写入临时 UTF-8 文件，再执行 `gh issue create --title "标题" --body-file <file>`。
- 读取：`gh issue view <number> --json number,title,body,state,labels,assignees,comments`。
- 列表：`gh issue list --state open --limit 100 --json number,title,body,labels,assignees`；按需使用 `--label` 和 `--state`。
- 评论：`gh issue comment <number> --body-file <file>`。历史对话追加为评论，正文保留当前有效结论与上下文指针。
- 标签：`gh issue edit <number> --add-label <label>` / `--remove-label <label>`。分诊词表见 [triage-labels.md](./triage-labels.md)。
- 解决：先在正文或评论中记录答案，再执行 `gh issue close <number> --reason completed`。已经关闭的票仍需补充结论时，单独追加评论。
- 文件链接：Issue 中的资料链接使用仓库的 `blob/main/<path>` URL；票据链接使用 GitHub issue URL，避免相对链接从 Issue 页面解析到错误位置。

## PRs as a request surface

**PRs as a request surface: no.**

## 技能路由

技能要求 “publish to the issue tracker” 时，创建 GitHub issue。要求 “fetch the relevant ticket” 时，读取对应 issue 的正文、状态、标签及评论。后续 `to-tickets`、`triage`、`to-spec`、`wayfinder` 等工程技能统一按本文操作。

## Wayfinding 操作

- **Map**：单个 `wayfinder:map` issue。当前地图为 [Gboard MVP #13](https://github.com/fefefefei/Gboard/issues/13)，包含 Notes / Decisions-so-far / Fog。
- **子票**：作为地图的原生 GitHub sub-issue。类型使用 `wayfinder:research`、`wayfinder:prototype`、`wayfinder:grilling` 或 `wayfinder:task` 标签；创建时用 `--parent <map>`，已有票用 `gh issue edit <child> --parent <map>`。
- **状态**：GitHub `open` 表示未解决；关闭且原因为 `completed` 表示已解决；负责人表示认领。不另维护 `Status: claimed/resolved` 正文镜像。
- **阻塞**：使用原生 issue dependencies。创建时用 `--blocked-by <n>,<n>`；已有票用 `gh issue edit <child> --add-blocked-by <blocker>`。所有阻塞票关闭后才能执行。
- **Frontier**：按地图中原生子票顺序，选择开放、无负责人且无开放阻塞票的第一张。可执行 `gh api --paginate repos/fefefefei/Gboard/issues/13/sub_issues --jq '.[] | select(.state == "open" and (.assignees | length) == 0 and .issue_dependencies_summary.blocked_by == 0) | "#\(.number) \(.title)"'`。
- **Claim**：执行票据工作的第一次写入为 `gh issue edit <n> --add-assignee @me`。
- **Resolve**：记录 Answer、关闭子票，在地图 Decisions-so-far 中追加摘要与链接，并同步地图的状态摘要及 Fog。
- **依赖核对**：`gh api repos/fefefefei/Gboard/issues/<n> --jq .issue_dependencies_summary.blocked_by` 返回开放阻塞票数量。
- **兼容回退**：只有原生功能不可用时，才在地图使用任务列表并在子票写 `Part of #<map>`，依赖改用 `Blocked by: #<n>, #<n>`。本仓库迁移时优先建立原生关系。

## 本地资料边界

2026-12-03 已将原本地票 01–12 迁移为 GitHub #1–#12，地图为 #13。`.scratch/gboard-mvp/issues/*.md` 是迁移快照，不再接收状态、认领或评论更新；`.scratch/gboard-mvp/map.md` 只保留 GitHub 入口。

原型、研究报告、handoff、GLOSSARY 和 ADR 继续作为版本化仓库文件维护。最终规格仍可落盘到 `.scratch/gboard-mvp/spec.md`，由相应 GitHub issue 追踪与引用。新增实现任务和后续地图均发布到 GitHub Issues。
