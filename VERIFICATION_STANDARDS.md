# Gboard Verification Standards

本文件是四层质量架构、运行时验证、统一检查命令与取证报告的唯一基准，与 [CODING_STANDARDS.md](CODING_STANDARDS.md) 平级并互相引用；分支、PR 与发布流程见 [docs/development.md](docs/development.md)。

## 1. 四层质量架构（与开发历程解耦）

1. **Layer 1 · Automated Check（自动静态检查）**：通过 `bash scripts/test.sh static` 在编码过程中、`pre-commit` 与 PR `Full CI` 拦截机械缺陷，包含 `verify-source.py`、`Biome`、`SwiftLint`、Python/Shell 语法、边界检查与 `git diff --check`。开发过程中反复出现的机械性 Bug 应沉淀为本层规则。
2. **Layer 2 · Automated Review（自动代码评审）**：在独立上下文中执行静态双轴审查（`/code-review`）：Standards 轴以 [CODING_STANDARDS.md](CODING_STANDARDS.md)（含代码与测试代码规范）及代码异味基线为基准，Spec 轴以关联 Issue/Spec 为基准。
3. **Layer 3 · Verification（运行时验证与取证）**：通过仓内技能 [.agents/skills/verify/SKILL.md](.agents/skills/verify/SKILL.md)（`/verify`）在独立上下文子 Agent（优先使用便宜/低阶模型）中执行，运行测试套件并按改动面驱动真实应用入口采集确定性证据。验证者只运行、取证、清场与输出裁决，**绝不修改源码**，最终生成本地独立 HTML 报告 `build/verify/<run-id>/report.html`。
4. **Layer 4 · Human Review（人类终审）**：维护者审阅本地 HTML 验证报告中的运行证据、完成主观体验与 `UNVERIFIABLE` 项实机终审，结合 GitHub PR 与 `Full CI` 绿灯做最终合并决策。

**失败返工与熔断规则**：Layer 3 返回 `FAILED` 后，交回修复者定向修改源码（公开 Seam 缺陷须补修复前必红、修复后变绿的回归测试）→ 必跑 Layer 1（`static` 及受影响单测）→ 若修复改动了非琐碎业务逻辑或公开接口，补跑一轮 Layer 2（`/code-review`）→ 在新状态上重新派发干净的 Layer 3 验证。同一问题连续 2–3 轮仍未收敛时停止自动循环，汇报现场交由人类介入。

## 2. 三态裁决与确定性证据（Verdicts & Evidence）

读代码只给假设，真实运行才给裁决；绝不采信模型口头宣称完成，断言只认确定性可观测产物（命令退出码、测试通过数、日志、文件或数据库状态、截图与零未捕获运行时报错），并从真实用户入口驱动系统。

- **`VERIFIED`**：所有受影响可观测项均通过，且隔离与清场检查干净。
- **`FAILED`**：任意可观测项不通过、出现未捕获运行时报错或环境污染，附对应证据；缺陷修复须提供配对证明（修复前 `FAILED`，修复后 `VERIFIED`）。
- **`UNVERIFIABLE`**：当前环境缺少前置能力（如 macOS 原生系统手势、物理多显示器实感、真实全局快捷键呼出）。**绝不视为通过**，必须单列汇总并移交 `Human Review`，供后续复盘补足验证环境。

## 3. 按改动面分级验证与独立 HTML 报告

### 改动面分级门禁

仅改纯文档或纯内部重构不强制实跑；触及核心业务链路或 UI/UX 的改动，`Verification` 为提 PR 前的硬阻塞门禁：

| 改动面 | 必须执行项 |
| --- | --- |
| **纯文档** | 仅 `bash scripts/test.sh static` |
| **纯内部重构（无外部行为与 UI 变化）** | `bash scripts/test.sh ci origin/main`（或对应 `unit`），跳过实跑 |
| **核心逻辑 / 桥接 / 系统服务** | `bash scripts/test.sh ci origin/main`（或对应 `unit`）+ 覆盖完整用户入口的端到端实跑 |
| **UI / UX / 动效** | 上述 + 拉起无缓存 `scripts/preview.py` 或 `scripts/run-dev.sh`（等待 `[GBOARD_READY]`）或实机捕获，覆盖窄/宽窗口尺寸、操作路径、关键截图（动效含展开、收起、中途反向三态）与零未捕获运行时报错确认 |

### 独立 HTML 报告规范

