# 开发流程

本文件是开发与发布流程的唯一规则来源。运行时验证的验收标准见 [verify-gboard](../.agents/skills/verify-gboard/SKILL.md)，编码标准见 [CODING_STANDARDS.md](../CODING_STANDARDS.md)，issue 操作见 [issue-tracker.md](agents/issue-tracker.md)。

## 主线与任务

远程 `origin/main` 是已集成代码的权威来源。每项开发开始前先读取工作区状态，再执行 `git fetch origin main`；本地 `main` 只用 `git pull --ff-only origin main` 更新。存在未提交改动或分叉时先保留现场并说明原因，不用重置、强推或自动 stash 清理工作区。

只有维护者在当前任务中明确指定的小改，才直接修改 `main`、提交并推送。Agent 不自行根据改动行数、文件类型或风险大小授予直推例外。直推也要先完成 `static` 与 `unit` 检查及适用的 Verification，并在推送后跟进 GitHub CI。

## 本地开发与提交

首次使用本克隆时执行 `bash scripts/setup-dev.sh`，安装版本化 pre-commit。配置由该克隆及其 linked worktree 共用；脚本发现已有其他钩子路径时停止，不覆盖配置。

首次构建、启动 Dev Preview 或打包 WebUI 时，脚本按 `package-lock.json` 自动执行 `npm ci` 自举前端依赖，无需手工 `npm install`。

pre-commit 执行 `bash scripts/test.sh static`。本地检查与测试使用 `scripts/test.sh`。

只提交本任务的文件。提交前检查暂存差异，保留其他任务的未提交文件。静态检查读取当前工作区，并检查工作区与暂存区的空白错误；它不证明部分暂存的快照已经独立通过测试。测试后改动代码时，重新运行受影响检查。

## Verification

- 纯文档改动执行 `bash scripts/test.sh static`。修改验证工具时，额外用新工具走通一条受影响路径并检查清场。
- 纯内部重构执行 `bash scripts/test.sh ci <base-ref>` 或对应的 `unit` 检查。
- 核心逻辑、桥接、系统服务、UI、UX 或动效改动先运行受影响检查，按编码标准和 Issue 或 Spec 评审，再按 [verify-gboard](../.agents/skills/verify-gboard/SKILL.md) 实跑。维护者要求复现或运行时也使用该技能。

交付、创建非 Draft PR 或获准直推前，所有必验路径都要通过。失败后修复并重跑受影响检查与路径。缺少运行能力时记录阻塞原因。主观体验由维护者在合并或直推前终审。报告时列出复核步骤与证据位置。

## PR 与 GitHub 验证

完成适用的交付检查后，推送任务分支并创建目标为 `main` 的非 Draft PR。尚未完成、需要提前讨论的工作可以使用 Draft。PR 按 `pr` 技能的模板撰写，关联 issue，并说明问题、最终行为及新增或修改测试所保护的真实缺陷或外部契约。`## Evidence` 写检查结果、适用的验证裁决和待人工终审项。

PR 创建或更新后，GitHub `Full CI` 运行 `bash scripts/test.sh ci "origin/${GITHUB_BASE_REF}"`，按改动面执行必跑 `static` 与受影响层级测试（手动 `workflow_dispatch` 运行全量 `unit`）。使用 `pull_request` 默认的测试合并提交，不改为只检查分支 HEAD。同一 PR 的新运行取消过时运行。

维护者在 GitHub 审阅并手动合并，Agent 不在会话中增加审批，也不启用自动合并或代为合并。当前 `gh` 身份与维护者相同，因此使用 GitHub 上的人工审阅与合并，不要求同一账号对自己的 PR 提交正式 Approve。

`main` 保护要求 `Full CI` 通过，并要求 PR 分支包含最新 `main`。主线更新后，过时的检查不能作为合并依据；先更新任务分支并等待新检查。PR CI 失败则修复当前 PR，保持禁止合并。工作流与远端保护必须使用同一个稳定的检查名 `Full CI`。

直推例外由仓库管理员的绕过权限支持。GitHub 无法识别对话中的授权，Agent 仅在维护者明确指定的小改中使用该例外。主线另有禁止强推与删除的规则，该规则不设绕过。

## 发布流程（Release）

版本发布通过 GitHub Actions 工作流 `.github/workflows/release.yml` 在远端完成，默认在远端 `main` 最新提交打包，无需提前为改版本号单独提 PR：

- 触发方式：在 GitHub Actions 页面运行 `Release` 并手动输入 `version`（如 `0.5.0` 或 `v0.5.0`，留空则使用 `project.yml`；可选 `build_number`、`summary`、`dry_run`），或执行 `gh workflow run release.yml --ref main -f version=0.5.0`。
- 工作流先执行 `bash scripts/test.sh unit`，再通过 `scripts/ci-signing.sh` 导入仓库 Secrets 中的自签 `Gboard` 证书到临时钥匙串并信任，调用 `scripts/package-release.sh`（注入目标版本号与构建号）产出并校验 ZIP 与 `SHA256SUMS`，套用 [release-notes-template.md](release-notes-template.md) 与 GitHub 自动生成的变更说明，最后在 `main` HEAD 打 `v<version>` 标签并公开创建 Release。
- 仓库需预先配置两个 GitHub Actions Secrets：`GBOARD_SIGNING_CERT_P12`（`Gboard` 证书及私钥导出的 `.p12` base64 编码）与 `GBOARD_SIGNING_CERT_PASSWORD`（导出密码）。可通过 `gh secret set` 上传，完成后本地无需再手动打包上传。
- 本地仍保留 `scripts/package-release.sh`（支持 `GBOARD_RELEASE_VERSION` / `GBOARD_RELEASE_BUILD_NUMBER` 与 `release-state.json`）和 `scripts/install-release.sh`，用于本地打包校验或安装候选 ZIP。

## 失败与收尾

`main` CI 失败时暂停新功能合入，先恢复主线。修复默认关联或建立 issue 并提 PR；只有维护者明确指定的小改才直推。保留失败日志，区分代码故障、测试故障和 runner 故障；重跑不能代替解释失败原因。

PR 合并后更新本地 `main`，确认修复已经集成并跟进主线 CI。只删除本任务已合并且工作区干净的分支与 worktree；存在未提交或未跟踪文件时保留。其他任务的 worktree 不在清理范围内。原型即用即删：对应 issue 关闭且工作区干净时，删除原型分支和 worktree；ADR 以 `main` 上的实现为依据。Issue 状态以 GitHub 为准，使用 PR 的关闭关联完成任务。
