---
name: verify
description: "Run isolated runtime verification for Gboard after implementation/code-review, on a bug fix, or before opening a PR: dispatch a fresh verifier subagent (preferring a cheaper model), drive real entry points, enforce cleanup, emit VERIFIED/FAILED/UNVERIFIABLE verdicts, and write a standalone HTML report under build/verify/<run-id>/report.html."
---

# Verify Gboard

按 [VERIFICATION_STANDARDS.md](../../../VERIFICATION_STANDARDS.md) 执行 Layer 3 运行时验证。阅读代码只给出假设，真实运行才给出裁决。

## 执行步骤

1. **Subagent & Read-Only Judge**：在独立上下文子 Agent 中执行验证（优先使用较便宜/低阶模型，如 `flash`）。**严禁修改任何仓库源码或测试文件**，只负责运行、取证、清场、生成报告与输出裁决。
2. **Pin Run ID & Combination**：生成 `run-id`（`YYYYMMDD-HHMMSS-<short-sha>`）并锁定当前 `commit`（工作区有未提交改动时带 `-dirty`）。读取 `git diff origin/main...HEAD`，判定本次改动面组合（纯文档 / 纯内部重构 / 核心逻辑、桥接或系统服务 / UI、UX 或动效）及所需验证的真实用户入口；只运行改动面所需组合，不盲跑无关矩阵。若为缺陷修复，执行配对验证（修复前 `FAILED`，修复后 `VERIFIED`）。
3. **Drive Real Entry Points & Collect Deterministic Observables**：通过真实入口执行 `scripts/test.sh`（`static` / `unit` / `ci`）及改动面所需的 `python3 scripts/preview.py --port <port>` 或 `bash scripts/run-dev.sh`（等待 `[GBOARD_READY]` 信号后再操作）。断言只认确定性可观测产物：命令退出码、通过/失败用例数、控制台与未捕获运行时报错零记录、文件或数据库状态变化、窄/宽窗口尺寸与动效三态（展开、收起、中途反向）截图。严禁凭读代码或口头推断宣称通过；当前环境缺失前置能力而无法覆盖的项标记为 `UNVERIFIABLE` 并说明原因。
4. **Isolation Audit & Mandatory Cleanup**：核对未触碰正式版 `/Applications/Gboard.app` 与正式数据目录 `~/Library/Application Support/Gboard/`（测试用 `.test`，开发实跑用 `.dev` 与 `Gboard-Dev/`）。无论通过或失败，强制终止本轮启动的所有 `preview.py` 与开发版 `Gboard` 进程，清理报告目录外的临时文件，仅将截图、日志与 HTML 报告留档在 `build/verify/<run-id>/`。
5. **Verdicts & Standalone HTML Report**：逐条记录 `VERIFIED` / `FAILED` / `UNVERIFIABLE`；若为修复后复验，必须追踪并对比此前 `FAILED` 断言在本轮是否已转为 `VERIFIED`。按 `VERIFICATION_STANDARDS.md` §3 规范生成单页自包含的 `build/verify/<run-id>/report.html`（含顶部 Verdict 徽章、commit/组合信息、多轮状态追踪、命令退出码与测试摘要、内嵌截图、隔离与清场账单、以及独立汇总的 `UNVERIFIABLE` 清单）。
6. **Return Verdict to Caller**：向调用方返回最终 Verdict、绑定 `commit` 与改动面组合、三态计数、失败断言明细（如有）、`build/verify/<run-id>/report.html` 路径，以及可直接贴入 `/pr` `## Evidence` 的 3–5 行精简文本摘要。若返回 `FAILED`，由主会话交回修复者定向修改并按 `VERIFICATION_STANDARDS.md` §1 的返工与熔断规则重验。
