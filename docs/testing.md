# 测试说明

本文件是 Gboard 测试入口与测试维护规则的唯一来源。`AGENTS.md` 只保留指向本文件的导航；分支、合并与 CI 流程见 [development.md](development.md)。

## 唯一入口

所有检查与测试都通过 `scripts/test.sh` 运行。保留 `static`、`unit`、`full` 分层，并提供修改面选择：

```sh
bash scripts/test.sh static
bash scripts/test.sh unit
bash scripts/test.sh web palette
bash scripts/test.sh scripts test_test_entry
bash scripts/test.sh xctest DesktopBoardLayoutTests
bash scripts/test.sh build packaging
```

不带参数时只执行 `static`。`full` 仅在 GitHub Actions 中运行，本地调用会在检查、构建与测试开始前失败。

| 档位 | 内容 | 耗时 | 是否占用测试工作台 |
| --- | --- | --- | --- |
| `static` | `verify-source.py`（JavaScript 语法、模块与离线资源）、Python 语法、shell 与钩子的 `bash -n`、工作区与暂存区的 `git diff --check` | 秒级 | 否 |
| `unit [Class[/method] ...]` | `static`、全部 Node/Python 测试、纯逻辑 XCTest；可选择纯逻辑类或方法 | 原有全组约 1 分钟 | 是 |
| `full` | `static`、全部 Node/Python 测试、全量 XCTest、真实 Release 签名打包与安装脚本测试；仅供 GitHub CI | 原有本机约 5 分钟，runner 耗时另计 | 是 |

耗时是既有开发环境的估计，不是远端 CI 的承诺。pre-commit 只运行 `static`；流程与合并门禁见 [development.md](development.md)。

`unit` 档只运行不创建窗口的测试类：`BoardEngineTests`、`BoardPlacementCalculatorTests`、`BoardIdentityTests`、`NativeNotificationSyncPlanTests`、`NativeNotificationActionRouteTests`、`GboardBridgeTests` 与 `BoardPresentationSpringTests`。新增纯逻辑测试类时，把它加进 `scripts/test.sh` 的 `pure_logic_tests`，并同步更新 `scripts/test_test_entry.py` 的 `PURE_LOGIC_TESTS`。

## 测试审阅规则

每个测试与检查（含静态检查）按三个标准评估，不预设必须减少测试，不以测试数量、覆盖率或全部变绿为成功标准：

1. **检错价值**：它保护什么仍然有效的行为、兼容性承诺或工程约束？
2. **执行可靠性**：它能否控制数据、时间、随机性、系统状态和外部依赖？
3. **维护成本**：行为不变的重构是否会迫使它修改？失败能否清楚定位？

审阅或新增单个用例时，必须回答四个问题，并在 PR 描述中给出答案：

1. 保护目标是什么？
2. 预期结果的独立依据是什么？依据是规格、GLOSSARY、ADR 或已发布版本的行为，不是产品代码本身；断言不得复制产品算法来计算预期结果。
3. 哪种需求变化应修改测试，哪种内部重构不应修改？
4. 测试属于哪个执行阶段（见下表）？

### 处置口径

- **保留**：保护有效契约，预期结果有独立依据，运行可靠，成本合理。
- **改写**：保护目标有价值，但断言绑定了内部对象、私有调用顺序、代码形状、不受控时序，或复制了产品算法计算预期结果。
- **合并**：重复覆盖相同风险，额外用例没有独立检错价值。
- **删除**：只证明一次性开发操作、已失效要求或旧实现仍保持原状，且没有兼容性或长期回归价值。
- **调整执行阶段**：目标有价值，但依赖与成本不适合当前阶段；必须写明后移后失去的保障及补偿方式。
- **隔离**：仅在有证据表明属于测试或环境故障时使用。必须记录失去的保障、对应 issue、修复责任与恢复条件，且隔离状态必须可见，不得表现为完整验证通过。已确认的产品故障必须修复，不能靠隔离放行。

按具体用例和断言判断，不按整个文件或测试框架一刀切。明确的视觉要求（颜色、尺寸、动效）仍是有效契约，不因其涉及视觉就删除；兼容性测试不因其源自旧版本而自动删除；UI 测试可以是长期测试，纯逻辑测试也可能没有价值。

