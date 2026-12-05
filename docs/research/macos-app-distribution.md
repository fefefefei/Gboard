# macOS 应用对外分发路径调研（GitHub Releases 与签名公证）

> **资料状态**：2026-12-04 的调研，对应 [GitHub #28](https://github.com/fefefefei/Gboard/issues/28)。两条路径的结论基于 Apple / Homebrew / Sparkle / GitHub 官方文档加本机（macOS 27.2.1）实测；Apple 官方文档的版本边界是 Platform Security 指南（Gatekeeper 章节更新于 2024-12-19，描述 macOS 15 Sequoia 行为），macOS 26/27 无专门官方文档，相关表现以本机实测标注。费用、Homebrew 收录政策与 Sparkle 要求可能调整，落地前按来源索引复核；文中的 `scripts/build-install.sh` 已随 [#39](https://github.com/fefefefei/Gboard/issues/39) 改名为 `scripts/install-release.sh`，并改为安装候选正式 ZIP、不再编译，行号与脚本语义以现行脚本为准。

- **调研环境**：`macOS 27.2.1`（Build `26B131`）、Apple Silicon（arm64）、Xcode 27.2（Build 27B52）、Homebrew 7.0.18
- **适用范围**：`scripts/build-install.sh` 的对外分发改造、GitHub Releases / Homebrew 两条发布通道、Sparkle 2 自动更新选型
- **仓库现状基线**：[release v.0.1](https://github.com/fefefefei/Gboard/releases/tag/v.0.1) 产物为 `Gboard-v.0.1-macos-arm64.zip` + `SHA256SUMS`（ZIP 载体，非 DMG）；`project.yml` 为 `CODE_SIGN_STYLE: Manual` + `CODE_SIGN_IDENTITY: Gboard` + `ENABLE_HARDENED_RUNTIME: YES`；`scripts/build-install.sh` 第 7 行已支持 `GBOARD_SIGNING_IDENTITY` 环境变量，第 52 行 `codesign --force --deep --options runtime --timestamp=none --sign Gboard`，第 35 行以 `grep -Fx "Authority=$signing_identity"` 校验签名者

---

## 结论摘要

| 维度 | 路径 1：GitHub Releases（现状 ZIP，自签） | 路径 2：Developer ID 签名 + 公证 |
| :--- | :--- | :--- |
| 费用 | 0 元 | Apple Developer Program $99/年（[官方](https://developer.apple.com/programs/)） |
| 用户首启体验（macOS 27.2 实测口径） | ZIP 解压后 app 带 quarantine，双击被 Gatekeeper 拦截；需"系统设置 > 隐私与安全性 > 仍要打开 > 打开"四步放行，每台机器一次性 | 双击直接运行，Gatekeeper 显示已验证；零放行操作 |
| Homebrew 官方仓库（homebrew-cask） | **不可能收录**：官方政策要求 cask 工件通过 Homebrew 的 Gatekeeper 检查（[Acceptable-Casks](https://docs.brew.sh/Acceptable-Casks)） | 公证后具备收录资格（另需满足版本、sha256 等条款） |
| 自建 Homebrew tap | 可行；`brew tap-new` 官方支持；brew 照样给下载打 quarantine（brew 7.0.18 已删除 `--no-quarantine`），用户仍需一次 Open Anyway | 可行；体验相同，无 Gatekeeper 拦截 |
| 自动更新 | 无（Sparkle 2 只推荐不强制公证，但 EdDSA 签名必需） | Sparkle 2 完整体验：公证 app + EdDSA 签名 appcast |
| 长期维护成本 | 低；但 macOS 每次收紧 Gatekeeper（Sequoia 先例）需重新验证用户指引 | $99/年 + Developer ID 证书到期/吊销换新（已装用户不受影响，官方明确）+ 公证凭证管理 |
| **推荐结论** | **近期用**：个人/小范围分发，v.0.1 已在用，配合发布说明中的四步放行指引即可 | **要面向其他 macOS 用户公开分发时升级**：$99/年买到"双击即用 + 官方仓库收录资格 + 自动更新"，是唯一能让陌生用户零摩擦安装的路径 |

一句话结论：路径 1 零成本但每台新机器都要手动放行，且永远进不了官方 homebrew-cask；路径 2 用 $99/年消掉全部用户侧摩擦。两段式推进：先路径 1 发布（零改动），有公开分发需求后按第 10 节方案把 `build-install.sh` 平滑升级到路径 2。

---

## 一手来源与核查范围

| 来源 | 获取方式 | 状态 |
| :--- | :--- | :--- |
| [Apple Platform Security: Protecting against malware](https://support.apple.com/guide/security/protecting-against-malware-sec469d4728e/web) | WebFetch | HTTP 200（告警类型与 Open Anyway 步骤全文提取） |
| [Apple Platform Security: Gatekeeper and runtime protection](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web) | webReader | HTTP 200（完整读取；页面标注 Published Date 2024-12-19） |
| [Apple Support 102445: Safely open apps on your Mac](https://support.apple.com/en-us/102445) | WebFetch | HTTP 200（首取 429，重试成功；无"右键打开已移除"字样，见第 2 节） |
| [Apple: Notarizing macOS software before distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) | `curl` 官方 `.md` 端点 | HTTP 200（完整读取 135 行） |
| [Apple: Customizing the notarization workflow](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) | `curl` `.md` | HTTP 200（完整读取 243 行） |
| [Apple: Resolving common notarization issues](https://developer.apple.com/documentation/security/resolving-common-notarization-issues) | `curl` `.md` | HTTP 200（完整读取 203 行） |
| [Apple Developer Program](https://developer.apple.com/programs/) | WebFetch | HTTP 200（$99/年） |
| [Apple: Developer ID](https://developer.apple.com/support/developer-id/) | WebFetch | HTTP 200（证书到期/吊销行为原文） |
| [Apple: Developer ID Intermediate Certificate Updates](https://developer.apple.com/support/developer-id-intermediate-certificate/) | WebFetch | HTTP 200（中间证书有效期与日期） |
| [Apple Help: Create Developer ID certificates](https://developer.apple.com/help/account/certificates/create-developer-id-certificates) | WebFetch | HTTP 200（创建流程、每团队 5+5 张上限） |
| [Apple Help: Cloud-managed certificates](https://developer.apple.com/help/account/certificates/cloud-managed-certificates) | WebFetch | HTTP 200（Xcode 13+ 云签名与自动轮换） |
| [Apple TN3127: Inside Code Signing Requirements](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements) | `curl` `.md` | HTTP 200（347 行；DR 与签名者身份） |
| [Apple: Building a universal macOS binary](https://developer.apple.com/documentation/apple-silicon/building-a-universal-macos-binary) | `curl` `.md` | HTTP 200（253 行；**正文已无**"arm64 必须签名"语句，见第 1 节证据链） |
| [Homebrew Cask Cookbook](https://docs.brew.sh/Cask-Cookbook) | `gh api` raw（`Homebrew/brew` master `docs/`） | 完整读取 1657 行；Gatekeeper 引用仅 1 处 |
| [Homebrew Acceptable-Casks](https://docs.brew.sh/Acceptable-Casks) | `gh api` raw | 完整读取（收录条款原文） |
| [Homebrew Security and Supply Chain](https://docs.brew.sh/Security-and-Supply-Chain) | `gh api` raw | 完整读取（quarantine 政策原文） |
| [Homebrew: How to Create and Maintain a Tap](https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap) | `gh api` raw | 完整读取（`brew tap-new` 流程） |
| brew 源码 `cask/quarantine.rb`、`extend/os/mac/cask/quarantine.rb`、`cask/download.rb`、`docs/Manpage.md` | `gh api` raw | 完整读取关键文件；`download.rb` L254 为 quarantine 调用点 |
| [homebrew-cask CONTRIBUTING.md](https://github.com/Homebrew/homebrew-cask/blob/main/CONTRIBUTING.md) | `gh api` raw | 已读取；无 Gatekeeper/notarization 收录语句（政策集中在 Acceptable-Casks） |
| [Sparkle 官方文档](https://sparkle-project.org/documentation/) | WebFetch | HTTP 200 |
| [Sparkle: Publishing an update](https://sparkle-project.org/documentation/publishing/) | WebFetch | HTTP 200（`sign_update`、`sparkle:edSignature`、"Signing is mandatory"） |
| Sparkle 仓库 `Documentation/Security.md` | `gh api` raw | 完整读取（权限分离、无 EdDSA 更新已 deprecated） |
| [GitHub Docs: About releases](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases) | WebFetch | HTTP 200（资产上限：每次 release 最多 1000 个资产、单文件 ≤ 2 GiB） |
| [sindresorhus/create-dmg](https://github.com/sindresorhus/create-dmg)、[andreyvit/create-dmg](https://github.com/andreyvit/create-dmg) | GitHub API | 未归档；最近推送 2026-03-21 / 2026-07-02，5398 / 2666 星 |
| **本机实测**（macOS 27.2.1） | 见下表 | 全部在本次调研中执行，命令与输出摘录见正文 |
| [Macworld: Sequoia Open Anyway](https://www.macworld.com/article/2457844/what-to-do-when-you-cant-open-an-app-you-just-installed-in-macos-sequoia.html)、[Michael Tsai 汇总](https://mjtsai.com/blog/2024/07/05/sequoia-removes-gatekeeper-contextual-menu-override) | WebSearch | 旁证（右键绕过移除、Open Anyway 1 小时时限），不作为唯一依据 |

### 本机实测项汇总

| 实测 | 命令/方法 | 结果 |
| :--- | :--- | :--- |
| 系统版本 | `sw_vers` | macOS 27.2.1 (26B131)，arm64 |
| Gboard 自签证书 | `security find-identity -v -p codesigning` | 1 张 `Gboard` 证书；`openssl x509 -text`：subject=issuer=`CN=Gboard,C=CN`（自签），有效期 2026-12-02 至 2036-11-29（10 年），EKU=Code Signing |
| 已装 app 签名属性 | `codesign -dv --verbose=4 /Applications/Gboard.app` | `flags=0x10000(runtime)`（hardened runtime 开启）、`Authority=Gboard`、`TeamIdentifier=not set`、只有 `Signed Time=` 无 `Timestamp=` 行（无安全时间戳，与 `--timestamp=none` 一致） |
| Gatekeeper 全局状态 | `spctl --status` | `assessments enabled` |
| Gboard.app Gatekeeper 判定 | `spctl --assess --type execute /Applications/Gboard.app` | `rejected`（exit 3）；`xcrun stapler validate`：`does not have a ticket stapled to it`；`codesign --verify --deep --strict` 通过（完整性没问题，是信任被拒） |
| arm64 无签名强制 | `cc` 编译后 `codesign --remove-signature` 再直接执行 | 无签名二进制 exit 137（SIGKILL）；`codesign -s -` 后 exit 0；编译产物默认即 `flags=0x20002(adhoc,linker-signed)` |
| ad-hoc app 判定 | 最小 `.app` + `codesign --force --sign -` | `spctl --assess --type execute`：`rejected`（exit 3），有无 quarantine 均如此 |
| quarantine 提取传播 | 浏览器下载等价物：给 ZIP 打 quarantine 后 `open`（Archive Utility）、`unzip`、`tar -xf` | 三条路径解压出的 `.app` 与内部二进制均自动带上 `com.apple.quarantine`（flags `0083`，agent 为空）与 `com.apple.provenance`——CLI 下载+解压也躲不过 Gatekeeper |
| DMG quarantine 传播 | quarantined DMG，`hdiutil attach`（默认参数）与 `open`（Finder 路径） | 挂载内容**均无** quarantine；quarantined DMG 本身 `spctl --assess` `rejected`（exit 3）。注意：与部分旧资料描述的"DMG 传播 quarantine"相反，以本机实测为准，旧系统未验证 |
| spctl 选项现状 | `man spctl` | usage 仅 `--assess`、`--status`、`--global-enable`、`--global-disable \| --disable-status`、`--purge`；`--master-disable` 已不在文档 |
| 链接器 ad-hoc 默认 | `man ld` | `-adhoc_codesign`：*“The default for Apple Silicon binaries is to be ad-hoc codesigned”* |
| notarytool/stapler 可用性 | `xcrun notarytool --help`、`xcrun notarytool submit --help`、`xcrun stapler --help` | Xcode 27.2 自带；`submit` 支持 App Store Connect API key（`--key`/`--key-id`）与 Apple ID + keychain profile；stapler 支持格式含 "UDIF disk images" |
| brew `--no-quarantine` | `brew install/upgrade/info --help`、`man brew`、代码搜索 | brew 7.0.18 帮助与 man 均无 quarantine 字样；仓库代码搜索 `no-quarantine`/`no_quarantine` 0 命中——该开关已不存在 |

---

## 1. Gatekeeper 判定链：五种签名状态的表现

**官方机制原文**（Platform Security，Gatekeeper 章节，2024-12-19）：*“When a user downloads and opens an app, a plug-in, or an installer package from outside the App Store, Gatekeeper verifies that the software is from an identified developer, is notarized by Apple to be free of known malicious content, and hasn't been altered.”* 以及 *“by default, all software in macOS is checked for known malicious content the first time it's opened, regardless of how it arrived on the Mac.”*

| 签名状态 | arm64 可执行性（内核层） | Gatekeeper 判定（quarantined 首启） | 证据层次 |
| :--- | :--- | :--- | :--- |
| 完全无签名 | **无法执行**：本机实测 SIGKILL（exit 137）。官方一手佐证：本机 `man ld` *“The default for Apple Silicon binaries is to be ad-hoc codesigned”*——链接器默认兜底，所以真实世界几乎不会出现裸二进制。历史官方文档（2020 Apple Silicon 发布期）与 TN3127 是旁证；现行 developer.apple.com 页面已不再重述该句（已核 `building-a-universal-macos-binary` 253 行正文无此内容） | GUI 提示 app "can't be opened" / damaged 类（官方 Platform Security 描述被篡改/损坏 app 的文案族） | 本机实测 + 官方 man 页 + 官方告警文案族；GUI 具体弹窗未自动化验证 |
| ad-hoc（`codesign -s -`） | 可执行（本机实测） | `spctl --assess` `rejected`（本机实测，exit 3，有/无 quarantine 均是）。GUI 归入"无法验证开发者/无法检查恶意软件"告警族，可走 Open Anyway 放行（推断：依据官方告警类型划分 + CLI rejected；GUI 弹窗无法自动化点击验证） | 本机实测（CLI）+ 官方告警分类；GUI 具体表现标注为推断 |
| 自签证书（Gboard 现状） | 可执行 | `codesign --verify --deep --strict` 通过（完整性 OK）；`spctl --assess` `rejected`；`stapler validate` 无票据（本机实测）。GUI 表现与 ad-hoc 同族：无法验证开发者，走 Open Anyway | 本机实测（CLI）；GUI 标注为推断 |
| Developer ID，未公证 | 可执行 | Gatekeeper 拒绝。官方原文：*“Beginning in macOS 10.15, all software built after June 1, 2019, and distributed with Developer ID must be notarized”*（[公证总览](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)）；GUI 归"cannot check for malicious software"告警族，可 Open Anyway | 官方文档 + 官方告警分类 |
| Developer ID，公证 + staple | 可执行 | Gatekeeper 通过，首启对话框显示 Apple 已验证信息：*“the presence of a ticket (either online or attached to the executable) tells Gatekeeper that Apple notarized the software”*（官方原文）。staple 让无网环境也能过检（官方原文） | 官方文档 |

GUI 告警文案族出自官方 Platform Security（四种：下载来源提示 / 无法检查恶意软件 / 无法验证开发者 / 非 App Store 来源；损坏或含已知恶意软件时提示"将损坏电脑/无法打开"并可能移入废纸篓）。具体弹窗文本因系统版本而异，本报告不给逐字弹窗截图级描述。

## 2. "右键打开"绕过移除与当前放行流程

- 官方现行指引只有一条路径：*“Open System Settings. Click Privacy & Security, scroll down, and click the Open Anyway button... The warning prompt reappears and, if you're absolutely sure that you want to open the app anyway, you can click Open.”*（[102445](https://support.apple.com/en-us/102445) 与 Platform Security 同文）。
- **"Control-click Open 已在 Sequoia 移除"没有找到官方页面明确陈述**（102445 与 Platform Security 均无此句，已两次核查）。该变化目前只有第三方一致报道（Michael Tsai、AppleInsider、Macworld，见来源表）。证据止于：官方只写 Open Anyway 流程；旁证为多篇独立报道；macOS 26/27 无专门官方文档。
- Open Anyway 出现的前提是先在 Finder 双击触发一次拦截弹窗；Macworld 报道该按钮在拦截后约 1 小时内可用（旁证，官方未写）。

## 3. `spctl --master-disable` / "Anywhere" 现状

- 本机 `man spctl`（macOS 27.2.1 一手）：`--master-disable` 已从 usage 与 man 移除，替代为 `--global-disable`——*“Reveal the option to allow applications downloaded from anywhere in the Privacy & Security settings pane”*，配套 `--disable-status` 查询可用性。
- 官方 Platform Security：*“users can override Gatekeeper policies to open any software... Gatekeeper can also be completely turned off, if necessary”*（2024-12-19 页）。
- 结论：完全关闭机制仍在，但入口已改为"先 `sudo spctl --global-disable` 在系统设置里揭示隐藏的 Anywhere 选项"。这不再是普通用户可发现的路径，对分发设计没有意义。本次未实际执行（系统级变更，不做）。

## 4. 无公证 app 的用户最小放行步骤（ZIP 与 DMG）

**ZIP 载体（v.0.1 现状）**，macOS 27.2 实测 + 官方流程：

1. 浏览器下载 ZIP；本机实测 Archive Utility、`unzip`、`tar` 三条解压路径都会给解压产物打 quarantine（flags `0083`）——命令行下载解压也躲不过 Gatekeeper。
2. 双击解压出的 `Gboard.app`，系统弹出拦截告警。
3. 打开 系统设置 > 隐私与安全性，滚动到"安全性"区域，点击"仍要打开"（Open Anyway）。
4. 弹窗再现，点击"打开"（Open）。此后该 app 成为永久例外（官方原文：*“The app is now saved as an exception to your security settings”*）。

**DMG 载体**，macOS 27.2 实测：

- 挂载（`open` 双击或 `hdiutil attach`）后内容**不带 quarantine**；quarantined DMG 本身会被 Gatekeeper 评估（本机实测 `spctl --assess` 对 quarantined DMG 返回 `rejected`）——双击 DMG 时预期先对镜像本身弹一次验证对话框（推断：CLI 判定为 rejected；GUI 未自动化验证）。
- 用户把 app 从挂载卷拖进 `/Applications` 后，得到的副本不带 quarantine（本机实测），直接双击运行不再触发 Gatekeeper。
- 两种载体的差异：DMG 多一步"拖入 Applications"，但在 macOS 27.2 实测下反而可能少一次 Open Anyway；ZIP 的行为对所有解压工具一致、可预测。**给用户的文档应按 ZIP 路径写**（与 v.0.1 产物一致，且不依赖系统挂载行为的版本差异）。

## 5. Homebrew 路径

**官方仓库（homebrew/homebrew-cask）收录政策**（原文）：

- *“On macOS, apps, installers and other executable artefacts that Gatekeeper can assess must pass Homebrew's Gatekeeper checks and must not require System Integrity Protection or Gatekeeper to be disabled or bypassed”*（[Acceptable-Casks](https://docs.brew.sh/Acceptable-Casks)）。
- 配套信任模型原文：*“Homebrew applies macOS quarantine attributes to Cask downloads so Gatekeeper performs these checks instead of Homebrew bypassing them”*；官方仓库工件 *“must pass on a default macOS configuration”*（[Security and Supply Chain](https://docs.brew.sh/Security-and-Supply-Chain)）。
- 结论：自签（未公证）app 无法在默认配置过 Gatekeeper，**进不了官方仓库**；公证后才具备资格。其余条款：必须是开发者自己发布的下载源、必须支持最新 macOS 大版本、cask 元数据带 `version` + `sha256`（`shasum -a 256`，官方 Cookbook）。
- 版本升级由谁维护：官方仓库有 autobump/livecheck 机制（Cookbook），PR 由 Homebrew maintainer 用 test-bot 审核（`BrewTestBot` 文档）；贡献者是"提 PR 改版本号 + sha256"的角色。

**brew 的 quarantine 行为（与本仓库相关）**：

- 官方 Security 文档声明打 quarantine；代码佐证：`Library/Homebrew/cask/download.rb` L254 `Quarantine.cask!(cask: @cask, download_path: path)`，macOS 实现经 FFI 写 `com.apple.quarantine`，agent 记为 "Homebrew Cask"（`extend/os/mac/cask/quarantine.rb`）。
- **`--no-quarantine` 在 brew 7.0.18 已不存在**（本机 `brew install/upgrade/info --help` 与 `man brew` 无 quarantine 字样；仓库代码搜索 0 命中）。即用户连"用 brew 装、跳过 quarantine"的官方出口也没有了。
- **自建 tap**（官方支持，[How to Create and Maintain a Tap](https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap)）：
  ```console
  brew tap-new fefefefei/homebrew-tap
  gh repo create fefefefei/homebrew-tap --push --public --source "$(brew --repository fefefefei/homebrew-tap)"
  ```
  tap 内 `Casks/gboard.rb` 最少需要 `version`、`sha256`、`url`（指向 GitHub Releases 资产）、`app "Gboard.app"` 四项。自建 tap 不经过 Homebrew 的 Gatekeeper 审计（审计只针对官方仓库 casks，官方原文），但 brew 客户端照样打 quarantine（上述 download.rb 逻辑对所有 tap 生效）。
- **用户端体验与直接下 ZIP 的差别**：首次安装仍要一次 Open Anyway（quarantine 在），差别在于后续升级命令化（`brew upgrade`）与卸载干净（`brew uninstall --cask`）。对 Gatekeeper 摩擦没有任何缓解。

## 6. 正式签名与公证全链路清单

1. **加入 Apple Developer Program**：$99/年（[官方](https://developer.apple.com/programs/)）；Developer ID + 公证是会员能力（官方页面原文：*“distribute your Mac apps outside the Mac App Store using your Developer ID certificate and Apple's notarization process”*）。审批时长官方未承诺（页面无说明）。
2. **创建 `Developer ID Application` 证书**：Xcode 或 developer.apple.com 网站 CSR 流程（[官方 help](https://developer.apple.com/help/account/certificates/create-developer-id-certificates)）；每团队最多 5 张 Application + 5 张 Installer；创建需 Account Holder 角色（云管理证书可授权 Admin）。Xcode 13+ 可用云管理证书，到期前 90 天自动轮换（[官方](https://developer.apple.com/help/account/certificates/cloud-managed-certificates)）。
3. **证书有效期与到期影响**：官方现行页面未写统一年限数字。官方明确的行为（[Developer ID](https://developer.apple.com/support/developer-id/)）：*“As long as your Developer ID certificate was valid when you compiled your app, then users can download and run your app, even after the expiration date of the certificate. However, you'll need a new certificate to sign updates and new applications.”* 吊销则新装被阻止。中间证书约束（官方）：现行 Developer ID 中间证书 2022-01-27 起启用、2031-09-16 到期；旧中间证书 2027-02-01 到期且需保留以签旧证书。第三方报道（eclecticlight，2026-10，旁证）称新签发证书有效期已缩短至 1 年——**按"每年检查一次证书到期日"维护，勿依赖 5 年假设**。
4. **签名前置条件**（官方原文，[公证总览](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)）：
   - 用 Developer ID 证书签所有可执行文件（明确禁用 ad hoc / 本地开发证书）；
   - app 与命令行 target 开启 Hardened Runtime（Gboard 已开启：`project.yml` `ENABLE_HARDENED_RUNTIME: YES`，本机 `codesign -dv` flags `0x10000(runtime)` 实测印证）；
   - **包含安全时间戳**：*“macOS accepts only one secure timestamp server, namely `timestamp.apple.com`”*（[官方](https://developer.apple.com/documentation/security/resolving-common-notarization-issues)）。检查方法官方原文：`codesign -dvv` 输出含 `Timestamp=` 为合格，只有 `Signed Time=` 即没有。**Gboard 现状为后者**（本机实测），`build-install.sh` 第 52 行的 `--timestamp=none` 必须改；
   - 禁止 `get-task-allow`；链接 macOS 10.9+ SDK（已满足）。
5. **notarytool 两种凭证**（官方 workflow 文档 + 本机 `xcrun notarytool submit --help`）：
   - App Store Connect API key：`--key <p8路径> --key-id <ID> --issuer <issuerID>`（CI 推荐，凭证放 GitHub Secrets）；
   - Apple ID + app-specific password：`xcrun notarytool store-credentials "profile" --apple-id ... --team-id ... --password ...` 存入登录钥匙串，提交时 `--keychain-profile "profile"`。
6. **提交与装订**（官方原文）：`xcrun notarytool submit <file> --keychain-profile ... --wait`；多数软件 5 分钟内完成、98% 在 15 分钟内、每日上限 75 次。然后 `xcrun stapler staple <app|dmg|pkg>`。**ZIP 可以公证但不能 staple**：*“While you can notarize a ZIP archive, you can't staple to it directly... run `stapler` against each item... Then create a new ZIP”*——所以对外分发载体应选 DMG 或"staple 后重打 ZIP"。不 staple 也能运行（Gatekeeper 可在线查票），staple 覆盖离线场景。
7. **验证**：`spctl --assess --verbose` + `xcrun stapler validate`（官方；本机 `stapler --help` 列出支持 UDIF disk images 与 code-signed executables）。
8. **公证不改变二进制**：官方无逐字原句（已专项检索），按推断标注，前提有三：官方定义公证是"扫描 + 出票 + 在线发布票据"；官方说明已发布软件"提交前无需 rebuild 或 re-sign"；`stapler` 自述为"attaches a ticket"。结论"已装用户无需重装"由官方到期条款独立支撑（证书过期已装 app 仍可运行）。本机无法完整验证（无真实账号票据）。

## 7. DMG 制作工具链

- 系统自带：`hdiutil create -volname Gboard -srcfolder <stage> -format UDZO Gboard.dmg`。本机实测可用，但 macOS 27.2 已提示弃用告警：*“'hdiutil create ...' is deprecated. Please use 'diskutil image create ...' instead”*——新脚本建议直接用 `diskutil image create from-dmg`/`from-folder` 语法或保留 hdiutil 并接受告警。
- 第三方开源 [create-dmg](https://github.com/sindresorhus/create-dmg)：未归档，2026-03 仍有推送（GitHub API 实测）；另一原始实现 [andreyvit/create-dmg](https://github.com/andreyvit/create-dmg) 同样未归档（2026-07 推送）。只做 DMG 美化（拖拽背景图），非必需。
- **DMG 是否要公证+staple：要**。官方 deliverables 列表明确包含 Disk images (UDIF format)；stapler 支持对 DMG staple（官方 workflow 文档 + 本机 stapler help）。

## 8. Sparkle 2 自动更新

- **签名要求**：EdDSA（ed25519）签名是硬要求——官方 Security.md：*“applying updates without a EdDSA signature/key is now deprecated”*；发布文档明示 *“Signing is mandatory”*（防篡改与中间人）。流程：`generate_keys` 生成私钥存登录钥匙串，公钥写 app `Info.plist` 的 `SUPublicEDKey`；每次发布用 `bin/sign_update <archive>` 产出 `sparkle:edSignature="..." length="..."` 附在 appcast `<enclosure>` 上；`generate_appcast` 自动生成 delta 与签名。
- **是否强制公证**：不强制。官方措辞是推荐：*“Notarize and code sign the application via Apple's Developer ID program (if possible)”*。但 Sparkle 2 的 XPC 组件会校验客户端 Team ID 一致（Security.md），且非公证 app 的首次安装本身仍要用户手动放行——**公证与 Sparkle 是互补而非替代**。
- **appcast 托管在 GitHub Releases**：可行（推断级结论，前提如下）。Sparkle 要求 `SUFeedURL` 为 HTTPS 可达 URL（官方建议 HTTPS + 遵守 ATS），未限定托管平台；GitHub Releases 资产为 HTTPS 下载、单文件上限 2 GiB、每 release 最多 1000 个资产（官方 docs）。appcast XML 本身可放 GitHub Pages 或仓库 raw，更新包走 Releases 资产。Sparkle 文档未点名 GitHub，选型前做一次端到端试跑。
- **接入对 `build-install.sh` 的改造量（估算）**：框架集成（SPM 引入 Sparkle，含 XPC services 的正确签名顺序，`--deep` 需复核 Sparkle 文档的嵌套签名要求）；`project.yml` 加 `SUPublicEDKey`/`SUFeedURL`；发布脚本增加"签名 → 打 DMG → 公证 → staple → `generate_appcast` → 更新 appcast"链路；ed25519 私钥与公证凭证的钥匙串/CI Secrets 管理。属中等改造，一次成型后每次发布是固定流水。

## 9. 长期维护成本对比与 CI

| 成本项 | 路径 1（GitHub Releases） | 路径 2（签名公证） |
| :--- | :--- | :--- |
| 现金 | 0 | $99/年（官方定价，续费同价） |
| 证书 | 自签 `Gboard` 证书 10 年期（本机实测 2036-11 到期），基本零维护 | Developer ID 证书到期/吊销换新重签（官方）；2026 年有新证书 1 年期的第三方报道（旁证）→ 建议日历提醒每年检查 |
| 凭证 | 无 | notarytool 凭证（钥匙串 profile 或 ASC API key），API key 建议按年轮换 |
| 工具链跟进 | 无 | Apple 已强制 notarytool（altool 2023-11-01 起停收，官方原文）；公证工具随 Xcode 演进，跟随 Xcode 升级即可 |
| 系统版本跟进 | 每次 macOS 升级重新实测 Gatekeeper 行为（Sequoia 移除右键绕过为先例；本调研已实测 27.2） | 行为稳定，无需跟用户沟通放行步骤 |
| CI（GitHub Actions） | macos runner（Azure 托管，工具清单见 `actions/runner-images`，官方文档）即可出 ZIP；不需要任何密钥 | 同一 runner；需把 ASC API key（p8）放进 Secrets，公证在 CI 可完成（notarytool 官方支持 API key 凭证） |
| 发布物 | ZIP + SHA256SUMS（v.0.1 现状即此） | 签名+公证+stapled 的 DMG（或 staple 后重打的 ZIP）+ SHA256SUMS + appcast |

**脚本语义切分**：`scripts/build-install.sh` 现含备份/回滚/重启/自动打开（第 40-71 行），是"开发者本机安装"语义。对外分发需要的是纯打包产物：应拆出 package-only 流程（build → sign → verify → zip/dmg → （公证 → staple）→ 生成 SHA256SUMS），不包含 `rm -rf "$destination"`、备份与 `open`。两套共用 build+sign+verify 函数，安装逻辑保留在本机脚本内。

## 10. `scripts/build-install.sh` 平滑升级方案

脚本已具备的升级锚点：`GBOARD_SIGNING_IDENTITY` 环境变量（第 7 行）已把签名者参数化；`verify_bundle` 的三段校验（identifier / `codesign --verify --deep --strict` / `Authority=` 匹配）与签名者无关，可原样复用。

**切换开关设计**（环境变量 + 存在性检测双保险）：

```bash
signing_identity="${GBOARD_SIGNING_IDENTITY:-Gboard}"
timestamp_flag="--timestamp=none"
notarize=0
if security find-identity -v -p codesigning | /usr/bin/grep -q "Developer ID Application" \
    && [[ "${GBOARD_NOTARIZE:-0}" == "1" ]]; then
    # Developer ID 模式要求：完整 CN 串 + Apple 时间戳（timestamp.apple.com）
    timestamp_flag="--timestamp"
    notarize=1
fi
```

- **`verify_bundle` 的适配**：Developer ID 证书签名后 `codesign -dvv` 输出的行是 `Authority=Developer ID Application: <名字> (<TEAMID>)`。现有 `grep -Fx "Authority=$signing_identity"` 是整行精确匹配，只要把 `GBOARD_SIGNING_IDENTITY` 设为完整字符串 `Developer ID Application: <名字> (<TEAMID>)`，该行**无需改动**（`codesign --sign` 同样接受完整 CN 串）。更稳妥的替代是把 `-Fx` 放宽为子串匹配 `grep "Authority=" | grep -F "$signing_identity"`，避免未来证书 CN 细节变化。子命令链与退出语义（`set -Eeuo pipefail` + rollback trap）保持不变。
- **时间戳改造**：`--timestamp=none` 换成上面的 `timestamp_flag`；Developer ID 模式下签名需要网络可达 `timestamp.apple.com`（官方原文）。
- **公证分支**（仅 `notarize=1` 时执行）：

```bash
# ZIP 可公证不可 staple（官方）→ 对外载体用 DMG：
/usr/bin/ditto -c -k --keepParent "$built_app" "$build_root/Gboard.zip"
/usr/bin/xcrun notarytool submit "$build_root/Gboard.zip" \
    --key "${GBOARD_ASC_KEY:-}" --key-id "${GBOARD_ASC_KEY_ID:-}" --issuer "${GBOARD_ASC_ISSUER:-}" --wait
/usr/bin/hdiutil create -volname Gboard -srcfolder <stage> -format UDZO "$build_root/Gboard.dmg"
/usr/bin/xcrun notarytool submit "$build_root/Gboard.dmg" ... --wait
/usr/bin/xcrun stapler staple "$build_root/Gboard.dmg"
/usr/bin/xcrun stapler validate "$build_root/Gboard.dmg"
```

  本机安装模式（`notarize=0`）完全走现流程，不破坏现有备份/回滚逻辑。
- **`CODE_SIGNING_ALLOWED=NO` 构建（第 50 行）保留**：它只是让 xcodebuild 不插手签名，后置 `codesign --force` 对 Developer ID 同样适用；`--deep` 在引入 Sparkle（嵌套 XPC services）后需按 Sparkle 文档改为显式逐层签名，现阶段 Gboard 无嵌套组件，可暂留。
- **分阶段落地**：阶段 1（零成本）——维持现状，release 说明已写明放行提示（v.0.1 已具备）；阶段 2（公开分发）——注册开发者账号，切 `GBOARD_SIGNING_IDENTITY` + `--timestamp`，加 DMG+公证分支，产物替换 v.0.1 形态；阶段 3（自动更新/官方收录）——集成 Sparkle、appcast 上 GitHub Pages/Releases，或向 homebrew-cask 提 PR。

---

## 一手来源索引

1. **Apple 官方**：
   - Platform Security, Protecting against malware: <https://support.apple.com/guide/security/protecting-against-malware-sec469d4728e/web>
   - Platform Security, Gatekeeper and runtime protection: <https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web>
   - Safely open apps on your Mac (HT/102445): <https://support.apple.com/en-us/102445>
   - Notarizing macOS software before distribution: <https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution>
   - Customizing the notarization workflow: <https://developer.apple.com/documentation/security/customizing-the-notarization-workflow>
   - Resolving common notarization issues（安全时间戳 / `timestamp.apple.com` / `codesign -dvv` 检查）: <https://developer.apple.com/documentation/security/resolving-common-notarization-issues>
   - Apple Developer Program（$99/年）: <https://developer.apple.com/programs/>
   - Developer ID（到期/吊销行为）: <https://developer.apple.com/support/developer-id/>
   - Developer ID Intermediate Certificate Updates（2031-09-16 / 2027-02-01）: <https://developer.apple.com/support/developer-id-intermediate-certificate/>
   - Create Developer ID certificates（5+5 上限、CSR 流程）: <https://developer.apple.com/help/account/certificates/create-developer-id-certificates>
   - Cloud-managed certificates（Xcode 13+、90 天自动轮换）: <https://developer.apple.com/help/account/certificates/cloud-managed-certificates>
   - TN3127 Inside Code Signing: Requirements: <https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements>
   - Building a universal macOS binary: <https://developer.apple.com/documentation/apple-silicon/building-a-universal-macos-binary>
2. **Homebrew 官方**：
   - Cask Cookbook: <https://docs.brew.sh/Cask-Cookbook>
   - Acceptable-Casks（Gatekeeper 收录条款）: <https://docs.brew.sh/Acceptable-Casks>
   - Security and Supply Chain（quarantine 政策原文）: <https://docs.brew.sh/Security-and-Supply-Chain>
   - How to Create and Maintain a Tap（`brew tap-new`）: <https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap>
   - brew 源码（quarantine 实现与调用点）: `Homebrew/brew` master `Library/Homebrew/cask/quarantine.rb`、`Library/Homebrew/extend/os/mac/cask/quarantine.rb`、`Library/Homebrew/cask/download.rb` L254
3. **Sparkle 官方**：
   - 文档总览（推荐公证与 Developer ID、HTTPS、generate_keys）: <https://sparkle-project.org/documentation/>
   - Publishing an update（`sign_update`、`sparkle:edSignature`、签名强制）: <https://sparkle-project.org/documentation/publishing/>
   - Security.md（权限分离、无 EdDSA 更新已 deprecated、Team ID 校验）: <https://github.com/sparkle-project/Sparkle/blob/main/Documentation/Security.md>
4. **GitHub 官方**：
   - About releases（资产上限 1000 个 / 单文件 2 GiB）: <https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases>
   - About GitHub-hosted runners（macos runner，工具清单见 `actions/runner-images`）: <https://docs.github.com/en/actions/using-github-hosted-runners/about-github-hosted-runners>
5. **第三方开源工具**：
   - sindresorhus/create-dmg: <https://github.com/sindresorhus/create-dmg>（未归档，2026-03 推送）
   - andreyvit/create-dmg: <https://github.com/andreyvit/create-dmg>（未归档，2026-07 推送）
6. **本机实测**（macOS 27.2.1 / Xcode 27.2 / Homebrew 7.0.18）：`sw_vers`、`security find-identity`、`openssl x509`、`codesign -dv/--verify`、`spctl --assess/--status`、`man spctl`、`man ld`、`man codesign`、`xcrun notarytool --help`、`xcrun stapler --help`、最小 app 的隔离属性实验（SIGKILL / ad-hoc / quarantine 传播 / DMG 挂载）、`brew * --help`。仓库基线：`scripts/build-install.sh`、`project.yml`、`gh release view v.0.1`。
7. **旁证（非唯一依据）**：
   - Sequoia 移除 Control-click Open：[Michael Tsai 汇总](https://mjtsai.com/blog/2024/07/05/sequoia-removes-gatekeeper-contextual-menu-override)、[AppleInsider](https://appleinsider.com/inside/macos-sequoia/tips/whats-changed-in-runtime-protection-for-macos-sequoia)
   - Open Anyway 约 1 小时时限：[Macworld](https://www.macworld.com/article/2457844/what-to-do-when-you-cant-open-an-app-you-just-installed-in-macos-sequoia.html)
   - 2026 年新签发开发者证书有效期缩短至 1 年的报道：[Eclectic Light Company](https://eclecticlight.co/2026/10/16/changing-developer-certificates-might-affect-installers-next-year)
