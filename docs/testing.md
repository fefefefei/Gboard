# 测试说明

本文件是 Gboard 测试入口与测试留存规则的唯一来源。`AGENTS.md` 只保留指向本文件的导航；分支、合并与 CI 流程见 [development.md](development.md)。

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

pre-commit 只运行 `static`；提 PR 或合并前在本地与 GitHub `Full CI` 运行 `unit`。

## 测试留存规则

### 两类测试与默认生命周期

仓库将自动化测试分为两类：

- **临时验证测试**：开发、修 bug 或执行 `/tdd` 时编写的脚手架脚本、探索探针与临时断言。**默认提交前删除，不进入仓库。**
- **长期自动化测试**：实行**毕业制**，仅保留核心底层业务逻辑与数据安全隔离契约（当前为 `BoardEngineTests` 与 `BoardIdentityTests`）以及 `static` 静态检查。

### 不纳入长期自动化的范围

以下内容不进入仓库测试套件与 `Full CI`，改由 `bash scripts/run-dev.sh` 开发期验证与实机验收承担：

- WebUI 布局、视觉比例、配色与玻璃材质参数
- AppKit 原生窗口缩放、焦点、遮挡与弹簧动效时序
- 系统服务交互、Debug 专用工具、脚本自身测试与打包安装测试

**规范文档与自动化测试解绑**：[CODING_STANDARDS.md](../CODING_STANDARDS.md)、[GLOSSARY.md](../GLOSSARY.md) 与 ADR 定义设计理念、领域词表与人工验收标准，不自动赋予自动化测试资格。

### 故障分类与提交前剪枝

- 使用 `/tdd` 或新增测试前，先区分“临时验证”与“长期核心逻辑契约”；提交前删除未达到毕业标准的临时测试。
- 需求或引擎语义变化时，同步更新受影响的留存单测。
- 测试失败时先区分产品故障、测试故障或环境故障再动手，不以重跑代替解释。

## GitHub CI

工作流位于 `.github/workflows/ci.yml`，检查名固定为 `Full CI`，调用 `bash scripts/test.sh unit`。XCTest 日志保留七天。自动测试不代表视觉观感、真实鼠标与系统权限等人工验收已完成。

## 测试工作台与并发锁

XCTest 固定使用独立工作台 `build/test/DerivedData`，与开发工作台 `build/dev/DerivedData` 互不覆盖。测试宿主的应用身份是 `com.fefefefei.Gboard.test`（`xcodebuild` 以 `GBOARD_IDENTITY_SUFFIX=.test` 覆写应用包身份），不是正式身份，因此不会读写正式数据目录。

每次 XCTest 运行先获取 `build/.locks/test.lock`。多个会话同时运行时，后到者等待并打印持有锁的进程号。持有锁的进程已经退出时，残留的锁会被自动回收。`GBOARD_BUILD_DIR` 可以把工作台与锁一起移到其他目录。

`Gboard.xcodeproj/` 由 `project.yml` 生成，多个入口共用。`project.yml` 的内容或 `Sources/`、`Tests/` 的文件清单与上次生成时不一致时才重新生成；生成动作持有 `build/.locks/project.lock`。

## XCTest 日志

XCTest 的完整输出写入 `build/test/logs/xctest.log`。失败时入口先打印去重后的失败用例行与 `文件:行: error:` 断言行；没有这类结构化失败（例如编译失败）时，回退到通用的 `error:` / `failed` 摘要（前 40 行），并将日志路径打印到标准错误。

## 手动验证开发隔离

`bash scripts/run-dev.sh` 构建并启动开发版。验收时先记录正式版与正式数据的指纹，启动后再比较一次：

```sh
find /Applications/Gboard.app -exec stat -f '%N %m %z' {} + | sort
shasum -a 256 "$HOME/Library/Application Support/Gboard/gboard.sqlite"
```

开发版的身份是 `com.fefefefei.Gboard.dev`，数据写入 `~/Library/Application Support/Gboard-Dev/`，偏好写入 `~/Library/Preferences/com.fefefefei.Gboard.dev.plist`。启动入口只退出开发身份或开发目录下的进程，不触碰 `/Applications/Gboard.app` 与正式数据。
