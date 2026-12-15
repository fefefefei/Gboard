---
name: verify-gboard
description: "在 macOS 原生 Gboard 的 AppKit 窗口与 WKWebView 中验证用户操作。用于复现问题、实跑功能或交付核心逻辑、桥接、系统服务、界面与动效改动前取证。"
---

# Gboard 原生验证

先读[功能地图](features/README.md)，列出受影响的入口、前置条件、预期结果与副作用。缺陷修复在修复前后分别运行同一条路径。每个入口单独判定。

## Launch

使用已登录图形桌面的 macOS、Xcode、XcodeGen、Python 3、仓库签名证书 Gboard（可用 GBOARD_SIGNING_IDENTITY 指定）和具备辅助功能、窗口截图能力的 Computer Use。首次构建可能需要网络获取 GRDB。无需账户、端口或预置数据库。

从仓库根目录开一个保持标准输入的终端。Codex 用 exec_command 的 tty=true，保留 session_id。执行

```sh
.agents/skills/verify-gboard/board launch
```

记下输出的 RUN 绝对路径，等到 READY 和 Enter to finish。保持终端打开。每轮复制并签名独立 Debug 应用，使用 .verify 身份、临时用户目录与临时快捷键。应用自行建库。验证实例串行使用，锁被占用就停止。不要用 run-dev.sh 代替，它会退出其他开发实例。正式版可保持运行。独立网页预览只有内存数据，不能证明原生行为。

## Doctor

在另一个终端将 RUN 设为本轮输出的路径。每次单独调用 shell 都重新设置 RUN 和 B。启动后、出现异常时以及取证结束前运行只读检查。

```sh
B=.agents/skills/verify-gboard/board
"$B" doctor "$RUN"
```

检查进程路径、二进制摘要、Bundle ID、就绪日志中的 PID 与提交、运行时错误及实际打开的 SQLite 路径。失败时停止操作，查本轮 build.log、app.log 和 session.json，再清场。用下节的可访问性树确认「今日待办」「新建事件」「设置」均可用才开始操作。

## Drive

在 cua_repl 首次调用中，将 runPath 的值直接替换为本轮 RUN 的带引号绝对路径，执行一次 `let app = await cua.getApp(runPath + "/Gboard.app")`。只绑定此路径。随后执行

```js
await app.getAXStateAndScreenshot({disableDiffing:true})
```

确认 Desktop Board 与 gboard://app/index.html。按当前树中的角色和名称查找控件。可在同一 REPL 定义如下操作，名称用地图里的原文。

```js
const hit = async (name, options) => {
  const tree = await app.getAXState({emit:false,disableDiffing:true})
  const rows = tree.split('\n').filter(s => /^\s*\d+ /.test(s) &&
    s.split(', Value:')[0].trim().endsWith(' '+name))
  if (rows.length !== 1) throw Error('请从当前树和截图确认唯一目标')
  await app.click(Number.parseInt(rows[0]), options)
  await app.getAXState()
}
await hit('新建事件')
```

按所选路径决定是否执行最后一行。标题用 `await app.typeText('Verify-01')`，退出用 `await app.pressKey('Escape')`。操作后读取最新树。遇到合并文本、重复名称或长按手势，先看当前窗口截图，再对可见目标使用 app.click([x,y], options)。不要硬编码坐标或复用旧索引。禁止调用内部状态设置器、直接写库或用模拟桥接替代用户操作。

## Evidence

证据放在本轮 build/verify/board-*/。保留 session.json、inputs.json、status.txt、构建和运行日志。在 actions.md 记录入口、环境、操作顺序、预期、实际、截图和副作用。截图使用不同标签，依次记录起点、操作和结果。只读核验存储。

```sh
"$B" shot "$RUN" before
"$B" shot "$RUN" draft
"$B" shot "$RUN" saved
db="$RUN/home/Library/Application Support/Gboard-Dev/gboard.sqlite"
sqlite3 -readonly "$db" "SELECT id,title,kind,status FROM events WHERE title='Verify-01';" > "$RUN/saved.txt"
```

在各自步骤执行对应命令。涉及布局时拖动外框，分别记录窄窗和宽窗。可逆交互覆盖正常往返、中途反向、互斥目标直切、连续打断以及减弱动态效果下的适用路径。记录输入顺序、交互权、最终目标及重复提交。动效中段需要连续帧或录屏；独立截图不能证明速度连续。结合共享行为测试判断数值连续性，手感与材质交给维护者实机终审。不要擅自修改系统设置或授权。系统通知、登录项等系统副作用须单独核对，临时用户目录不隔离整个 macOS。

逐入口报告通过、失败或受阻。缺少前置数据导致路径无法完成记失败并补入地图 Gotchas。权限或设备能力不足记受阻。未运行项单列。发现未捕获错误、错误副作用、隔离或清场失败均判失败。只报告已取证的范围。

## Cleanup

成功、失败和中断都在 launch 原终端按回车（write_stdin 发送换行），等待退出。脚本只终止自己的子进程，清除本轮应用副本和临时用户目录。构建缓存与证据留存。检查 exit.txt 中的 PID 已退出，核对 cleanup.txt、app.log 和所需证据。构建失败时没有应用 PID，保留 build.log。若终端被强杀，先用 session.json 对照 ps 的完整路径，确认身份后只清理本轮进程和这两个临时目录。

```sh
cat "$RUN/exit.txt" "$RUN/cleanup.txt"
test ! -e "$RUN/home" && test ! -e "$RUN/Gboard.app"
ls -lh "$RUN"
```

## Helpers

[board](board) 提供上文的 launch、doctor 和 shot。启动器持有会话，结束前不要关闭其标准输入。shot 只截取本轮 PID 唯一可见的看板窗口。截图权限不足时保留失败原因。
