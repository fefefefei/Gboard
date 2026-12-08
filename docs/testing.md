# 测试说明

本文件是 Gboard 测试执行的唯一来源：唯一入口、CI 门禁、测试工作台与开发隔离核验。什么测试配得上留存（质量标准、反模式与三类测试边界）见 [TESTING_STANDARDS.md](TESTING_STANDARDS.md)；分支、合并与 CI 流程见 [development.md](development.md)。`AGENTS.md` 只保留指向本文件的导航。

## 唯一入口

所有检查与测试都通过 `scripts/test.sh` 运行，仅保留 `static` 与 `unit` 两档：

```sh
bash scripts/test.sh static
bash scripts/test.sh unit
bash scripts/test.sh unit BoardEngineTests
```

不带参数时只执行 `static`。

| 档位 | 内容 | 耗时 | 是否占用测试工作台 |
| --- | --- | --- | --- |
| `static` | `verify-source.py`（JavaScript 语法、模块与离线资源）、Python 语法、shell 与钩子的 `bash -n`、工作区与暂存区的 `git diff --check` | 秒级 | 否 |
| `unit [Class[/method] ...]` | `static`、Swift 编译与核心逻辑 XCTest；不带参数时运行全部留存单测 | 不足 1 秒（增量编译后） | 是 |

pre-commit 只运行 `static`；提 PR 或直推前在本地运行无过滤的 `unit`，GitHub `Full CI` 也运行无过滤的 `unit`。开发中不设置定向测试或实机验收的必跑阶段；选择器与开发版启动命令保留供按需使用。

`static` 检查 JavaScript、Python 与 Shell 语法，ES 模块无环依赖与导出完整性、离线资源清单与引用、内联脚本/样式限制、CSS 花括号配对、测试文件边界，以及工作区与暂存区的 Git 空白错误。它不运行 ESLint、SwiftLint 等通用 lint，也不执行类型检查；Swift 类型检查由 `unit` 中的编译完成。

## 测试留存模型

- 写测试前先确认待测的公开接口 seam（只通过公开接口观察外部行为、不进入内部的测试边界）。
- 落在已确认 seam 上、满足 [TESTING_STANDARDS.md](TESTING_STANDARDS.md) 质量标准的行为测试（包括 `/tdd` 产出的测试）默认留存，进入 `unit` 档与 GitHub `Full CI`。
- 未落在稳定 seam 上的探索探针与脚手架测试在提交前删除，不进入仓库。
- 重构未改变外部行为却导致测试变红时，判定该测试耦合内部实现细节：重写为行为测试或删除，不改产品代码迁就测试。
- 测试失败时先区分产品故障、测试故障或环境故障再动手，不以重跑代替解释。
- 需求或引擎语义有意变化时，同步更新受影响的留存测试。

## GitHub CI

工作流位于 `.github/workflows/ci.yml`，检查名固定为 `Full CI`，调用 `bash scripts/test.sh unit`，无过滤运行仓库内全部留存单测与静态检查。仓库内不存在「留存但 CI 不跑」的孤儿测试；本地交付前与 CI 均执行全量验证。XCTest 日志保留七天。`Full CI` 不覆盖视觉观感、真实鼠标交互与系统权限；这些项目不设必跑验收阶段。

## 测试工作台与并发锁

XCTest 固定使用独立工作台 `build/test/DerivedData`，与开发工作台 `build/dev/DerivedData` 互不覆盖。测试宿主的应用身份是 `com.fefefefei.Gboard.test`（`xcodebuild` 以 `GBOARD_IDENTITY_SUFFIX=.test` 覆写应用包身份），不是正式身份，因此不会读写正式数据目录。

每次 XCTest 运行先获取 `build/.locks/test.lock`。多个会话同时运行时，后到者等待并打印持有锁的进程号。持有锁的进程已经退出时，残留的锁会被自动回收。`GBOARD_BUILD_DIR` 可以把工作台与锁一起移到其他目录。

`Gboard.xcodeproj/` 由 `project.yml` 生成，多个入口共用。`project.yml` 的内容或 `Sources/`、`Tests/` 的文件清单与上次生成时不一致时才重新生成；生成动作持有 `build/.locks/project.lock`。

## XCTest 日志

XCTest 的完整输出写入 `build/test/logs/xctest.log`。失败时入口先打印去重后的失败用例行与 `文件:行: error:` 断言行；没有这类结构化失败（例如编译失败）时，回退到通用的 `error:` / `failed` 摘要（前 40 行），并将日志路径打印到标准错误。

## 按需手动验证开发隔离

`bash scripts/run-dev.sh` 构建并启动开发版。验收时先记录正式版与正式数据的指纹，启动后再比较一次：

```sh
find /Applications/Gboard.app -exec stat -f '%N %m %z' {} + | sort
shasum -a 256 "$HOME/Library/Application Support/Gboard/gboard.sqlite"
```

开发版的身份是 `com.fefefefei.Gboard.dev`，数据写入 `~/Library/Application Support/Gboard-Dev/`，偏好写入 `~/Library/Preferences/com.fefefefei.Gboard.dev.plist`。启动入口只退出开发身份或开发目录下的进程，不触碰 `/Applications/Gboard.app` 与正式数据。
