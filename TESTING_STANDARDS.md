# Gboard Testing Standards

本文件是代码测试、三层验证与实机核验的唯一基准，与 [CODING_STANDARDS.md](CODING_STANDARDS.md) 平级并互相引用；分支、PR 与发布流程见 [docs/development.md](docs/development.md)。

## 1. 三层验证架构

1. **Layer 1 · Automatic Check（静态检查）**：通过 `bash scripts/test.sh static` 在 pre-commit 与 PR CI 拦截机械缺陷，包含 `verify-source.py`、`Biome`（WebUI JS/CSS）、`SwiftLint`（Swift）、脚本语法与 Git 空白检查。开发过程中反复出现的机械性 Bug 应沉淀为 Layer 1 规则。
2. **Layer 2 · Automatic Verification（自动验证）**：由独立上下文的审查与验证流程依据 `CODING_STANDARDS.md`（编码标准）与本文件（测试标准）及原始 Spec 并行把关，交由人类前必须通过以下核验：
   - **自动化测试**：运行受影响层级的单元与集成契约测试。
   - **核心业务逻辑变更**：必须执行覆盖完整用户业务链路的端到端业务测试。
   - **UI/UX 变更**：必须先拉起本地无缓存 `scripts/preview.py` 或带就绪信号的 `scripts/run-dev.sh`（或使用屏幕共享实时捕获当前应用界面）完成真机/实跑核验，并附验收记录：
     - 构建提交（commit）、测试窗口尺寸（含窄窗与宽窗）、实际操作路径、关键截图（动效须含展开、收起、中途反向三态）、运行时零未捕获报错确认、以及仍需人类终审的未验证项（如原生系统手势）。
3. **Layer 3 · Human Review（人类终审）**：Layer 1 与 Layer 2 全部通过并附完整证据后，由维护者执行最终主观体验核验、代码审阅与 PR 合并。

## 2. 动态行为测试准绳（无毕业制）

本仓库不设固定不变的“毕业测试白名单”。测试是随业务与架构演进的活资产，由行为契约韧性决定留存：

- **可证伪准入**：每条测试必须能因某个具体、可命名的真实用户或调用方缺陷而变红；期望值来自独立真源（规格、手工算例或已知良好字面量），不由被测逻辑复算。
- **缺陷回归硬规则**：凡公开 Seam 上的缺陷修复，必须附带修复前必红、修复后变绿的回归测试。
- **TDD 与动态入库**：开发阶段通过 TDD 产出的高质量行为契约测试默认进入仓库与 PR CI；迭代中持续复盘既有测试，重构未改外部行为却变红的测试判定为耦合实现细节，立即重写为行为测试或删除。
- **Seam 锚定与禁止脆测**：
  - 测试只通过公开接口观察外部可观测行为（如领域状态机与持久化、身份隔离、几何落位数学、桥接协议校验、系统服务契约），不测私有方法、内部状态形状或调用顺序。
  - 测试替身仅用于系统边界（时钟、通知中心、临时文件系统、独立偏好域、系统动画/窗口封装），绝不 mock 仓库内部协作者模块。
  - **禁止像素级脆测**：禁止在自动化测试中编写 DOM 像素坐标、计算色值/透明度、字体渲染或弹簧毫秒/帧数阈值断言；外观、布局与动效手感由 Layer 2 实跑取证与 Layer 3 实机终审覆盖。

## 3. 五类禁止留存的反模式

1. **重言式（Tautologies）**：断言与实现或替身同源，恒真（如替身回显写入数据后再断言读回相等）。应测产品在系统边界替身下的真实计算与持久化输出。
2. **实现细节耦合**：断言内部 SQL 条数、DOM 私有类名或私有函数调用序列。应改为断言公开 Seam 的外部可观测结果。
3. **近似重复（Near-duplicates）**：同一规则在同一 Seam 用不同字面量重复断言。每条规则只在最贴近职责的高阶 Seam 测一次。
4. **薄胶水（Glue）**：仅验证方法 A 调用了方法 B 的转发存在性。应直接测被委托方的真实外部契约。
5. **测试第三方库**：验证 SQLite 唯一约束、`Codable` 或 `WKWebView` 自身能力。只测本仓代码在这些边界上的配置、校验与异常迁移。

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
| `static` | `verify-source.py`（JS 语法、ES 模块无环与导出、离线资源、自定义规则）、`Biome`、`SwiftLint`、Python/Shell 语法、边界检查、`git diff --check` | 默认无参、pre-commit、每次 `ci` 必跑 |
| `unit [Class[/method] ...]` | `static` + `Tests/WebUI/*.test.mjs` 的 Node 行为测试 + Swift 编译与全部（或指定）XCTest | 本地核心验证、手动 `workflow_dispatch` |
| `ci [base-ref]` | 必跑 `static` 与 Node 行为测试；按 `git diff <base-ref>...HEAD` 改动面路由——触及 Swift 源码、测试、工程配置、资源或 CI/构建脚本时追加 `unit`，仅改文档时跳过 Xcode 编译 | GitHub PR 检查 `Full CI` |

- GitHub Actions 保留稳定检查名 `Full CI` 与 `main` 分支保护，仅在面向 `main` 或 `codex/**` 的 `pull_request`（按改动面执行 `ci`，覆盖串联 PR）与手动 `workflow_dispatch`（全量 `unit`）运行，不设 `push: main` 重复构建。
- `Tests/` 禁止 `import WebKit` 与 `XCUI*` 依赖，且 `WebUI/`、`scripts/` 下不留存脱离统一入口的孤儿测试脚本。

## 5. 工作台、日志与开发隔离核验

- **并发锁与隔离**：XCTest 使用 `build/test/DerivedData`（可通过 `GBOARD_BUILD_DIR` 重定向）与身份 `com.fefefefei.Gboard.test`，通过 `build/.locks/test.lock` 防并发冲突，不读写正式数据；`Gboard.xcodeproj/` 仅在 `project.yml` 或文件清单变化时持有 `project.lock` 重生成。
- **XCTest 日志**：完整日志写入 `build/test/logs/xctest.log`，失败时抽取失败用例与 `.swift:行: error:` 摘要。
- **无缓存预览与开发就绪信号**：
  - `python3 scripts/preview.py` 禁用 HTTP 缓存并在启动日志输出服务目录与当前 commit，支持 `window.onerror` / `unhandledrejection` 报错诊断。
  - `bash scripts/run-dev.sh` 以开发身份 `com.fefefefei.Gboard.dev`（独立数据目录 `~/Library/Application Support/Gboard-Dev/`）构建并启动，页面初始化完成后输出 `[GBOARD_READY] pid=<pid> commit=<commit> app=<path>`，自动化验证须等待该信号后再操作，避免与旧进程竞争或触碰 `/Applications/Gboard.app`。