### 需求变化与故障分类

- 需求或实现变化时，同一次修改里检查已有断言是否仍有效，并完成相应的新增、更新、合并或删除。
- TDD 过程中产生的测试不自动获得长期门禁资格；转正前按本节规则审阅。
- 测试失败时先判断故障类别——产品故障修产品、测试故障修测试、环境故障修环境——再动手。重跑不能代替对失败原因的解释。
- 不建立脱离执行配置、需要反复手工同步的测试台账；测试名单以 `scripts/test.sh` 与 `scripts/test_test_entry.py` 为准。

## 执行阶段与门禁

| 阶段 | 入口 | 触发条件 | 阻塞范围 |
| --- | --- | --- | --- |
| 开发中 | `bash scripts/test.sh <修改面>`（见下节） | 日常开发反馈 | 不阻塞合并；探索脚本、临时探针和一次性证据不自动进入长期回归套件 |
| PR 门禁 | PR 创建或更新触发 GitHub `Full CI`；推送前先在本地运行静态检查与修改面测试 | 每个面向 `main` 的 PR | 阻塞合并：分支包含最新 `main` 且 `Full CI` 通过后才允许合并，不做局部豁免 |
| main 验证 | `main` 每次 push 触发 `Full CI` | 每次合并或维护者指定的小改直推 | 失败即暂停新功能合入，先恢复主线；PR 检查通过不等于 main 已验证 |
| 发布验收 | `bash scripts/package-release.sh` 与 `bash scripts/install-release.sh`，加人工实机验收清单 | 明确的发布候选 | 阻塞发布；人工项如实列出，不由自动测试代答；结果只对应同一候选提交 |

PR 涉及窗口、WebKit 或构建脚本时，本地选择须追加对应回归；影响范围不明确时扩大对应测试层。发布候选的自动部分以 `build` 档与打包安装脚本测试为入口；真实鼠标、系统权限与发布放行等人工验收项见 [CODING_STANDARDS.md](../CODING_STANDARDS.md) 与相应 ADR，保持人工执行。

## 按修改面选择

下列入口都先运行 `static`。选择覆盖改动及其依赖的测试，在 PR 中记录选择依据；影响范围不明确时扩大对应层，不在本地运行 `full`。

| 修改面 | 命令 | 选择范围 |
| --- | --- | --- |
| 文档、协作规则 | `bash scripts/test.sh static` | 若改动包含可执行脚本、钩子或 CI，还需对应脚本测试与远端验证 |
| WebUI 桥接或 palette | `bash scripts/test.sh web [GboardBridge\|palette ...]` | 无选择时运行两个 Node 测试文件 |
| 静态校验、开发脚本、测试入口与钩子 | `bash scripts/test.sh scripts [test_verify_source\|test_run_dev\|test_test_entry ...]` | 无选择时运行三个 Python 测试文件 |
| 领域引擎、身份、定位、桥接编解码等纯逻辑 | `bash scripts/test.sh unit [Class[/method] ...]` | 无选择时运行全部纯逻辑类；拒绝选择窗口测试 |
| 窗口、WebKit、系统集成或指定 XCTest 回归 | `bash scripts/test.sh xctest Class[/method] ...` | 必须明确选择类或方法，可传多个；不隐式运行全部 XCTest |
| 打包、签名、安装脚本 | `bash scripts/test.sh build [filter]` | filter 是现有用例名的子串；无选择时运行全部打包安装脚本测试 |

例如：

```sh
bash scripts/test.sh unit BoardEngineTests GboardBridgeTests
bash scripts/test.sh xctest DesktopBoardLayoutTests GboardWebKitTests TagPickerWebKitTests
bash scripts/test.sh scripts test_test_entry test_run_dev
bash scripts/test.sh build install
```

WebUI 视角、布局、样式与动效改动需要对应 WebKit 或窗口测试；Node 桥接测试不能替代这些回归。修改共享构建内核时，选择开发入口、测试入口和打包安装的受影响用例。不存在的测试类、无效档位及没有匹配的打包安装过滤器会失败；XCTest 成功退出但执行数为零也会失败。

