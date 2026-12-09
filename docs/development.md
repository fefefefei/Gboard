# 开发流程

本文件是开发与发布流程的唯一规则来源。运行时验证的验收标准见 [VERIFICATION_STANDARDS.md](../VERIFICATION_STANDARDS.md)，编码标准见 [CODING_STANDARDS.md](../CODING_STANDARDS.md)，issue 操作见 [issue-tracker.md](agents/issue-tracker.md)。

## 主线与任务

远程 `origin/main` 是已集成代码的权威来源。每项开发开始前先读取工作区状态，再执行 `git fetch origin main`；本地 `main` 只用 `git pull --ff-only origin main` 更新。存在未提交改动或分叉时先保留现场并说明原因，不用重置、强推或自动 stash 清理工作区。

只有维护者在当前任务中明确指定的小改，才直接修改 `main`、提交并推送。Agent 不自行根据改动行数、文件类型或风险大小授予直推例外。直推也要先完成 `static` 与 `unit` 检查及适用的 Verification，并在推送后跟进 GitHub CI。

## 本地开发与提交

首次使用本克隆时执行 `bash scripts/setup-dev.sh`，安装版本化 pre-commit。配置由该克隆及其 linked worktree 共用；脚本发现已有其他钩子路径时停止，不覆盖配置。

pre-commit 执行 `bash scripts/test.sh static`。本地检查与测试使用 `scripts/test.sh`。

只提交本任务的文件。提交前检查暂存差异，保留其他任务的未提交文件。静态检查读取当前工作区，并检查工作区与暂存区的空白错误；它不证明部分暂存的快照已经独立通过测试。测试后改动代码时，重新运行受影响检查。

## Verification

按改动面完成交付检查：

- 纯文档改动执行 `bash scripts/test.sh static`。
- 纯内部重构执行 `bash scripts/test.sh ci <base-ref>` 或对应的 `unit` 检查。
- 核心逻辑、桥接、系统服务、UI、UX 或动效变更完成受影响检查与代码评审后，由主 Agent 调用 [verify](../.agents/skills/verify/SKILL.md)。在向维护者交付、创建非 Draft PR 或获准直推前完成本轮运行时验证。维护者明确要求实跑或复现时也调用该技能。

四层依次提供 Automated Check、Automated Review、Verification 和 Human Review 的证据。代码评审按 [CODING_STANDARDS.md](../CODING_STANDARDS.md) 和 Issue 或 Spec 执行。Human Review 由维护者完成主观体验与列明的人工终审项，并作出合并决策。

`FAILED` 退回修复者。修复后重跑受影响检查，涉及非琐碎业务逻辑或公开接口时重新评审，再派发新一轮验证。对同一问题最多自动返工两轮，仍失败时交给维护者。`UNVERIFIABLE` 的必验项阻塞交付与直推。仅依赖人工体验或设备能力的项目可随非 Draft PR 提交，列明原因和复核步骤，由维护者在合并前完成；直推前由维护者先核验。

## PR 与 GitHub 验证

完成适用的交付检查后，推送任务分支并创建目标为 `main` 的非 Draft PR。尚未完成、需要提前讨论的工作可以使用 Draft。PR 按 `pr` 技能的模板撰写，关联 issue，并说明问题、最终行为及新增或修改测试所保护的真实缺陷或外部契约。`## Evidence` 写检查结果、适用的验证裁决和待人工终审项。

PR 创建或更新后，GitHub `Full CI` 运行 `bash scripts/test.sh ci "origin/${GITHUB_BASE_REF}"`，按改动面执行必跑 `static` 与受影响层级测试（手动 `workflow_dispatch` 运行全量 `unit`）。使用 `pull_request` 默认的测试合并提交，不改为只检查分支 HEAD。同一 PR 的新运行取消过时运行。

维护者在 GitHub 审阅并手动合并，Agent 不在会话中增加审批，也不启用自动合并或代为合并。当前 `gh` 身份与维护者相同，因此使用 GitHub 上的人工审阅与合并，不要求同一账号对自己的 PR 提交正式 Approve。

`main` 保护要求 `Full CI` 通过，并要求 PR 分支包含最新 `main`。主线更新后，过时的检查不能作为合并依据；先更新任务分支并等待新检查。PR CI 失败则修复当前 PR，保持禁止合并。工作流与远端保护必须使用同一个稳定的检查名 `Full CI`。

直推例外由仓库管理员的绕过权限支持。GitHub 无法识别对话中的授权，Agent 仅在维护者明确指定的小改中使用该例外。主线另有禁止强推与删除的规则，该规则不设绕过。

## 发布流程（Release）

版本发布遵循「版本提交合入 `main` → `Full CI` 通过 → `bash scripts/package-release.sh` 签名打包并校验 → `gh release create` 上传产物与校验文件」顺序执行：

- `scripts/package-release.sh` 要求工作区干净，产出签名 ZIP、`SHA256SUMS`、元数据 JSON 与可断点恢复的 `release-state.json`（绑定 `commit`、`version`、`archive`、`sha256`、`ciUrl` 与 `releaseUrl`）。
- 发布中断后，直接读取产出目录下的 `release-state.json` 续接未完成步骤，无需重新推导状态；补充 CI 或 Release 链接时通过 `python3 scripts/release_state.py` 更新。

## 失败与收尾

`main` CI 失败时暂停新功能合入，先恢复主线。修复默认关联或建立 issue 并提 PR；只有维护者明确指定的小改才直推。保留失败日志，区分代码故障、测试故障和 runner 故障；重跑不能代替解释失败原因。

PR 合并后更新本地 `main`，确认修复已经集成并跟进主线 CI。只删除本任务已合并且工作区干净的分支与 worktree；存在未提交或未跟踪文件时保留。其他任务的 worktree 不在清理范围内。原型即用即删：对应 issue 关闭且工作区干净时，删除原型分支和 worktree；ADR 以 `main` 上的实现为依据。Issue 状态以 GitHub 为准，使用 PR 的关闭关联完成任务。
