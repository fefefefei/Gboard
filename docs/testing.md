# 测试说明

本文件是 Gboard 测试入口的唯一说明。`AGENTS.md` 只保留指向本文件的导航。

## 唯一入口

所有测试都通过 `scripts/test.sh` 运行，分三档：

```sh
bash scripts/test.sh static
bash scripts/test.sh unit
bash scripts/test.sh full
```

不带参数时等同于 `full`。

| 档位 | 内容 | 耗时 | 是否占用测试工作台 |
| --- | --- | --- | --- |
| `static` | `verify-source.py`（模块与离线资源）、Node 桥接测试、全部 shell 脚本的 `bash -n`、三个脚本测试文件 | 秒级 | 否 |
| `unit` | `static` 全部内容，加上纯逻辑 XCTest | 约 1 分钟 | 是 |
| `full` | `static` 全部内容、全量 XCTest、`test_build_scripts.sh`（含真实 Release 构建与打包安装演练） | 约 5 分钟 | 是 |

`unit` 档只运行不创建窗口的测试类：`BoardEngineTests`、`BoardPlacementCalculatorTests`、`BoardIdentityTests`、`NativeNotificationSyncPlanTests`、`NativeNotificationActionRouteTests`、`GboardBridgeTests` 与 `BoardPresentationSpringTests`。新增纯逻辑测试类时，把它加进 `scripts/test.sh` 的 `pure_logic_tests`，并同步更新 `scripts/test_test_entry.py` 的 `PURE_LOGIC_TESTS`。

## 测试工作台与并发锁

XCTest 固定使用独立工作台 `build/test/DerivedData`，与开发工作台 `build/dev/DerivedData` 互不覆盖。测试宿主的应用身份是 `com.fefefefei.Gboard.test`，不是正式身份，因此不会读写正式数据目录。

每次 XCTest 运行先获取 `build/.locks/test.lock`。多个会话同时运行时，后到者等待并打印持有锁的进程号。持有锁的进程已经退出时，残留的锁会被自动回收。`GBOARD_BUILD_DIR` 可以把工作台与锁一起移到其他目录。

`Gboard.xcodeproj/` 由 `project.yml` 生成，多个入口共用。`project.yml` 的内容或 `Sources/`、`Tests/` 的文件清单与上次生成时不一致（新增、移动、删除或改名文件，或修改规格）时才重新生成；生成动作持有 `build/.locks/project.lock`。

## XCTest 日志

XCTest 的完整输出写入 `build/test/logs/xctest.log`。失败时入口把日志中的错误行与日志路径一起打印到标准错误。

## 手动验证开发隔离

`bash scripts/run-dev.sh` 构建并启动开发版。验收时先记录正式版与正式数据的指纹，启动后再比较一次：

```sh
find /Applications/Gboard.app -exec stat -f '%N %m %z' {} + | sort
shasum -a 256 "$HOME/Library/Application Support/Gboard/gboard.sqlite"
```

开发版的身份是 `com.fefefefei.Gboard.dev`，数据写入 `~/Library/Application Support/Gboard-Dev/`，偏好写入 `~/Library/Preferences/com.fefefefei.Gboard.dev.plist`。启动入口只退出开发身份或开发目录下的进程，不触碰 `/Applications/Gboard.app` 与正式数据。

## 打包与安装的测试

`test_build_scripts.sh` 属于 `full` 档，需要钥匙串中的 `Gboard` 签名身份。打包用例在一个已提交的工作区副本里运行，因此当前工作区是否干净不影响结果。安装用例只写入临时目录，不改动 `/Applications/Gboard.app`。可追加名称子串只运行匹配的用例：

```sh
bash scripts/test_build_scripts.sh packaging
```
