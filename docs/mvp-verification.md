# MVP 验证记录

规格：[Gboard MVP #14](https://github.com/fefefefei/Gboard/issues/14)。实现票为 #21–#25。旧 #15–#20 已由垂直切片替代，其关闭状态不表示原生实现已验收。

## 已执行

| 检查 | 结果 | 范围 |
| --- | --- | --- |
| `xcodegen generate` | 通过 | 生成 Gboard 工程及测试 scheme |
| `node --test .scratch/gboard-mvp/prototype/GboardBridge.test.cjs` | 通过 | 浏览器桥接请求关联、JSON 载荷与事件订阅 |
| Swift 桥接编解码独立可执行验证 | 通过 | 本地时间戳、可空字段、错误请求拒绝与权威状态事件往返 |
| `Tests/GboardBridgeTests.swift` 独立类型检查 | 通过 | 使用 Xcode XCTest 框架与 Swift overlay |
| 原生桌面宿主独立编译链接 | 通过 | AppKit、WebKit、离线 URL scheme 与桥接；不含 GRDB 集成 |
| `bash -n scripts/build-install.sh` | 通过 | 安装脚本语法 |

## 当前执行环境阻断

- `xcodebuild` 在解析 GRDB.swift 时退出，报错 `Could not resolve host: github.com`。完整应用构建与数据库测试尚未取得通过证据。
- `security find-certificate -a -c Gboard -Z` 返回钥匙串查询错误；`codesign --dryrun --force --sign Gboard` 对临时探测文件返回 `Gboard: no identity found`。用户已确认本机证书名为 `Gboard`；这些结果仅说明当前受限进程未能使用该签名身份，不能推断证书不存在。
- 当前会话无法写入仓库 `.git`，创建集成分支和提交失败。实现以工作区改动保留，没有提交、合并或推送。
- 未安装或替换 `/Applications/Gboard.app`，未更改签名、钥匙串或系统权限。

## 放行前必须补测

以下项目均未被以上静态或独立验证替代；完成实测前保持 #14 与相应实现票开放。

- [ ] 在可获取 GRDB 的环境执行 README 中的完整 `xcodebuild test`，验证真实 SQLite WAL 持久化与事务。
- [ ] 使用 `Gboard` 证书运行安装脚本，核验 Bundle ID、签名、离线资源与启动。
- [ ] 覆盖构建升级后数据及通知权限继承；安装失败恢复旧版演练。
- [ ] 桌面层首次点击、文本输入、顶栏跨屏拖拽、边缘缩放及各视角切换时外框不变。
- [ ] Mission Control、全屏 Space、Stage Manager、点击壁纸显示桌面下的可见性。
- [ ] 默认与录制快捷键呼出/退回，Spotlight 重开仅浮出已有实例。
- [ ] 多屏拔插、主屏变化、常驻屏恢复、当前光标屏呼出与尺寸位置重置。
- [ ] 通知授权、实际横幅、完成/延后动作回写、休眠跨日唤醒补检。
- [ ] 系统/深色/浅色、减弱动态效果、开机自启实际运行。
- [ ] 在应用内逐项验证新建、编辑、长按完成、撤销完成、归档、恢复、永久删除及重启后的数据。
- [ ] Tag 及调色板增删、默认 Tag 保护、引用回迁与重启保留。
- [ ] Safari 和原生 WebKit 零错误、518 pt 编辑器、0.25× 动效及减弱动态效果回归。
