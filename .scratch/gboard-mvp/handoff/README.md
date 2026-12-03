# Gboard 交接索引

当前票据状态与执行顺序统一读取 [GitHub 地图 #13](https://github.com/fefefefei/Gboard/issues/13)。本目录保留交接来源与历史核对记录。

2026-12-03 已将两份临时 handoff 复制到本目录，原文前补充了历史状态标记。它们是历史快照；当前状态与执行顺序从 [map.md](../map.md) 读取，当前 Desktop Board 交互从 [05](../issues/05-prototype-board-layouts-and-motion.md) 及其上下文指针读取。

## 找回的文件

| 文件 | 来源 | 当前用途 |
| --- | --- | --- |
| [gboard-prototype-handoff.md](./gboard-prototype-handoff.md) | `/var/folders/9k/rpfn69355n58z2168p18gxrm0000gn/T/gboard-prototype-handoff.md` | 早期原型快照。左右主从布局、三档提醒、05 claimed 等内容均已被后续结果替代。 |
| [gboard-prototype-handoff-2026-12-03.md](./gboard-prototype-handoff-2026-12-03.md) | 同一临时目录下的同名文件 | 八项批改的交接快照；其中“全部待实施”和“05 claimed”已失效，逐项处置见下表。 |

两份原件正文保留原样，文件顶部新增历史状态标记，方便核对。当文件中的路径、源码行号和任务状态与当前地图不同，以当前票据、规范及源码定位为准。

## 八项批改现在到哪了

| 原交接要求 | 当前处置 | 依据 |
| --- | --- | --- |
| 1 左侧图标轨增加动画安全范围 | 已纳入阶段定版；所有视口和慢放组合仍需按门禁验收。 | CODING_STANDARDS 第 3、4 节；05 验收边界。 |
| 2 右侧标题与卡片共同渐变 | 已纳入定版；本地渐变参数为 420ms。 | 动效参数第 5 节。 |
| 3 标题与卡片左侧对齐 | 已纳入定版。 | 05 补充交互约定。 |
| 4 已完成/归档箱点击显现共用操作 | 已纳入定版。 | 05 补充交互约定与当前共享卡片实现。 |
| 5 按钮显现时以渐变蒙布盖住文字 | 已纳入定版。 | CODING_STANDARDS 第 3 节。 |
| 6 通知改为双态按钮 | 当前使用模式分段右侧的物理铃铛；语义值与领域枚举对齐仍由 10 承接。 | GLOSSARY 的 Alert Switch、当前源码与 10。 |
| 7 单次/循环改为一个按钮 | 后续用户决定保留单次/循环图标分段。 | 当前 GLOSSARY、规范及“检查 Gboard 原型交接文档”chat 的后续批注。 |
| 8 悬停粘液分裂设置入口 | 后续用户决定改为右上角日历按钮开合时间设置，铃铛放到模式分段右侧；分裂方案已替代。 | 同上；动效参数第 5 节。 |

归档动作另已统一为 800ms 长按；点击或提前松开不提交。以上是现有定版和验证记录的归档，本次没有重新执行浏览器验收。独立 Dynamic Island 的延后和队列不在八项批改完成范围内。

## 原始 chat 入口

- [接手 Gboard 原型交接](codex://threads/01a23749-53d1-7ef3-8c94-80335c4cf575)：读取八项批改及新交接文档的生成记录。
- [检查 Gboard 原型交接文档](codex://threads/01a23780-a35c-7360-a683-45ff720bdddc)：读取后续修改、浏览器检查与用户“阶段性定版”的确认。05 的 resolved 有该确认支持。

## 尚未找回的交接

[07](../issues/07-grill-reminder-and-alert-flow.md) 提及 R2-1 Dynamic Island Handoff，但未记文件路径。本次在项目和可读临时目录中只找到上面两份 Gboard handoff；部分系统临时子目录不可读，因此不能断言原件已丢失。

现有票据能恢复的动作集、5/15/30 分钟延后和单聚焦队列范围已经写回 07。继续工作可直接从该票设计与验证；若找回原件，再核对是否存在遗漏决定。

## 运行原型

在项目根目录运行：

```sh
python3 -m http.server 4173 --bind 127.0.0.1 -d .scratch/gboard-mvp/prototype
```

然后打开 [Gboard 原型](http://127.0.0.1:4173/board-layouts-prototype.html)。若端口已占用，先核对现有服务。该 URL 是本地预览入口，本次未确认服务是否仍在运行。