每次 `/verify` 产出单页自包含的 `build/verify/<run-id>/report.html`（位于 `.gitignore` 忽略的 `build/` 下，不提交进 Git），必须包含：

- **裁决总览**：顶部最终 Verdict 徽章、绑定 `commit`（工作区有未提交改动时带 `-dirty`）、改动面组合与验证轮次。
- **多轮验证历程**：逐轮记录哪些项为 `VERIFIED` / `FAILED` / `UNVERIFIABLE`，并明确追踪此前 `FAILED` 的断言在本轮是否已转为 `VERIFIED`。
- **确定性证据明细**：执行的真实命令与退出码、自动化测试摘要、日志摘录、内嵌截图（含窗口尺寸与动效三态）及零未捕获运行时报错确认。
- **隔离与清场账单**：确认未触碰正式版 `/Applications/Gboard.app` 与正式数据目录，且本轮启动的临时进程与暂存已清场。
- **`UNVERIFIABLE` 汇总清单**：单列所有当前环境无法覆盖的项目及原因，供人类终审与后续复盘补足。

### 与 GitHub PR 的边界

PR 正文严格遵守 `/pr` 模板；`## Evidence` 仅放 3–5 行极简文本摘要（最终 Verdict、绑定 `commit`、测试摘要与本地 HTML 报告路径），不往 PR 堆砌大段日志与截图。

## 4. 统一命令入口与按改动面分层 CI

唯一入口为 `scripts/test.sh`：

```sh
bash scripts/test.sh static
bash scripts/test.sh unit
bash scripts/test.sh unit BoardEngineTests
bash scripts/test.sh ci origin/main
```

| 档位 | 内容 | 触发时机 |
| --- | --- | --- |
| `static` | `verify-source.py`（JS 语法、ES 模块无环与导出、离线资源、自定义规则）、`Biome`、`SwiftLint`、Python/Shell 语法、边界检查、`git diff --check` | 默认无参、`pre-commit`、每次 `ci` 必跑 |
| `unit [Class[/method] ...]` | `static` + `Tests/WebUI/*.test.mjs` 的 Node 行为测试 + Swift 编译与全部（或指定）XCTest | 本地核心验证、手动 `workflow_dispatch` |
| `ci [base-ref]` | 必跑 `static` 与 Node 行为测试；按 `git diff <base-ref>...HEAD` 改动面路由——触及 Swift 源码、测试、工程配置、资源或 CI/构建脚本时追加 `unit`，仅改文档时跳过 Xcode 编译 | GitHub PR 检查 `Full CI` |

- GitHub Actions 保留稳定检查名 `Full CI` 与 `main` 分支保护，仅在面向 `main` 或 `codex/**` 的 `pull_request`（按改动面执行 `ci`，覆盖串联 PR）与手动 `workflow_dispatch`（全量 `unit`）运行，不设 `push: main` 重复构建。
- `Tests/` 禁止 `import WebKit` 与 `XCUI*` 依赖，且 `WebUI/`、`scripts/` 下不留存脱离统一入口的孤儿测试脚本。

## 5. 隔离环境、日志与清场工具

- **并发锁与隔离**：XCTest 使用 `build/test/DerivedData`（可通过 `GBOARD_BUILD_DIR` 重定向）与身份 `com.fefefefei.Gboard.test`，通过 `build/.locks/test.lock` 防并发冲突，不读写正式数据；`Gboard.xcodeproj/` 仅在 `project.yml` 或文件清单变化时持有 `project.lock` 重生成。
- **XCTest 日志**：完整日志写入 `build/test/logs/xctest.log`，失败时抽取失败用例与 `.swift:行: error:` 摘要。
- **无缓存预览与开发就绪信号**：
  - `python3 scripts/preview.py` 禁用 HTTP 缓存并在启动日志输出服务目录与当前 commit，支持 `window.onerror` / `unhandledrejection` 报错诊断。
  - `bash scripts/run-dev.sh` 以开发身份 `com.fefefefei.Gboard.dev`（独立数据目录 `~/Library/Application Support/Gboard-Dev/`）构建并启动，页面初始化完成后输出 `[GBOARD_READY] pid=<pid> commit=<commit> app=<path>`，自动化验证须等待该信号后再操作，避免与旧进程竞争或触碰 `/Applications/Gboard.app`。
- **强制清场**：验证结束（含返回 `FAILED` 时）必须终止本轮启动的所有 `preview.py` 与开发版 `Gboard` 进程，清理报告目录外的临时文件，仅保留 `build/verify/<run-id>/` 下的报告与证据。