## GitHub 全量环境

工作流位于 `.github/workflows/ci.yml`，检查名固定为 `Full CI`，调用 `bash scripts/test.sh full`。托管 macOS 26 runner 使用指定的 Xcode，覆盖原生玻璃效果以及窗口、WebKit 和纯逻辑测试。Node 与 Python 版本在工作流固定，XcodeGen 在需要时安装。

`scripts/ci-signing.sh` 只允许在 GitHub 托管 runner 运行，在临时目录创建一天有效的 `Gboard CI` 自签身份及独立钥匙串。它不读取开发者签名私钥或发布凭证，也不使用 ad-hoc 签名代替现有签名校验。真实打包安装测试仍检查 Authority、Hardened Runtime、归档校验、安装与回滚。导入后删除散落的证书与私钥文件；钥匙串与信任设置随一次性 VM 销毁，不额外执行手工撤销信任。该生命周期由 [GitHub 托管 runner](https://docs.github.com/en/actions/how-tos/deploy/deploy-to-third-party-platforms/sign-xcode-applications#required-clean-up-on-self-hosted-runners) 保证。XCTest 日志保留七天。

远端首次接入或 runner/Xcode 更新后，必须以实际全量结果确认环境可用；不通过跳过窗口或签名测试取得绿灯。自动测试不代表真实鼠标、系统权限和发布放行等人工验收已完成。

## 测试工作台与并发锁

XCTest 固定使用独立工作台 `build/test/DerivedData`，与开发工作台 `build/dev/DerivedData` 互不覆盖。测试宿主的应用身份是 `com.fefefefei.Gboard.test`（`xcodebuild` 以 `GBOARD_IDENTITY_SUFFIX=.test` 覆写应用包身份），不是正式身份，因此不会读写正式数据目录。

每次 XCTest 运行先获取 `build/.locks/test.lock`。多个会话同时运行时，后到者等待并打印持有锁的进程号。持有锁的进程已经退出时，残留的锁会被自动回收。`GBOARD_BUILD_DIR` 可以把工作台与锁一起移到其他目录。

`Gboard.xcodeproj/` 由 `project.yml` 生成，多个入口共用。`project.yml` 的内容或 `Sources/`、`Tests/` 的文件清单与上次生成时不一致（新增、移动、删除或改名文件，或修改规格）时才重新生成；生成动作持有 `build/.locks/project.lock`。

## XCTest 日志

XCTest 的完整输出写入 `build/test/logs/xctest.log`。失败时入口先打印去重后的失败用例行与 `文件:行: error:` 断言行；没有这类结构化失败（例如编译失败）时，回退到通用的 `error:` / `failed` 摘要（前 40 行）。两种路径都把日志路径打印到标准错误。

## 手动验证开发隔离

`bash scripts/run-dev.sh` 构建并启动开发版。验收时先记录正式版与正式数据的指纹，启动后再比较一次：

```sh
find /Applications/Gboard.app -exec stat -f '%N %m %z' {} + | sort
shasum -a 256 "$HOME/Library/Application Support/Gboard/gboard.sqlite"
```

开发版的身份是 `com.fefefefei.Gboard.dev`，数据写入 `~/Library/Application Support/Gboard-Dev/`，偏好写入 `~/Library/Preferences/com.fefefefei.Gboard.dev.plist`。启动入口只退出开发身份或开发目录下的进程，不触碰 `/Applications/Gboard.app` 与正式数据。

## 打包与安装的测试

打包安装脚本测试属于 `full`，也可通过 `build` 选择本地修改面。默认需要钥匙串中的 `Gboard` 签名身份，`GBOARD_SIGNING_IDENTITY` 可覆盖；CI 使用独立的临时身份。打包用例在一个已提交的工作区副本里运行，因此当前工作区是否干净不影响结果。安装用例只写入临时目录，不改动 `/Applications/Gboard.app`。通过统一入口传递名称子串：

```sh
bash scripts/test.sh build packaging
```
